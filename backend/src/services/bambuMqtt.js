const axios = require('axios');
const mqtt = require('mqtt');
const db = require('../db/database');
const bambuHms = require('./bambuHms');
const machineActivity = require('./machineActivity');
const telemetryHistory = require('./telemetryHistory');

const BAMBU_REGIONS = {
  0: {
    api: 'https://api.bambulab.com',
    website: 'https://bambulab.com',
    broker: 'mqtts://us.mqtt.bambulab.com:8883',
  },
  1: {
    api: 'https://api.bambulab.cn',
    website: 'https://bambulab.cn',
    broker: 'mqtts://cn.mqtt.bambulab.com:8883',
  },
};

const PUSHALL_INTERVAL_MS = 60 * 1000;
const SPEED_PROFILE_LABELS = {
  1: 'silent',
  2: 'standard',
  3: 'sport',
  4: 'ludicrous',
};

const state = {
  client: null,
  connected: false,
  deviceIds: new Set(),
  accountSignature: null,
  account: null,
  messageCount: 0,
  lastMessageAt: null,
  lastConnectedAt: null,
  lastError: null,
  pushTimer: null,
  sequenceId: 0,
};

function isMqttEnabled() {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'bambu_mqtt_enabled'").get();
  if (!row) return true;
  return ['1', 'true', 'yes', 'on'].includes(String(row.value || '').trim().toLowerCase());
}

function setMqttEnabled(enabled) {
  const now = new Date().toISOString();
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('bambu_mqtt_enabled', ?, ?)")
    .run(enabled ? '1' : '0', now);
}

function getRegionConfig(region = 1) {
  return BAMBU_REGIONS[Number(region)] || BAMBU_REGIONS[1];
}

