const { randomUUID } = require('crypto');
const db = require('../db/database');
const feishuNotifier = require('./feishuNotifier');

const DAY_MS = 24 * 60 * 60 * 1000;
const LIVE_SESSION_GRACE_MS = 2 * 60 * 1000;
const PRINT_CONTINUATION_GAP_MS = 30 * 60 * 1000;
const PAUSED_FEISHU_NOTIFY_DELAY_MS = 20 * 60 * 1000;
const IDLE_STATUSES = new Set(['idle', 'online']);
const FILTERED_ISSUE_CODES = new Set(['0500C010', '0500C011', '05004016']);
const SHIFT_WINDOWS = [
  { key: 'shift_0_8', label: '00:00-08:00', start_minutes: 0, end_minutes: 8 * 60 },
  { key: 'shift_8_16', label: '08:00-16:00', start_minutes: 8 * 60, end_minutes: 16 * 60 },
  { key: 'shift_16_24', label: '16:00-24:00', start_minutes: 16 * 60, end_minutes: 24 * 60 },
];

const getOpenSessionStmt = db.prepare(`
  SELECT *
  FROM machine_activity_sessions
  WHERE machine_id = ? AND ended_at IS NULL
  ORDER BY started_at DESC
  LIMIT 1
`);

const touchSessionStmt = db.prepare(`
  UPDATE machine_activity_sessions
  SET last_seen_at = ?, updated_at = ?
  WHERE id = ?
`);

const closeSessionStmt = db.prepare(`
  UPDATE machine_activity_sessions
  SET ended_at = ?, last_seen_at = ?, updated_at = ?
  WHERE id = ?
`);

const insertSessionStmt = db.prepare(`
  INSERT INTO machine_activity_sessions (
    id, machine_id, status, task_name, print_file, source,
    started_at, ended_at, last_seen_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
`);

const ISSUE_STATUSES = new Set(['paused', 'error', 'offline']);

const getOpenIssueStmt = db.prepare(`
  SELECT *
  FROM machine_issue_events
  WHERE machine_id = ? AND ended_at IS NULL
  ORDER BY started_at DESC
  LIMIT 1
`);

const insertIssueStmt = db.prepare(`
  INSERT INTO machine_issue_events (
    id, machine_id, issue_status, resolved_status, source,
    task_name, print_file, issue_code, issue_message, severity_label, severity_color,
    feishu_notify_after_at, feishu_notified_at,
    started_at, ended_at, duration_minutes, created_at, updated_at
  ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?)
`);

const updateOpenIssueStmt = db.prepare(`
  UPDATE machine_issue_events
  SET task_name = ?, print_file = ?, issue_code = ?, issue_message = ?, severity_label = ?, severity_color = ?,
      feishu_notify_after_at = COALESCE(feishu_notify_after_at, ?), updated_at = ?
  WHERE id = ?
`);

const closeIssueStmt = db.prepare(`
  UPDATE machine_issue_events
  SET ended_at = ?, resolved_status = ?, duration_minutes = ?, updated_at = ?
  WHERE id = ?
`);

const listOpenIssueSessionsStmt = db.prepare(`
  SELECT s.*
  FROM machine_activity_sessions s
  WHERE s.ended_at IS NULL
    AND s.status IN ('paused', 'error', 'offline')
  ORDER BY s.started_at
`);

const listOpenIssuesStmt = db.prepare(`
  SELECT *
  FROM machine_issue_events
  WHERE ended_at IS NULL
  ORDER BY started_at
`);

function cleanText(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text || null;
}

function buildPrintErrorCode(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || !(numeric > 0)) return null;
  return [
    Math.floor(numeric / 0x10000).toString(16).toUpperCase().padStart(4, '0'),
    (numeric & 0xFFFF).toString(16).toUpperCase().padStart(4, '0'),
  ].join('');
}

