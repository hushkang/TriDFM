const crypto = require('crypto');
const axios = require('axios');
const db = require('../db/database');
const bambuHms = require('./bambuHms');

const SETTING_KEYS = {
  webhook: 'feishu_device_alert_webhook',
  secret: 'feishu_device_alert_secret',
  enabled: 'feishu_device_alert_enabled',
  notifyPaused: 'feishu_device_alert_notify_paused',
  notifyError: 'feishu_device_alert_notify_error',
  notifyRecovery: 'feishu_device_alert_notify_recovery',
  atAll: 'feishu_device_alert_at_all',
};

const ISSUE_ALERT_POLL_MS = 60 * 1000;
const IGNORED_NOTIFICATION_ISSUE_CODES = new Set(['0500C011']);
const IGNORED_NOTIFICATION_MESSAGE_PATTERNS = [
  '检测到 microsd 卡性能下降',
  '检测到 micro sd 卡性能下降',
  'detected microsd card performance degradation',
  'sd card performance degradation has been detected',
];

const state = {
  timer: null,
  processing: false,
};

function getSetting(key) {
  return db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key)?.value ?? null;
}

function setSetting(key, value) {
  const now = new Date().toISOString();
  db.prepare('INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)')
    .run(key, value, now);
}

function asBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function cleanText(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text || null;
}