function getStoredAccount() {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'bambu_account'").get();
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

function saveAccount(account) {
  const now = new Date().toISOString();
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('bambu_account', ?, ?)")
    .run(JSON.stringify(account), now);
}

function firstNonEmpty(...values) {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    return value;
  }
  return null;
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

function parseJsonSafe(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function mergeObject(existing, incoming) {
  if (!existing && !incoming) return null;
  if (!existing) return incoming || null;
  if (!incoming) return existing || null;
  return { ...existing, ...incoming };
}

function mergeArrayById(existingItems, incomingItems, mergeItem) {
  const existing = Array.isArray(existingItems) ? existingItems : [];
  const incoming = Array.isArray(incomingItems) ? incomingItems : [];
  if (incoming.length === 0) return existing.length ? existing : incoming;
  if (existing.length === 0) return incoming;

  const existingMap = new Map(
    existing.map((item, index) => [String(firstNonEmpty(item?.id, item?.tray_id, index)), item])
  );
  const seen = new Set();
  const merged = [];

  incoming.forEach((item, index) => {
    const key = String(firstNonEmpty(item?.id, item?.tray_id, index));
    seen.add(key);
    merged.push(mergeItem(existingMap.get(key), item));
  });

  existing.forEach((item, index) => {
    const key = String(firstNonEmpty(item?.id, item?.tray_id, index));
    if (!seen.has(key)) merged.push(item);
  });

  return merged.sort((a, b) => {
    const left = toFiniteNumber(a?.id);
    const right = toFiniteNumber(b?.id);
    if (left == null || right == null) return 0;
    return left - right;
  });
}

function mergeTray(existing, incoming) {
  return mergeObject(existing, incoming);
}

function mergeAmsModule(existing, incoming) {
  const merged = mergeObject(existing, incoming) || {};
  merged.tray = mergeArrayById(existing?.tray, incoming?.tray, mergeTray);
  return merged;
}

function mergeAms(existing, incoming) {
  if (!existing && !incoming) return null;
  if (!existing) return incoming || null;
  if (!incoming) return existing || null;

  const merged = { ...existing, ...incoming };
  merged.ams = mergeArrayById(existing?.ams, incoming?.ams, mergeAmsModule);
  return merged;
}

function getBambuHeaders(token, region = 1) {
  const cfg = getRegionConfig(region);
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    Origin: cfg.website,
    Referer: `${cfg.website}/`,
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  };
}

async function ensureAccountUid(account) {
  if (!account?.token) return account;
  if (account.uid) return account;

  const cfg = getRegionConfig(account.region);
  const response = await axios.get(`${cfg.api}/v1/design-user-service/my/preference`, {
    headers: getBambuHeaders(account.token, account.region),
    timeout: 10000,
  });
  const uid = response.data?.uid;
  if (!uid) throw new Error('未获取到拓竹 UID');

  const next = { ...account, uid: String(uid) };
  saveAccount(next);
  return next;
}

function getDeviceIds(devices = []) {
  const ids = new Set(
    devices
      .map(device => device?.dev_id || device?.beehive_device_id || device?.serial)
      .filter(Boolean)
      .map(value => String(value))
  );

  if (ids.size === 0) {
    const rows = db.prepare('SELECT beehive_device_id FROM machines WHERE beehive_device_id IS NOT NULL').all();
    rows.forEach(row => {
      if (row.beehive_device_id) ids.add(String(row.beehive_device_id));
    });
  }

  return Array.from(ids);
}

function resetPushTimer() {
  if (state.pushTimer) clearInterval(state.pushTimer);
  state.pushTimer = null;
}

function disconnectClient() {
  resetPushTimer();
  if (state.client) {
    try {
      state.client.end(true);
    } catch {
      /**/
    }
  }
  state.client = null;
  state.connected = false;
  state.accountSignature = null;
}

function getState() {
  return {
    connected: state.connected,
    device_count: state.deviceIds.size,
    last_connected_at: state.lastConnectedAt,
    last_message_at: state.lastMessageAt,
    message_count: state.messageCount,
    last_error: state.lastError,
  };
}

function nextSequenceId() {
  state.sequenceId += 1;
  return String(state.sequenceId);
}

function deriveStatusFromMqtt(print = {}, fallback = 'idle') {
  const signal = String(firstNonEmpty(print.gcode_state, print.print_status, print.state) || '').trim().toUpperCase();
  const printError = toFiniteNumber(print.print_error);

  if (signal.includes('PAUSE')) return 'paused';
  if (['FAILED', 'FAIL', 'ERROR', 'CANCEL', 'EXCEPTION'].some(token => signal.includes(token))) return 'error';
  if (['RUNNING', 'PRINTING', 'PREPARE', 'HEAT', 'SLICING'].some(token => signal.includes(token))) return 'printing';
  if (['IDLE', 'FINISH', 'SUCCESS'].some(token => signal.includes(token))) return 'idle';
  if (printError && printError !== 0) return 'error';
  return fallback || 'idle';
}

function mergeMqttData(existing = {}, print = {}, now = new Date().toISOString()) {
  const firmware = Array.isArray(print.upgrade_state?.new_ver_list)
    ? firstNonEmpty(...print.upgrade_state.new_ver_list.map(item => item?.cur_ver))
    : null;
  const speedLevel = toFiniteNumber(firstNonEmpty(print.spd_lvl, existing.speed_level));

  return {
    ...existing,
    online: true,
    mqtt_connected: true,
    mqtt_updated_at: now,
    task_status: String(firstNonEmpty(print.gcode_state, existing.task_status) || ''),
    print_status: String(firstNonEmpty(print.gcode_state, existing.print_status) || ''),
    task_name: String(firstNonEmpty(print.subtask_name, print.project_name, existing.task_name) || ''),
    print_file: String(firstNonEmpty(print.gcode_file, existing.print_file) || ''),
    progress: toFiniteNumber(firstNonEmpty(print.mc_percent, existing.progress)),
    remaining_time: toFiniteNumber(firstNonEmpty(print.mc_remaining_time, existing.remaining_time)),
    nozzle_temp: toFiniteNumber(firstNonEmpty(print.nozzle_temper, existing.nozzle_temp)),
    nozzle_target_temp: toFiniteNumber(firstNonEmpty(print.nozzle_target_temper, existing.nozzle_target_temp)),
    bed_temp: toFiniteNumber(firstNonEmpty(print.bed_temper, existing.bed_temp)),
    bed_target_temp: toFiniteNumber(firstNonEmpty(print.bed_target_temper, existing.bed_target_temp)),
    chamber_temp: toFiniteNumber(firstNonEmpty(print.chamber_temper, existing.chamber_temp)),
    layer_current: toFiniteNumber(firstNonEmpty(print.layer_num, existing.layer_current)),
    layer_total: toFiniteNumber(firstNonEmpty(print.total_layer_num, existing.layer_total)),
    current_stage: String(firstNonEmpty(print.mc_print_stage, print.gcode_state, existing.current_stage) || ''),
    current_sub_stage: toFiniteNumber(firstNonEmpty(print.mc_print_sub_stage, existing.current_sub_stage)),
    nozzle_diameter: toFiniteNumber(firstNonEmpty(print.nozzle_diameter, existing.nozzle_diameter)),
    nozzle_type: String(firstNonEmpty(print.nozzle_type, existing.nozzle_type) || ''),
    wifi_signal: toFiniteNumber(firstNonEmpty(print.wifi_signal, existing.wifi_signal)),
    speed_level: speedLevel,
    speed_name: String(firstNonEmpty(SPEED_PROFILE_LABELS[speedLevel], existing.speed_name) || ''),
    speed_percent: toFiniteNumber(firstNonEmpty(print.spd_mag, existing.speed_percent)),
    fan_gear: toFiniteNumber(firstNonEmpty(print.fan_gear, existing.fan_gear)),
    cooling_fan_speed: toFiniteNumber(firstNonEmpty(print.cooling_fan_speed, existing.cooling_fan_speed)),
    aux_fan_speed: toFiniteNumber(firstNonEmpty(print.big_fan1_speed, existing.aux_fan_speed)),
    chamber_fan_speed: toFiniteNumber(firstNonEmpty(print.big_fan2_speed, existing.chamber_fan_speed)),
    heatbreak_fan_speed: toFiniteNumber(firstNonEmpty(print.heatbreak_fan_speed, existing.heatbreak_fan_speed)),
    lights_report: Array.isArray(print.lights_report) ? print.lights_report : (existing.lights_report || []),
    ipcam: mergeObject(existing.ipcam, print.ipcam),
    net: mergeObject(existing.net, print.net),
    ams: mergeAms(existing.ams, print.ams),
    ams_status: toFiniteNumber(firstNonEmpty(print.ams_status, existing.ams_status)),
    vt_tray: mergeObject(existing.vt_tray, print.vt_tray),
    queue_est: toFiniteNumber(firstNonEmpty(print.queue_est, existing.queue_est)),
    queue_number: toFiniteNumber(firstNonEmpty(print.queue_number, existing.queue_number)),
    queue_total: toFiniteNumber(firstNonEmpty(print.queue_total, existing.queue_total)),
    queue_status: toFiniteNumber(firstNonEmpty(print.queue_sts, existing.queue_status)),
    hms: Array.isArray(print.hms) ? print.hms : (existing.hms || []),
    print_error: toFiniteNumber(firstNonEmpty(print.print_error, existing.print_error)),
    print_type: String(firstNonEmpty(print.print_type, existing.print_type) || ''),
    project_id: String(firstNonEmpty(print.project_id, existing.project_id) || ''),
    profile_id: String(firstNonEmpty(print.profile_id, existing.profile_id) || ''),
    task_id: String(firstNonEmpty(print.task_id, existing.task_id) || ''),
    subtask_id: String(firstNonEmpty(print.subtask_id, existing.subtask_id) || ''),
    firmware_version: String(firstNonEmpty(firmware, existing.firmware_version) || ''),
    updated_at: now,
    last_report_at: now,
  };
}

function persistMqttMessage(deviceId, payload) {
  const row = db.prepare('SELECT id, status, beehive_data FROM machines WHERE beehive_device_id = ?').get(deviceId);
  if (!row) return;

  const now = new Date().toISOString();
  const existing = parseJsonSafe(row.beehive_data) || {};
  const print = payload?.print || {};
  const nextStatus = deriveStatusFromMqtt(print, row.status || existing.status || 'idle');
  const nextCloud = mergeMqttData(existing, print, now);
  nextCloud.status = nextStatus;
  const issueSeverity = bambuHms.summarizeIssueSeverity(nextCloud, nextStatus);

  db.prepare(`
    UPDATE machines
    SET status = ?, beehive_data = ?, beehive_synced_at = ?, updated_at = ?
    WHERE beehive_device_id = ?
  `).run(nextStatus, JSON.stringify(nextCloud), now, now, deviceId);

  machineActivity.recordSnapshot(row.id, {
    status: nextStatus,
    task_name: nextCloud.task_name,
    print_file: nextCloud.print_file,
    issue_severity_label: issueSeverity?.label,
    issue_severity_color: issueSeverity?.color,
    at: now,
    source: 'mqtt',
  });
  telemetryHistory.recordSample(row.id, nextCloud, {
    status: nextStatus,
    at: now,
    source: 'mqtt',
  });
}

function publishPushAll(deviceId) {
  if (!state.client || !state.connected) return;
  state.client.publish(
    `device/${deviceId}/request`,
    JSON.stringify({ pushing: { sequence_id: nextSequenceId(), command: 'pushall' } }),
    { qos: 0 }
  );
}

function publishRequest(deviceId, message, { pushAllAfterMs = 1200 } = {}) {
  if (!state.client || !state.connected) throw new Error('云 MQTT 未连接');
  if (!deviceId) throw new Error('缺少设备序列号');

  const payload = JSON.parse(JSON.stringify(message || {}));
  Object.values(payload).forEach(section => {
    if (section && typeof section === 'object' && !Array.isArray(section) && !section.sequence_id) {
      section.sequence_id = nextSequenceId();
    }
  });

  state.client.publish(`device/${deviceId}/request`, JSON.stringify(payload), { qos: 0 });
  if (pushAllAfterMs > 0) setTimeout(() => publishPushAll(deviceId), pushAllAfterMs);
}

function subscribeToDevices(deviceIds) {
  if (!state.client || !state.connected) return;
  deviceIds.forEach(deviceId => {
    state.client.subscribe(`device/${deviceId}/report`, { qos: 0 }, err => {
      if (err) state.lastError = `订阅 ${deviceId} 失败: ${err.message}`;
      else publishPushAll(deviceId);
    });
  });
}

function refreshPushTimer() {
  resetPushTimer();
  state.pushTimer = setInterval(() => {
    if (!state.connected) return;
    Array.from(state.deviceIds).forEach(deviceId => publishPushAll(deviceId));
  }, PUSHALL_INTERVAL_MS);
}

function refreshDevice(deviceId) {
  publishPushAll(deviceId);
  return getState();
}

function pauseDevice(deviceId) {
  publishRequest(deviceId, { print: { command: 'pause' } });
  return getState();
}

function resumeDevice(deviceId) {
  publishRequest(deviceId, { print: { command: 'resume' } });
  return getState();
}

function stopDevice(deviceId) {
  publishRequest(deviceId, { print: { command: 'stop' } });
  return getState();
}

function setChamberLight(deviceId, enabled) {
  publishRequest(deviceId, {
    system: {
      command: 'ledctrl',
      led_node: 'chamber_light',
      led_mode: enabled ? 'on' : 'off',
      led_on_time: enabled ? 500 : 0,
      led_off_time: enabled ? 500 : 0,
      loop_times: 0,
      interval_time: 0,
    },
  });
  return getState();
}

function setSpeedProfile(deviceId, level) {
  const speedLevel = Number(level);
  if (!SPEED_PROFILE_LABELS[speedLevel]) throw new Error('无效的速度档位');
  publishRequest(deviceId, { print: { command: 'print_speed', param: String(speedLevel) } });
  return getState();
}

async function start(account, devices = []) {
  if (!account?.token) {
    stop();
    return getState();
  }

  const enrichedAccount = await ensureAccountUid(account);
  const deviceIds = getDeviceIds(devices);
  if (deviceIds.length === 0) {
    stop();
    return getState();
  }

  state.deviceIds = new Set(deviceIds);
  state.account = enrichedAccount;

  const signature = `${enrichedAccount.region || 1}:${enrichedAccount.uid}:${enrichedAccount.token}`;
  if (state.client && state.accountSignature === signature) {
    if (state.connected) {
      subscribeToDevices(deviceIds);
      refreshPushTimer();
    }
    return getState();
  }

  disconnectClient();
  state.accountSignature = signature;
  state.lastError = null;

  const cfg = getRegionConfig(enrichedAccount.region);
  const username = String(enrichedAccount.uid).startsWith('u_')
    ? String(enrichedAccount.uid)
    : `u_${enrichedAccount.uid}`;
  const clientId = `tridmf-${String(enrichedAccount.uid).replace(/\W/g, '')}-${Date.now()}`;

  const client = mqtt.connect(cfg.broker, {
    username,
    password: enrichedAccount.token,
    protocolVersion: 4,
    connectTimeout: 10000,
    reconnectPeriod: 5000,
    clientId,
    clean: true,
    rejectUnauthorized: true,
  });

  client.on('connect', () => {
    state.connected = true;
    state.lastConnectedAt = new Date().toISOString();
    state.lastError = null;
    subscribeToDevices(Array.from(state.deviceIds));
    refreshPushTimer();
  });

  client.on('reconnect', () => {
    state.lastError = '云 MQTT 正在重连';
  });

  client.on('close', () => {
    state.connected = false;
  });

  client.on('error', err => {
    state.lastError = err.message;
  });

  client.on('message', (topic, payload) => {
    const match = /^device\/([^/]+)\/report$/.exec(topic);
    if (!match) return;

    state.messageCount += 1;
    state.lastMessageAt = new Date().toISOString();

    try {
      const data = JSON.parse(payload.toString('utf8'));
      persistMqttMessage(match[1], data);
    } catch (err) {
      state.lastError = `解析 MQTT 消息失败: ${err.message}`;
    }
  });

  state.client = client;
  return getState();
}

async function startFromStoredAccount(devices = []) {
  if (!isMqttEnabled()) {
    stop();
    return getState();
  }
  const account = getStoredAccount();
  if (!account?.token) {
    stop();
    return getState();
  }
  return start(account, devices);
}

function stop() {
  disconnectClient();
  state.account = null;
  state.deviceIds = new Set();
  return getState();
}

module.exports = {
  getState,
  isEnabled: isMqttEnabled,
  setEnabled: setMqttEnabled,
  start,
  startFromStoredAccount,
  stop,
  refreshDevice,
  pauseDevice,
  resumeDevice,
  stopDevice,
  setChamberLight,
  setSpeedProfile,
};
