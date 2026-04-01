const { randomUUID } = require('crypto');
const db = require('../db/database');

const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_DAYS = 90;
const RETENTION_RUN_INTERVAL_MS = 6 * 60 * 60 * 1000;

const SAMPLE_INTERVALS_MS = {
  printing: 60 * 1000,
  paused: 2 * 60 * 1000,
  error: 2 * 60 * 1000,
  idle: 5 * 60 * 1000,
  online: 5 * 60 * 1000,
  offline: 10 * 60 * 1000,
  default: 5 * 60 * 1000,
};

const getLastSampleStmt = db.prepare(`
  SELECT *
  FROM machine_telemetry_samples
  WHERE machine_id = ?
  ORDER BY sampled_at DESC
  LIMIT 1
`);

const insertSampleStmt = db.prepare(`
  INSERT INTO machine_telemetry_samples (
    id, machine_id, source, sampled_at, status, task_name, print_file, current_stage,
    progress, remaining_time, nozzle_temp, nozzle_target_temp, bed_temp, bed_target_temp,
    chamber_temp, layer_current, layer_total, speed_level, wifi_signal, alert_count,
    current_tray, target_tray, created_at
  ) VALUES (
    ?, ?, ?, ?, ?, ?, ?, ?,
    ?, ?, ?, ?, ?, ?,
    ?, ?, ?, ?, ?, ?,
    ?, ?, ?
  )
`);

const deleteOldSamplesStmt = db.prepare(`
  DELETE FROM machine_telemetry_samples
  WHERE sampled_at < ?
`);

const selectRecentSamplesStmt = db.prepare(`
  SELECT *
  FROM machine_telemetry_samples
  WHERE machine_id = ?
    AND sampled_at >= ?
  ORDER BY sampled_at DESC
  LIMIT ?
`);

let lastRetentionRunAt = 0;

function cleanText(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text || null;
}

function toFiniteNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string') {
    const match = value.match(/-?\d+(\.\d+)?/);
    if (!match) return null;
    value = match[0];
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toMs(value) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function parseTrayIndex(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw === '255') return null;
  if (raw === '254') return 254;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function deriveAlertCount(cloud = {}) {
  const hmsCount = Array.isArray(cloud.hms) ? cloud.hms.length : 0;
  const printErrorCount = cloud.print_error && Number(cloud.print_error) !== 0 ? 1 : 0;
  return hmsCount + printErrorCount;
}

function buildSnapshot(cloud = {}, options = {}) {
  const sampledAt = cleanText(options.at) || new Date().toISOString();
  return {
    source: cleanText(options.source) || 'mqtt',
    sampled_at: sampledAt,
    status: cleanText(options.status || cloud.status) || 'idle',
    task_name: cleanText(cloud.task_name),
    print_file: cleanText(cloud.print_file),
    current_stage: cleanText(cloud.current_stage),
    progress: toFiniteNumber(cloud.progress),
    remaining_time: toFiniteNumber(cloud.remaining_time),
    nozzle_temp: toFiniteNumber(cloud.nozzle_temp),
    nozzle_target_temp: toFiniteNumber(cloud.nozzle_target_temp),
    bed_temp: toFiniteNumber(cloud.bed_temp),
    bed_target_temp: toFiniteNumber(cloud.bed_target_temp),
    chamber_temp: toFiniteNumber(cloud.chamber_temp),
    layer_current: toFiniteNumber(cloud.layer_current),
    layer_total: toFiniteNumber(cloud.layer_total),
    speed_level: toFiniteNumber(cloud.speed_level),
    wifi_signal: toFiniteNumber(cloud.wifi_signal),
    alert_count: deriveAlertCount(cloud),
    current_tray: parseTrayIndex(cloud?.ams?.tray_now),
    target_tray: parseTrayIndex(cloud?.ams?.tray_tar),
  };
}

function hasNumericDelta(left, right, delta) {
  if (left == null || right == null) return false;
  return Math.abs(Number(left) - Number(right)) >= delta;
}