function parseJsonSafe(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function isFilteredIssue(issue = {}) {
  const issueCode = String(issue.issue_code || '').trim().toUpperCase();
  const issueMessage = String(issue.issue_message || '').trim().toLowerCase();
  return FILTERED_ISSUE_CODES.has(issueCode)
    || issueMessage.includes('microsd')
    || issueMessage.includes('sd card')
    || issueMessage.includes('micro sd')
    || issueMessage.includes('sd 卡')
    || issueMessage.includes('存储卡');
}

function toMs(value) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function toIso(ms) {
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function clampDays(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 7;
  return Math.max(1, Math.min(365, Math.round(n)));
}

function resolveRange(options = {}) {
  const nowMs = Date.now();
  const requestedStartMs = toMs(options.date_from);
  const requestedEndMs = toMs(options.date_to);

  let rangeEndMs = requestedEndMs != null ? requestedEndMs : nowMs;
  let rangeStartMs = requestedStartMs;

  if (rangeStartMs == null) {
    const days = clampDays(options.days || 7);
    rangeStartMs = rangeEndMs - (days * DAY_MS);
  }

  if (!(rangeEndMs > rangeStartMs)) {
    rangeEndMs = Math.max(rangeStartMs + (60 * 60 * 1000), nowMs);
  }

  const days = Math.max(1, Math.ceil((rangeEndMs - rangeStartMs) / DAY_MS));
  return { rangeStartMs, rangeEndMs, days };
}

function startOfDayMs(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function startOfWeekMs(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  const day = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - day);
  return date.getTime();
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatDayLabel(value) {
  const date = new Date(value);
  return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`;
}

function buildTrendBuckets(rangeStartMs, rangeEndMs, unit) {
  const spanDays = Math.max(1, Math.ceil((rangeEndMs - rangeStartMs) / DAY_MS));

  if (unit === 'hour') {
    const firstStart = Math.floor(rangeStartMs / (60 * 60 * 1000)) * (60 * 60 * 1000);
    const lastStart = Math.floor((rangeEndMs - 1) / (60 * 60 * 1000)) * (60 * 60 * 1000);
    const count = Math.max(1, Math.min(48, Math.floor((lastStart - firstStart) / (60 * 60 * 1000)) + 1));

    return Array.from({ length: count }, (_, index) => {
      const startMs = firstStart + (index * 60 * 60 * 1000);
      const endMs = Math.min(startMs + (60 * 60 * 1000), rangeEndMs);
      const date = new Date(startMs);
      return {
        key: `hour-${startMs}`,
        label: `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${pad2(date.getHours())}:00`,
        start_ms: startMs,
        end_ms: endMs,
      };
    });
  }

  if (unit === 'week') {
    const lastStart = startOfWeekMs(rangeEndMs);
    const rawFirstStart = startOfWeekMs(rangeStartMs);
    const count = Math.max(1, Math.min(12, Math.floor((lastStart - rawFirstStart) / (7 * DAY_MS)) + 1));
    const firstStart = lastStart - ((count - 1) * 7 * DAY_MS);

    return Array.from({ length: count }, (_, index) => {
      const startMs = firstStart + (index * 7 * DAY_MS);
      const endMs = Math.min(startMs + (7 * DAY_MS), rangeEndMs);
      return {
        key: `week-${startMs}`,
        label: formatDayLabel(startMs),
        start_ms: startMs,
        end_ms: endMs,
      };
    });
  }

  const lastStart = startOfDayMs(rangeEndMs);
  const count = Math.max(1, Math.min(Math.max(spanDays, 1), 31));
  const firstStart = lastStart - ((count - 1) * DAY_MS);

  return Array.from({ length: count }, (_, index) => {
    const startMs = firstStart + (index * DAY_MS);
    const endMs = Math.min(startMs + DAY_MS, rangeEndMs);
    return {
      key: `day-${startMs}`,
      label: formatDayLabel(startMs),
      start_ms: startMs,
      end_ms: endMs,
    };
  });
}

function addMinutesByStatus(target, status, minutes) {
  if (!(minutes > 0)) return;
  target.observed_minutes += minutes;

  if (status === 'printing') {
    target.work_minutes += minutes;
    return;
  }

  if (IDLE_STATUSES.has(status)) {
    target.idle_minutes += minutes;
    return;
  }

  if (status === 'paused') {
    target.paused_minutes += minutes;
    return;
  }

  if (status === 'error') {
    target.error_minutes += minutes;
    return;
  }

  if (status === 'offline') {
    target.offline_minutes += minutes;
  }
}

function summarizeSessionsIntoBuckets(sessions, buckets, activeFromMs, rangeEndMs, nowMs) {
  const summary = buckets.map(bucket => ({
    ...bucket,
    work_minutes: 0,
    idle_minutes: 0,
    paused_minutes: 0,
    error_minutes: 0,
    offline_minutes: 0,
    observed_minutes: 0,
    capacity_minutes: overlapMinutes(activeFromMs, rangeEndMs, bucket.start_ms, bucket.end_ms),
  }));

  sessions.forEach(session => {
    const startMs = toMs(session.started_at);
    const endMs = getSessionEndMs(session, nowMs, rangeEndMs);
    if (startMs == null || endMs == null) return;

    summary.forEach(bucket => {
      const minutes = overlapMinutes(startMs, endMs, bucket.start_ms, bucket.end_ms);
      addMinutesByStatus(bucket, session.status, minutes);
    });
  });

  return summary.map(bucket => ({
    ...bucket,
    work_ratio: bucket.observed_minutes > 0 ? (bucket.work_minutes / bucket.observed_minutes) * 100 : 0,
    coverage_ratio: bucket.capacity_minutes > 0 ? (bucket.observed_minutes / bucket.capacity_minutes) * 100 : 0,
  }));
}

function buildShiftUtilization(machines, sessions, rangeStartMs, rangeEndMs, nowMs) {
  const shifts = SHIFT_WINDOWS.map(shift => ({
    key: shift.key,
    label: shift.label,
    work_minutes: 0,
    idle_minutes: 0,
    paused_minutes: 0,
    error_minutes: 0,
    offline_minutes: 0,
    observed_minutes: 0,
    capacity_minutes: 0,
  }));

  machines.forEach(machine => {
    const activeFromMs = Math.max(toMs(machine.created_at) || rangeStartMs, rangeStartMs);
    for (let dayStart = startOfDayMs(rangeStartMs); dayStart < rangeEndMs; dayStart += DAY_MS) {
      shifts.forEach((shift, index) => {
        const shiftStartMs = dayStart + (SHIFT_WINDOWS[index].start_minutes * 60000);
        const shiftEndMs = dayStart + (SHIFT_WINDOWS[index].end_minutes * 60000);
        shifts[index].capacity_minutes += overlapMinutes(activeFromMs, rangeEndMs, shiftStartMs, shiftEndMs);
      });
    }
  });

  sessions.forEach(session => {
    const startMs = toMs(session.started_at);
    const endMs = getSessionEndMs(session, nowMs, rangeEndMs);
    if (startMs == null || endMs == null) return;

    for (let dayStart = startOfDayMs(Math.max(startMs, rangeStartMs)); dayStart < Math.min(endMs, rangeEndMs); dayStart += DAY_MS) {
      shifts.forEach((shift, index) => {
        const shiftStartMs = dayStart + (SHIFT_WINDOWS[index].start_minutes * 60000);
        const shiftEndMs = dayStart + (SHIFT_WINDOWS[index].end_minutes * 60000);
        const minutes = overlapMinutes(startMs, endMs, shiftStartMs, shiftEndMs);
        addMinutesByStatus(shifts[index], session.status, minutes);
      });
    }
  });

  return shifts.map(shift => ({
    ...shift,
    utilization_ratio: shift.capacity_minutes > 0 ? (shift.work_minutes / shift.capacity_minutes) * 100 : 0,
    work_ratio: shift.observed_minutes > 0 ? (shift.work_minutes / shift.observed_minutes) * 100 : 0,
    coverage_ratio: shift.capacity_minutes > 0 ? (shift.observed_minutes / shift.capacity_minutes) * 100 : 0,
  }));
}

function pickSelectedMachineId(machineStats, requestedMachineId) {
  if (requestedMachineId && machineStats.some(item => item.machine_id === requestedMachineId)) {
    return requestedMachineId;
  }

  const printing = machineStats.find(item => item.current_status === 'printing');
  if (printing) return printing.machine_id;

  const active = machineStats.find(item => item.work_minutes > 0 || item.observed_minutes > 0);
  return active?.machine_id || machineStats[0]?.machine_id || null;
}

function getTrackedLabel(session = {}) {
  return cleanText(session.print_file || session.task_name);
}

function getSessionEndMs(session, nowMs, rangeEndMs = nowMs) {
  const endedMs = toMs(session.ended_at);
  if (endedMs != null) return Math.min(endedMs, rangeEndMs);

  const lastSeenMs = toMs(session.last_seen_at);
  if (lastSeenMs == null) return rangeEndMs;

  if ((nowMs - lastSeenMs) <= LIVE_SESSION_GRACE_MS) {
    return Math.min(nowMs, rangeEndMs);
  }

  return Math.min(lastSeenMs, rangeEndMs);
}

function overlapMinutes(startMs, endMs, rangeStartMs, rangeEndMs) {
  const start = Math.max(startMs, rangeStartMs);
  const end = Math.min(endMs, rangeEndMs);
  if (!(end > start)) return 0;
  return (end - start) / 60000;
}

function sameSession(openSession, nextSnapshot) {
  if (!openSession) return false;
  return String(openSession.status || '') === String(nextSnapshot.status || '')
    && cleanText(openSession.task_name) === cleanText(nextSnapshot.task_name)
    && cleanText(openSession.print_file) === cleanText(nextSnapshot.print_file);
}

function isIssueStatus(status) {
  return ISSUE_STATUSES.has(String(status || ''));
}

function resolveIssueSeverity(snapshot = {}) {
  const label = cleanText(snapshot.issue_severity_label);
  const color = cleanText(snapshot.issue_severity_color);
  if (label || color) {
    return {
      label: label || null,
      color: color || null,
    };
  }

  if (snapshot.status === 'error') {
    return { label: '严重', color: 'volcano' };
  }
  if (snapshot.status === 'paused') {
    return { label: '一般', color: 'orange' };
  }
  if (snapshot.status === 'offline') {
    return { label: '提示', color: 'default' };
  }
  return { label: null, color: null };
}

function resolveFeishuNotifyAfterAt(status, startedAt, previousIssue = null) {
  const startedMs = toMs(startedAt);
  if (!startedMs) return cleanText(startedAt) || new Date().toISOString();

  if (!['paused', 'error'].includes(String(status || ''))) {
    return cleanText(startedAt) || new Date().toISOString();
  }

  const previousStatus = cleanText(previousIssue?.issue_status);
  const previousNotifyAfterAt = cleanText(previousIssue?.feishu_notify_after_at);
  const previousNotifiedAt = cleanText(previousIssue?.feishu_notified_at);
  const previousStartedMs = toMs(previousIssue?.started_at);

  if (['paused', 'error'].includes(String(previousStatus || '')) && !previousNotifiedAt) {
    if (previousNotifyAfterAt) return previousNotifyAfterAt;
    if (previousStartedMs) return toIso(previousStartedMs + PAUSED_FEISHU_NOTIFY_DELAY_MS);
  }

  return toIso(startedMs + PAUSED_FEISHU_NOTIFY_DELAY_MS);
}

function recordIssueTransition(machineId, nextSnapshot) {
  if (!machineId || !nextSnapshot?.status || !nextSnapshot?.at) return null;

  const openIssue = getOpenIssueStmt.get(machineId);
  const nextIsIssue = isIssueStatus(nextSnapshot.status);

  if (!openIssue && !nextIsIssue) return null;

  if (!openIssue && nextIsIssue) {
    const issueId = randomUUID();
    const severity = resolveIssueSeverity(nextSnapshot);
    const feishuNotifyAfterAt = resolveFeishuNotifyAfterAt(nextSnapshot.status, nextSnapshot.at);
    insertIssueStmt.run(
      issueId,
      machineId,
      nextSnapshot.status,
      nextSnapshot.source,
      nextSnapshot.task_name,
      nextSnapshot.print_file,
      nextSnapshot.issue_code,
      nextSnapshot.issue_message,
      severity.label,
      severity.color,
      feishuNotifyAfterAt,
      nextSnapshot.at,
      nextSnapshot.at,
      nextSnapshot.at
    );
    feishuNotifier.processPendingIssueAlertsLater();
    return issueId;
  }

  if (!openIssue) return null;

  const issueStartedMs = toMs(openIssue.started_at);
  const issueEndedMs = toMs(nextSnapshot.at);
  const durationMinutes = issueStartedMs != null && issueEndedMs != null && issueEndedMs >= issueStartedMs
    ? (issueEndedMs - issueStartedMs) / 60000
    : null;

  if (!nextIsIssue) {
    if ((!openIssue.issue_code && nextSnapshot.issue_code) || (!openIssue.issue_message && nextSnapshot.issue_message)) {
      updateOpenIssueStmt.run(
        nextSnapshot.task_name,
        nextSnapshot.print_file,
        nextSnapshot.issue_code || openIssue.issue_code || null,
        nextSnapshot.issue_message || openIssue.issue_message || null,
        openIssue.severity_label,
        openIssue.severity_color,
        resolveFeishuNotifyAfterAt(nextSnapshot.status, openIssue.started_at, openIssue),
        nextSnapshot.at,
        openIssue.id
      );
    }
    closeIssueStmt.run(
      nextSnapshot.at,
      nextSnapshot.status,
      durationMinutes,
      nextSnapshot.at,
      openIssue.id
    );
    return openIssue.id;
  }

  if (String(openIssue.issue_status || '') === String(nextSnapshot.status || '')) {
    const severity = resolveIssueSeverity(nextSnapshot);
    updateOpenIssueStmt.run(
      nextSnapshot.task_name,
      nextSnapshot.print_file,
      nextSnapshot.issue_code || openIssue.issue_code || null,
      nextSnapshot.issue_message || openIssue.issue_message || null,
      severity.label,
      severity.color,
      resolveFeishuNotifyAfterAt(nextSnapshot.status, openIssue.started_at, openIssue),
      nextSnapshot.at,
      openIssue.id
    );
    return openIssue.id;
  }

  const nextIssueId = randomUUID();
  const severity = resolveIssueSeverity(nextSnapshot);
  const feishuNotifyAfterAt = resolveFeishuNotifyAfterAt(nextSnapshot.status, nextSnapshot.at, openIssue);
  db.transaction(() => {
    closeIssueStmt.run(
      nextSnapshot.at,
      nextSnapshot.status,
      durationMinutes,
      nextSnapshot.at,
      openIssue.id
    );
    insertIssueStmt.run(
      nextIssueId,
      machineId,
      nextSnapshot.status,
      nextSnapshot.source,
      nextSnapshot.task_name,
      nextSnapshot.print_file,
      nextSnapshot.issue_code,
      nextSnapshot.issue_message,
      severity.label,
      severity.color,
      feishuNotifyAfterAt,
      nextSnapshot.at,
      nextSnapshot.at,
      nextSnapshot.at
    );
  })();
  feishuNotifier.processPendingIssueAlertsLater();
  return nextIssueId;
}

function recordSnapshot(machineId, snapshot = {}) {
  const status = cleanText(snapshot.status);
  const startedAt = cleanText(snapshot.at) || new Date().toISOString();
  if (!machineId || !status) return null;

  const nextSnapshot = {
    status,
    task_name: cleanText(snapshot.task_name),
    print_file: cleanText(snapshot.print_file),
    source: cleanText(snapshot.source) || 'mqtt',
    issue_severity_label: cleanText(snapshot.issue_severity_label),
    issue_severity_color: cleanText(snapshot.issue_severity_color),
    issue_code: cleanText(snapshot.issue_code),
    issue_message: cleanText(snapshot.issue_message),
    at: startedAt,
  };

  const openSession = getOpenSessionStmt.get(machineId);
  if (sameSession(openSession, nextSnapshot)) {
    touchSessionStmt.run(nextSnapshot.at, nextSnapshot.at, openSession.id);
    recordIssueTransition(machineId, nextSnapshot);
    return openSession.id;
  }

  const sessionId = randomUUID();
  db.transaction(() => {
    if (openSession) {
      closeSessionStmt.run(nextSnapshot.at, nextSnapshot.at, nextSnapshot.at, openSession.id);
    }
    insertSessionStmt.run(
      sessionId,
      machineId,
      nextSnapshot.status,
      nextSnapshot.task_name,
      nextSnapshot.print_file,
      nextSnapshot.source,
      nextSnapshot.at,
      nextSnapshot.at,
      nextSnapshot.at,
      nextSnapshot.at
    );
    recordIssueTransition(machineId, nextSnapshot);
  })();

  return sessionId;
}

function buildIssueLogs(rangeStartIso, rangeEndIso, nowMs) {
  const rows = db.prepare(`
    SELECT e.*, m.code AS machine_code, m.name AS machine_name, m.beehive_data AS machine_cloud_data
    FROM machine_issue_events e
    JOIN machines m ON m.id = e.machine_id
    WHERE e.started_at < ?
      AND (
        e.ended_at IS NULL
        OR COALESCE(e.ended_at, e.updated_at, e.started_at) > ?
      )
    ORDER BY e.started_at DESC
    LIMIT 120
  `).all(rangeEndIso, rangeStartIso);

  const severityRank = {
    '致命': 0,
    '严重': 1,
    '打印错误': 1,
    '一般': 2,
    '提示': 3,
  };

  return rows.map(row => {
    const machineCloud = parseJsonSafe(row.machine_cloud_data) || {};
    const issueCode = cleanText(row.issue_code) || buildPrintErrorCode(machineCloud?.print_error);
    const issueMessage = cleanText(row.issue_message) || cleanText(machineCloud?.print_error_display?.message);
    const startedMs = toMs(row.started_at);
    const endedMs = toMs(row.ended_at);
    const durationMinutes = row.duration_minutes != null
      ? Number(row.duration_minutes)
      : (startedMs != null ? ((endedMs != null ? endedMs : nowMs) - startedMs) / 60000 : null);

    return {
      id: row.id,
      machine_id: row.machine_id,
      machine_code: row.machine_code,
      machine_name: row.machine_name,
      issue_status: row.issue_status,
      resolved_status: row.resolved_status,
      source: row.source,
      task_name: row.task_name,
      print_file: row.print_file,
      issue_code: issueCode,
      issue_message: issueMessage,
      started_at: row.started_at,
      ended_at: row.ended_at,
      duration_minutes: durationMinutes,
      severity_label: cleanText(row.severity_label) || resolveIssueSeverity({ status: row.issue_status }).label,
      severity_color: cleanText(row.severity_color) || resolveIssueSeverity({ status: row.issue_status }).color,
      is_open: !row.ended_at,
    };
  }).filter(item => !isFilteredIssue(item)).sort((left, right) => {
    const openDelta = Number(Boolean(right.is_open)) - Number(Boolean(left.is_open));
    if (openDelta !== 0) return openDelta;

    const leftDuration = Number(left.duration_minutes) || 0;
    const rightDuration = Number(right.duration_minutes) || 0;
    if (rightDuration !== leftDuration) return rightDuration - leftDuration;

    const leftSeverity = severityRank[left.severity_label] ?? 9;
    const rightSeverity = severityRank[right.severity_label] ?? 9;
    if (leftSeverity !== rightSeverity) return leftSeverity - rightSeverity;

    const leftTime = toMs(left.is_open ? left.started_at : (left.ended_at || left.started_at));
    const rightTime = toMs(right.is_open ? right.started_at : (right.ended_at || right.started_at));
    if (rightTime !== leftTime) return rightTime - leftTime;

    return String(left.machine_name || left.machine_code || '').localeCompare(String(right.machine_name || right.machine_code || ''), 'zh-CN');
  });
}

function syncOpenIssueEvents() {
  const nowIso = new Date().toISOString();
  const openIssueSessions = listOpenIssueSessionsStmt.all();
  const openIssues = listOpenIssuesStmt.all();
  const sessionMap = new Map(openIssueSessions.map(session => [session.machine_id, session]));
  const issueMap = new Map(openIssues.map(issue => [issue.machine_id, issue]));

  db.transaction(() => {
    openIssues.forEach(issue => {
      const session = sessionMap.get(issue.machine_id);
      const sessionStatus = cleanText(session?.status);
      const nextIsIssue = isIssueStatus(sessionStatus);

      if (!session || !nextIsIssue) {
        const startedMs = toMs(issue.started_at);
        const endedMs = toMs(issue.updated_at) || toMs(nowIso);
        const durationMinutes = startedMs != null && endedMs != null && endedMs >= startedMs
          ? (endedMs - startedMs) / 60000
          : null;
        closeIssueStmt.run(
          session?.last_seen_at || nowIso,
          sessionStatus || 'idle',
          durationMinutes,
          session?.last_seen_at || nowIso,
          issue.id
        );
        issueMap.delete(issue.machine_id);
        return;
      }

      if (String(issue.issue_status || '') === String(session.status || '')) {
        const severity = resolveIssueSeverity({
          status: session.status,
          issue_severity_label: issue.severity_label,
          issue_severity_color: issue.severity_color,
        });
        updateOpenIssueStmt.run(
          cleanText(session.task_name),
          cleanText(session.print_file),
          cleanText(issue.issue_code),
          cleanText(issue.issue_message),
          severity.label,
          severity.color,
          resolveFeishuNotifyAfterAt(session.status, issue.started_at, issue),
          cleanText(session.last_seen_at) || cleanText(session.started_at) || nowIso,
          issue.id
        );
        return;
      }

      const issueStartedMs = toMs(issue.started_at);
      const switchAt = cleanText(session.started_at) || nowIso;
      const switchMs = toMs(switchAt);
      const durationMinutes = issueStartedMs != null && switchMs != null && switchMs >= issueStartedMs
        ? (switchMs - issueStartedMs) / 60000
        : null;
      const feishuNotifyAfterAt = resolveFeishuNotifyAfterAt(session.status, switchAt, issue);

      closeIssueStmt.run(
        switchAt,
        session.status,
        durationMinutes,
        switchAt,
        issue.id
      );
      issueMap.delete(issue.machine_id);
    });

    openIssueSessions.forEach(session => {
      if (issueMap.has(session.machine_id)) return;
      const severity = resolveIssueSeverity({ status: session.status });
      const feishuNotifyAfterAt = resolveFeishuNotifyAfterAt(
        session.status,
        cleanText(session.started_at) || nowIso
      );
      insertIssueStmt.run(
        randomUUID(),
        session.machine_id,
        session.status,
        cleanText(session.source) || 'mqtt',
        cleanText(session.task_name),
        cleanText(session.print_file),
        null,
        null,
        severity.label,
        severity.color,
        feishuNotifyAfterAt,
        cleanText(session.started_at) || nowIso,
        cleanText(session.last_seen_at) || cleanText(session.started_at) || nowIso,
        cleanText(session.last_seen_at) || cleanText(session.started_at) || nowIso
      );
    });
  })();

  feishuNotifier.processPendingIssueAlertsLater();
}

function getAnalytics(options = {}) {
  syncOpenIssueEvents();
  const { rangeStartMs, rangeEndMs, days } = resolveRange(options);
  const requestedMachineId = cleanText(options.machine_id);
  const nowMs = Date.now();
  const rangeStartIso = new Date(rangeStartMs).toISOString();
  const rangeEndIso = new Date(rangeEndMs).toISOString();

  const machines = db.prepare(`
    SELECT id, code, name, status, created_at
    FROM machines
    ORDER BY code
  `).all();

  const sessions = db.prepare(`
    SELECT s.*, m.code AS machine_code, m.name AS machine_name
    FROM machine_activity_sessions s
    JOIN machines m ON m.id = s.machine_id
    WHERE s.started_at < ? AND COALESCE(s.ended_at, s.last_seen_at, s.started_at) > ?
    ORDER BY s.machine_id, s.started_at
  `).all(rangeEndIso, rangeStartIso);

  const trackingStartedAt = db.prepare(`
    SELECT MIN(started_at) AS started_at
    FROM machine_activity_sessions
  `).get()?.started_at || null;

  const machineMap = new Map(machines.map(machine => {
    const createdMs = toMs(machine.created_at) || rangeStartMs;
    const capacityMinutes = Math.max((rangeEndMs - Math.max(rangeStartMs, createdMs)) / 60000, 0);
    return [machine.id, {
      machine_id: machine.id,
      code: machine.code,
      name: machine.name,
      current_status: machine.status || 'offline',
      work_minutes: 0,
      idle_minutes: 0,
      paused_minutes: 0,
      error_minutes: 0,
      offline_minutes: 0,
      observed_minutes: 0,
      capacity_minutes: capacityMinutes,
      last_activity_at: null,
    }];
  }));

  let totalWorkMinutes = 0;
  let totalIdleMinutes = 0;
  let totalPausedMinutes = 0;
  let totalErrorMinutes = 0;
  let totalObservedMinutes = 0;
  let totalOfflineMinutes = 0;

  const printSegments = [];

  sessions.forEach(session => {
    const entry = machineMap.get(session.machine_id);
    if (!entry) return;

    const startMs = toMs(session.started_at);
    const endMs = getSessionEndMs(session, nowMs, rangeEndMs);
    if (startMs == null || endMs == null) return;

    const minutes = overlapMinutes(startMs, endMs, rangeStartMs, rangeEndMs);
    if (minutes <= 0) return;

    entry.observed_minutes += minutes;
    totalObservedMinutes += minutes;

    const sessionLastActivityMs = toMs(session.last_seen_at) || endMs;
    if (!entry.last_activity_at || (toMs(entry.last_activity_at) || 0) < sessionLastActivityMs) {
      entry.last_activity_at = new Date(sessionLastActivityMs).toISOString();
    }

    if (session.status === 'printing') {
      entry.work_minutes += minutes;
      totalWorkMinutes += minutes;
      const label = getTrackedLabel(session);
      if (label) {
        printSegments.push({
          machine_id: session.machine_id,
          label,
          start_ms: Math.max(startMs, rangeStartMs),
          end_ms: Math.min(endMs, rangeEndMs),
          minutes,
        });
      }
      return;
    }

    if (IDLE_STATUSES.has(session.status)) {
      entry.idle_minutes += minutes;
      totalIdleMinutes += minutes;
      return;
    }

    if (session.status === 'paused') {
      entry.paused_minutes += minutes;
      totalPausedMinutes += minutes;
      return;
    }

    if (session.status === 'error') {
      entry.error_minutes += minutes;
      totalErrorMinutes += minutes;
      return;
    }

    if (session.status === 'offline') {
      entry.offline_minutes += minutes;
      totalOfflineMinutes += minutes;
    }
  });

  const machineStats = Array.from(machineMap.values())
    .map(item => ({
      ...item,
      work_ratio: item.observed_minutes > 0 ? (item.work_minutes / item.observed_minutes) * 100 : 0,
      coverage_ratio: item.capacity_minutes > 0 ? (item.observed_minutes / item.capacity_minutes) * 100 : 0,
    }))
    .sort((left, right) => {
      if (right.work_minutes !== left.work_minutes) return right.work_minutes - left.work_minutes;
      return String(left.code || '').localeCompare(String(right.code || ''), 'zh-CN');
    });

  const selectedMachineId = pickSelectedMachineId(machineStats, requestedMachineId);
  const selectedMachine = selectedMachineId
    ? machineStats.find(item => item.machine_id === selectedMachineId) || null
    : null;

  const machineInfoMap = new Map(machines.map(machine => [machine.id, machine]));
  const selectedMachineActiveFromMs = selectedMachineId
    ? Math.max(toMs(machineInfoMap.get(selectedMachineId)?.created_at) || rangeStartMs, rangeStartMs)
    : rangeStartMs;
  const selectedMachineSessions = selectedMachineId
    ? sessions.filter(session => session.machine_id === selectedMachineId)
    : [];

  const machine_trends = selectedMachineId
    ? {
      hour: summarizeSessionsIntoBuckets(
        selectedMachineSessions,
        buildTrendBuckets(Math.max(rangeEndMs - (2 * DAY_MS), rangeStartMs), rangeEndMs, 'hour'),
        selectedMachineActiveFromMs,
        rangeEndMs,
        nowMs
      ),
      day: summarizeSessionsIntoBuckets(
        selectedMachineSessions,
        buildTrendBuckets(rangeStartMs, rangeEndMs, 'day'),
        selectedMachineActiveFromMs,
        rangeEndMs,
        nowMs
      ),
      week: summarizeSessionsIntoBuckets(
        selectedMachineSessions,
        buildTrendBuckets(rangeStartMs, rangeEndMs, 'week'),
        selectedMachineActiveFromMs,
        rangeEndMs,
        nowMs
      ),
    }
    : { hour: [], day: [], week: [] };

  const mergedRuns = [];
  let currentRun = null;
  const sortedSegments = printSegments.sort((left, right) => {
    if (left.machine_id !== right.machine_id) return String(left.machine_id).localeCompare(String(right.machine_id));
    if (left.label !== right.label) return left.label.localeCompare(right.label, 'zh-CN');
    return left.start_ms - right.start_ms;
  });

  sortedSegments.forEach(segment => {
    if (
      currentRun
      && currentRun.machine_id === segment.machine_id
      && currentRun.label === segment.label
      && (segment.start_ms - currentRun.end_ms) <= PRINT_CONTINUATION_GAP_MS
    ) {
      currentRun.end_ms = Math.max(currentRun.end_ms, segment.end_ms);
      currentRun.minutes += segment.minutes;
      return;
    }

    if (currentRun) mergedRuns.push(currentRun);
    currentRun = { ...segment };
  });
  if (currentRun) mergedRuns.push(currentRun);

  const modelMap = new Map();
  mergedRuns.forEach(run => {
    const existing = modelMap.get(run.label) || {
      label: run.label,
      print_runs: 0,
      total_minutes: 0,
      machines: new Set(),
      last_print_at: null,
    };
    existing.print_runs += 1;
    existing.total_minutes += run.minutes;
    existing.machines.add(run.machine_id);
    existing.last_print_at = !existing.last_print_at || existing.last_print_at < run.end_ms
      ? run.end_ms
      : existing.last_print_at;
    modelMap.set(run.label, existing);
  });

  const topModels = Array.from(modelMap.values())
    .map(item => ({
      label: item.label,
      print_runs: item.print_runs,
      total_minutes: item.total_minutes,
      machine_count: item.machines.size,
      last_print_at: item.last_print_at ? new Date(item.last_print_at).toISOString() : null,
    }))
    .sort((left, right) => {
      if (right.print_runs !== left.print_runs) return right.print_runs - left.print_runs;
      return right.total_minutes - left.total_minutes;
    });

  const issueLogs = buildIssueLogs(rangeStartIso, rangeEndIso, nowMs);
  const issueOverview = issueLogs.reduce((summary, item) => {
    summary.total += 1;
    if (item.is_open) summary.open += 1;
    summary[item.issue_status] = (summary[item.issue_status] || 0) + 1;
    return summary;
  }, {
    total: 0,
    open: 0,
    paused: 0,
    error: 0,
    offline: 0,
  });

  const capacityMinutes = machineStats.reduce((sum, item) => sum + item.capacity_minutes, 0);
  const overview = {
    machine_count: machines.length,
    observed_machines: machineStats.filter(item => item.observed_minutes > 0).length,
    work_minutes: totalWorkMinutes,
    idle_minutes: totalIdleMinutes,
    paused_minutes: totalPausedMinutes,
    error_minutes: totalErrorMinutes,
    offline_minutes: totalOfflineMinutes,
    observed_minutes: totalObservedMinutes,
    coverage_ratio: capacityMinutes > 0 ? (totalObservedMinutes / capacityMinutes) * 100 : 0,
    print_runs: mergedRuns.length,
    active_prints: machineStats.filter(item => item.current_status === 'printing').length,
  };

  return {
    days,
    range_start: rangeStartIso,
    range_end: rangeEndIso,
    tracking_started_at: trackingStartedAt,
    overview,
    machines: machineStats,
    top_models: topModels,
    selected_machine_id: selectedMachineId,
    selected_machine: selectedMachine,
    machine_trends,
    shift_utilization: buildShiftUtilization(machines, sessions, rangeStartMs, rangeEndMs, nowMs),
    issue_logs: issueLogs,
    issue_overview: issueOverview,
  };
}

module.exports = {
  recordSnapshot,
  getAnalytics,
};