function parseJsonSafe(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function normalizeIssueCode(value) {
  const text = cleanText(value);
  if (!text) return '';
  return text.replace(/[^0-9a-f]/gi, '').toUpperCase();
}

function normalizeIssueMessage(value) {
  return String(cleanText(value) || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function shouldIgnoreNotification(detail = {}, snapshot = {}) {
  const codes = [
    normalizeIssueCode(detail?.code),
    normalizeIssueCode(snapshot?.issue_code),
  ].filter(Boolean);

  if (codes.some(code => IGNORED_NOTIFICATION_ISSUE_CODES.has(code))) {
    return true;
  }

  const messages = [
    normalizeIssueMessage(detail?.message),
    normalizeIssueMessage(snapshot?.issue_message),
  ].filter(Boolean);

  return messages.some(message =>
    IGNORED_NOTIFICATION_MESSAGE_PATTERNS.some(pattern => message.includes(pattern))
  );
}

function maskWebhook(url) {
  if (!url) return '';
  const trimmed = String(url).trim();
  if (trimmed.length <= 18) return trimmed;
  return `${trimmed.slice(0, 32)}...${trimmed.slice(-6)}`;
}

function getConfig() {
  const webhook = cleanText(getSetting(SETTING_KEYS.webhook));
  const secret = cleanText(getSetting(SETTING_KEYS.secret));
  return {
    webhook,
    secret,
    enabled: asBool(getSetting(SETTING_KEYS.enabled), false),
    notify_paused: asBool(getSetting(SETTING_KEYS.notifyPaused), true),
    notify_error: asBool(getSetting(SETTING_KEYS.notifyError), true),
    notify_recovery: asBool(getSetting(SETTING_KEYS.notifyRecovery), false),
    at_all: asBool(getSetting(SETTING_KEYS.atAll), false),
  };
}

function getConfigSummary() {
  const config = getConfig();
  return {
    enabled: config.enabled,
    webhook_configured: Boolean(config.webhook),
    webhook_masked: maskWebhook(config.webhook),
    secret_configured: Boolean(config.secret),
    notify_paused: config.notify_paused,
    notify_error: config.notify_error,
    notify_recovery: config.notify_recovery,
    at_all: config.at_all,
  };
}

function saveConfig(input = {}) {
  const current = getConfig();
  const next = {
    webhook: cleanText(input.webhook) ?? current.webhook,
    secret: cleanText(input.secret) ?? current.secret,
    enabled: input.enabled == null ? current.enabled : Boolean(input.enabled),
    notify_paused: input.notify_paused == null ? current.notify_paused : Boolean(input.notify_paused),
    notify_error: input.notify_error == null ? current.notify_error : Boolean(input.notify_error),
    notify_recovery: input.notify_recovery == null ? current.notify_recovery : Boolean(input.notify_recovery),
    at_all: input.at_all == null ? current.at_all : Boolean(input.at_all),
  };

  db.transaction(() => {
    setSetting(SETTING_KEYS.webhook, next.webhook || '');
    setSetting(SETTING_KEYS.secret, next.secret || '');
    setSetting(SETTING_KEYS.enabled, next.enabled ? '1' : '0');
    setSetting(SETTING_KEYS.notifyPaused, next.notify_paused ? '1' : '0');
    setSetting(SETTING_KEYS.notifyError, next.notify_error ? '1' : '0');
    setSetting(SETTING_KEYS.notifyRecovery, next.notify_recovery ? '1' : '0');
    setSetting(SETTING_KEYS.atAll, next.at_all ? '1' : '0');
  })();

  return getConfigSummary();
}

function signRequest(secret, timestamp) {
  const stringToSign = `${timestamp}\n${secret}`;
  return crypto.createHmac('sha256', stringToSign).digest('base64');
}

function formatDateTime(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return String(value || '');
  return date.toLocaleString('zh-CN', {
    hour12: false,
    timeZone: 'Asia/Shanghai',
  });
}

function statusLabel(status) {
  return {
    paused: '已暂停',
    error: '故障',
    offline: '离线',
    printing: '打印中',
    idle: '空闲',
  }[String(status || '')] || String(status || '未知状态');
}

async function resolveIssueDetail(machine, cloud = {}, snapshot = {}) {
  const deviceType = cleanText(cloud?.dev_product_name) || cleanText(machine?.model) || '';

  if (cloud?.print_error) {
    const detail = await bambuHms.describePrintError(cloud.print_error, deviceType);
    if (detail) {
      return {
        code: detail.error_code || '',
        message: detail.message || '',
        recommended_action: detail.recommended_action || '',
      };
    }
  }

  if (Array.isArray(cloud?.hms) && cloud.hms.length > 0) {
    const list = await bambuHms.describeHmsList(cloud.hms, deviceType);
    const first = list[0];
    if (first) {
      return {
        code: first.hms_code || '',
        message: first.message || '',
        recommended_action: first.recommended_action || '',
      };
    }
  }

  return {
    code: cleanText(snapshot.issue_code) || '',
    message: cleanText(snapshot.issue_message) || '',
    recommended_action: '',
  };
}

function buildIssueText({ machine, snapshot, detail, atAll = false }) {
  const lines = [
    '[TriDFM 设备通知]',
    `类型：${statusLabel(snapshot.status)}`,
    `设备：${cleanText(machine?.name) || cleanText(machine?.code) || '未命名设备'}`,
  ];

  if (machine?.code && machine?.code !== machine?.name) {
    lines.push(`编号：${machine.code}`);
  }

  const model = cleanText(machine?.model) || cleanText(machine?.type);
  if (model) {
    lines.push(`机型：${model}`);
  }

  const taskLabel = cleanText(snapshot?.print_file)
    || cleanText(snapshot?.task_name)
    || cleanText(machine?.cloud_data?.print_file)
    || cleanText(machine?.cloud_data?.task_name);
  if (taskLabel) {
    lines.push(`任务：${taskLabel}`);
  }

  lines.push(`时间：${formatDateTime(snapshot.at)}`);

  if (detail?.code) {
    lines.push(`报码：${detail.code}`);
  }

  if (detail?.message) {
    lines.push(`说明：${detail.message}`);
  }

  if (detail?.recommended_action) {
    lines.push(`建议：${detail.recommended_action}`);
  }

  if (atAll) {
    lines.push('<at user_id="all">所有人</at>');
  }

  return lines.join('\n');
}

async function postTextMessage(text) {
  const config = getConfig();
  if (!config.enabled || !config.webhook) return { skipped: true, reason: 'disabled_or_missing_webhook' };

  const payload = {
    msg_type: 'text',
    content: { text },
  };

  if (config.secret) {
    const timestamp = Math.floor(Date.now() / 1000);
    payload.timestamp = String(timestamp);
    payload.sign = signRequest(config.secret, timestamp);
  }

  const response = await axios.post(config.webhook, payload, {
    timeout: 10000,
    headers: { 'Content-Type': 'application/json' },
  });

  const result = response?.data || {};
  if (result.code && result.code !== 0) {
    throw new Error(result.msg || `飞书机器人返回异常: ${result.code}`);
  }

  return result;
}

async function notifyDeviceIssue({ machineId, snapshot = {} }) {
  const config = getConfig();
  if (!config.enabled || !machineId) return { skipped: true, reason: 'disabled_or_missing_machine' };

  const status = String(snapshot.status || '');
  if (status === 'paused' && !config.notify_paused) return { skipped: true, reason: 'paused_disabled' };
  if (status === 'error' && !config.notify_error) return { skipped: true, reason: 'error_disabled' };
  if (!['paused', 'error'].includes(status)) return { skipped: true, reason: 'unsupported_status' };

  const machine = db.prepare(`
    SELECT id, code, name, type, model, beehive_data
    FROM machines
    WHERE id = ?
  `).get(machineId);
  if (!machine) return { skipped: true, reason: 'machine_not_found' };

  const cloudData = parseJsonSafe(machine.beehive_data) || {};
  const detail = await resolveIssueDetail({ ...machine, cloud_data: cloudData }, cloudData, snapshot);
  if (shouldIgnoreNotification(detail, snapshot)) {
    return { skipped: true, reason: 'ignored_issue_type' };
  }

  const text = buildIssueText({
    machine: { ...machine, cloud_data: cloudData },
    snapshot,
    detail,
    atAll: config.at_all,
  });

  return postTextMessage(text);
}

function notifyDeviceIssueLater(payload) {
  notifyDeviceIssue(payload).catch(err => {
    console.error('Feishu device alert failed:', err.message);
  });
}

function markIssueNotified(issueId, at = new Date().toISOString()) {
  db.prepare(`
    UPDATE machine_issue_events
    SET feishu_notified_at = ?, updated_at = ?
    WHERE id = ?
  `).run(at, at, issueId);
}

async function processPendingIssueAlerts() {
  if (state.processing) return { skipped: true, reason: 'processing' };
  state.processing = true;

  try {
    const config = getConfig();
    if (!config.enabled || !config.webhook) {
      return { skipped: true, reason: 'disabled_or_missing_webhook' };
    }

    const nowIso = new Date().toISOString();
    const rows = db.prepare(`
      SELECT id, machine_id, issue_status, task_name, print_file, issue_code, issue_message,
             started_at, feishu_notify_after_at, feishu_notified_at
      FROM machine_issue_events
      WHERE ended_at IS NULL
        AND feishu_notified_at IS NULL
        AND issue_status IN ('paused', 'error')
        AND COALESCE(feishu_notify_after_at, started_at) <= ?
      ORDER BY COALESCE(feishu_notify_after_at, started_at), started_at
      LIMIT 50
    `).all(nowIso);

    let sent = 0;

    for (const row of rows) {
      await notifyDeviceIssue({
        machineId: row.machine_id,
        snapshot: {
          status: row.issue_status,
          task_name: row.task_name,
          print_file: row.print_file,
          issue_code: row.issue_code,
          issue_message: row.issue_message,
          at: row.started_at,
        },
      });
      markIssueNotified(row.id, new Date().toISOString());
      sent += 1;
    }

    return { success: true, sent };
  } finally {
    state.processing = false;
  }
}

function processPendingIssueAlertsLater() {
  setTimeout(() => {
    processPendingIssueAlerts().catch(err => {
      console.error('Feishu pending alert processing failed:', err.message);
    });
  }, 0);
}

function startIssueAlertScheduler() {
  if (state.timer) return;
  state.timer = setInterval(() => {
    processPendingIssueAlerts().catch(err => {
      console.error('Feishu pending alert scheduler failed:', err.message);
    });
  }, ISSUE_ALERT_POLL_MS);
}

function stopIssueAlertScheduler() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}

async function sendTestMessage(message) {
  const text = cleanText(message) || '[TriDFM 设备通知]\n飞书机器人测试成功，后续暂停/故障会自动推送到本群。';
  return postTextMessage(text);
}

module.exports = {
  getConfig,
  getConfigSummary,
  saveConfig,
  sendTestMessage,
  notifyDeviceIssue,
  notifyDeviceIssueLater,
  processPendingIssueAlerts,
  processPendingIssueAlertsLater,
  startIssueAlertScheduler,
  stopIssueAlertScheduler,
};