function shouldPersistSample(last, next, options = {}) {
  if (!next?.status) return false;
  if (options.force) return true;
  if (!last) return true;

  if (cleanText(last.status) !== cleanText(next.status)) return true;
  if (cleanText(last.task_name) !== cleanText(next.task_name)) return true;
  if (cleanText(last.print_file) !== cleanText(next.print_file)) return true;
  if (cleanText(last.current_stage) !== cleanText(next.current_stage)) return true;
  if (toFiniteNumber(last.alert_count) !== toFiniteNumber(next.alert_count)) return true;
  if (toFiniteNumber(last.current_tray) !== toFiniteNumber(next.current_tray)) return true;
  if (toFiniteNumber(last.target_tray) !== toFiniteNumber(next.target_tray)) return true;

  if (hasNumericDelta(last.progress, next.progress, 5)) return true;
  if (hasNumericDelta(last.remaining_time, next.remaining_time, 15)) return true;
  if (hasNumericDelta(last.nozzle_temp, next.nozzle_temp, 5)) return true;
  if (hasNumericDelta(last.bed_temp, next.bed_temp, 3)) return true;
  if (hasNumericDelta(last.chamber_temp, next.chamber_temp, 3)) return true;
  if (hasNumericDelta(last.layer_current, next.layer_current, 5)) return true;

  const lastSampledAtMs = toMs(last.sampled_at);
  const nextSampledAtMs = toMs(next.sampled_at);
  if (lastSampledAtMs == null || nextSampledAtMs == null) return true;

  const intervalMs = SAMPLE_INTERVALS_MS[next.status] || SAMPLE_INTERVALS_MS.default;
  return (nextSampledAtMs - lastSampledAtMs) >= intervalMs;
}

function pruneOldSamples(nowMs = Date.now()) {
  if ((nowMs - lastRetentionRunAt) < RETENTION_RUN_INTERVAL_MS) return;
  lastRetentionRunAt = nowMs;
  const cutoffIso = new Date(nowMs - (RETENTION_DAYS * DAY_MS)).toISOString();
  deleteOldSamplesStmt.run(cutoffIso);
}

function recordSample(machineId, cloud = {}, options = {}) {
  if (!machineId || !cloud) return null;

  const snapshot = buildSnapshot(cloud, options);
  const last = getLastSampleStmt.get(machineId);
  if (!shouldPersistSample(last, snapshot, options)) {
    pruneOldSamples(toMs(snapshot.sampled_at) || Date.now());
    return last?.id || null;
  }

  const id = randomUUID();
  insertSampleStmt.run(
    id,
    machineId,
    snapshot.source,
    snapshot.sampled_at,
    snapshot.status,
    snapshot.task_name,
    snapshot.print_file,
    snapshot.current_stage,
    snapshot.progress,
    snapshot.remaining_time,
    snapshot.nozzle_temp,
    snapshot.nozzle_target_temp,
    snapshot.bed_temp,
    snapshot.bed_target_temp,
    snapshot.chamber_temp,
    snapshot.layer_current,
    snapshot.layer_total,
    snapshot.speed_level,
    snapshot.wifi_signal,
    snapshot.alert_count,
    snapshot.current_tray,
    snapshot.target_tray,
    snapshot.sampled_at
  );

  pruneOldSamples(toMs(snapshot.sampled_at) || Date.now());
  return id;
}

function getRecentSamples(machineId, options = {}) {
  if (!machineId) return [];
  const hours = clamp(options.hours, 1, 24 * 30, 6);
  const limit = clamp(options.limit, 10, 2000, 240);
  const cutoffIso = new Date(Date.now() - (hours * 60 * 60 * 1000)).toISOString();
  return selectRecentSamplesStmt.all(machineId, cutoffIso, limit).reverse();
}

function deleteSamplesByMachine(machineId) {
  if (!machineId) return;
  db.prepare('DELETE FROM machine_telemetry_samples WHERE machine_id = ?').run(machineId);
}

module.exports = {
  recordSample,
  getRecentSamples,
  deleteSamplesByMachine,
};
