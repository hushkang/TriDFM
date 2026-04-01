const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { randomUUID } = require('crypto');
const db = require('../db/database');
const { authMiddleware } = require('../middleware/auth');
const axios = require('axios');
const bambuMqtt = require('../services/bambuMqtt');
const bambuHms = require('../services/bambuHms');
const machineActivity = require('../services/machineActivity');
const telemetryHistory = require('../services/telemetryHistory');
const feishuNotifier = require('../services/feishuNotifier');

router.use(authMiddleware);

router.get('/alerts/feishu', (req, res) => {
  res.json({
    success: true,
    data: feishuNotifier.getConfigSummary(),
  });
});

router.put('/alerts/feishu', (req, res) => {
  const data = feishuNotifier.saveConfig(req.body || {});
  res.json({
    success: true,
    message: '飞书通知配置已保存',
    data,
  });
});

router.post('/alerts/feishu/test', async (req, res, next) => {
  try {
    await feishuNotifier.sendTestMessage(req.body?.message);
    res.json({
      success: true,
      message: '测试消息已发送到飞书群',
    });
  } catch (error) {
    next(error);
  }
});

function parseMachineCloudData(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function hasValue(value) {
  return value !== undefined && value !== null && !(typeof value === 'string' && value.trim() === '');
}

function hasCloudRealtimeDetails(cloud = {}) {
  if (!cloud) return false;
  return [
    cloud.task_name,
    cloud.progress,
    cloud.nozzle_temp,
    cloud.bed_temp,
    cloud.remaining_time,
    cloud.layer_current,
    cloud.last_report_at,
  ].some(hasValue);
}

function getAlertCountFromCloud(cloud = {}) {
  if (!cloud) return 0;
  const hmsCount = Array.isArray(cloud.hms_display) ? cloud.hms_display.length : (Array.isArray(cloud.hms) ? cloud.hms.length : 0);
  const printErrorCount = cloud.print_error && Number(cloud.print_error) !== 0 ? 1 : 0;
  return hmsCount + printErrorCount;
}

function deriveMachineDisplayStatus(machine = {}) {
  const rawStatus = machine.status || 'offline';
  const cloud = machine.cloud_data || {};
  const localTaskStatus = machine.current_task?.status || '';
  const signal = String(cloud.task_status || cloud.print_status || cloud.current_stage || '').toUpperCase();
  const online = cloud.online ?? rawStatus !== 'offline';
  const hasRealtime = hasCloudRealtimeDetails(cloud);
  const isRunningSignal = ['RUNNING', 'PRINTING', 'PREPARE', 'HEAT', 'SLICING'].some(token => signal.includes(token));
  const isPauseSignal = signal.includes('PAUSE');
  const isErrorSignal = ['ERROR', 'FAIL', 'FAILED', 'CANCEL', 'EXCEPTION'].some(token => signal.includes(token));

  if (!online || rawStatus === 'offline') return 'offline';
  if (localTaskStatus === 'printing' || isRunningSignal || rawStatus === 'printing') return 'printing';
  if (isPauseSignal || rawStatus === 'paused') return 'paused';
  if (isErrorSignal || rawStatus === 'error') return 'error';
  if (localTaskStatus === 'assigned') return 'scheduled';
  if (['SUCCESS', 'ACTIVE'].some(token => signal.includes(token)) && !hasRealtime) return 'online';
  return rawStatus === 'idle' ? 'idle' : rawStatus || 'online';
}

function toMs(value) {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

function shouldTrustCloudSnapshot(cloud = {}) {
  const lastReportMs = toMs(cloud?.last_report_at || cloud?.mqtt_updated_at || cloud?.updated_at);
  if (!lastReportMs) return false;
  return (Date.now() - lastReportMs) <= (6 * 60 * 60 * 1000);
}

function reconcileMachineStatuses(list = []) {
  if (!Array.isArray(list) || list.length === 0) return list;

  list.forEach(machine => {
    const parsedCloud = parseMachineCloudData(machine.beehive_data);
    if (!parsedCloud || !shouldTrustCloudSnapshot(parsedCloud)) return;

    const normalizedStatus = deriveMachineDisplayStatus({
      ...machine,
      cloud_data: parsedCloud,
    });

    if (!normalizedStatus || normalizedStatus === machine.status) return;

    const now = new Date().toISOString();
    const nextCloud = {
      ...parsedCloud,
      status: normalizedStatus,
      updated_at: now,
    };
    const issueSeverity = bambuHms.summarizeIssueSeverity(nextCloud, normalizedStatus);

    db.prepare(`
      UPDATE machines
      SET status = ?, beehive_data = ?, updated_at = ?
      WHERE id = ?
    `).run(normalizedStatus, JSON.stringify(nextCloud), now, machine.id);

    machine.status = normalizedStatus;
    machine.updated_at = now;
    machine.beehive_data = JSON.stringify(nextCloud);

    machineActivity.recordSnapshot(machine.id, {
      status: normalizedStatus,
      task_name: nextCloud.task_name,
      print_file: nextCloud.print_file,
      issue_severity_label: issueSeverity?.label,
      issue_severity_color: issueSeverity?.color,
      at: now,
      source: 'reconcile',
    });
  });

  return list;
}

function getAttentionPriority(machine = {}) {
  const status = deriveMachineDisplayStatus(machine);
  const alertCount = getAlertCountFromCloud(machine.cloud_data);
  const hasExplicitAlert = alertCount > 0 ? 0 : 1;
  const statusRank = {
    error: 0,
    paused: 1,
    printing: 2,
    offline: 3,
    scheduled: 4,
    online: 5,
    idle: 6,
    maintenance: 7,
  }[status] ?? 9;
  const lastReportMs = toMs(machine.cloud_data?.last_report_at || machine.updated_at);
  const reportAgeMinutes = lastReportMs > 0 ? Math.min(Math.max((Date.now() - lastReportMs) / 60000, 0), 999999) : 999999;

  return (statusRank * 100000000)
    + (hasExplicitAlert * 1000000)
    - (alertCount * 1000)
    + reportAgeMinutes;
}

function summarizeMachineCloudData(cloud = {}) {
  if (!cloud) return null;
  return {
    status: cloud.status,
    online: cloud.online,
    mqtt_connected: cloud.mqtt_connected,
    mqtt_updated_at: cloud.mqtt_updated_at,
    task_status: cloud.task_status,
    print_status: cloud.print_status,
    current_stage: cloud.current_stage,
    task_name: cloud.task_name,
    print_file: cloud.print_file,
    progress: cloud.progress,
    remaining_time: cloud.remaining_time,
    nozzle_temp: cloud.nozzle_temp,
    bed_temp: cloud.bed_temp,
    chamber_temp: cloud.chamber_temp,
    layer_current: cloud.layer_current,
    layer_total: cloud.layer_total,
    start_time: cloud.start_time,
    last_report_at: cloud.last_report_at,
    dev_model_name: cloud.dev_model_name,
    dev_product_name: cloud.dev_product_name,
    nozzle_diameter: cloud.nozzle_diameter,
    nozzle_type: cloud.nozzle_type,
    firmware_version: cloud.firmware_version,
    wifi_signal: cloud.wifi_signal,
    speed_level: cloud.speed_level,
    speed_name: cloud.speed_name,
    speed_percent: cloud.speed_percent,
    lights_report: cloud.lights_report || [],
    ipcam: cloud.ipcam || null,
    print_error: cloud.print_error,
    alert_count: getAlertCountFromCloud(cloud),
    alert_preview: Array.isArray(cloud.alert_preview) ? cloud.alert_preview : [],
  };
}

async function buildAlertPreview(machine, parsedCloud) {
  if (!machine || !parsedCloud) return [];
  const deviceType = parsedCloud.dev_product_name || machine.model || '';
  const hmsDisplay = await bambuHms.describeHmsList(parsedCloud.hms || [], deviceType);
  const printErrorDisplay = await bambuHms.describePrintError(parsedCloud.print_error, deviceType);

  const preview = hmsDisplay.map(item => ({
    code: item.hms_code,
    message: item.message,
    module_label: item.module_label,
    severity_label: item.severity_label,
  }));

  if (printErrorDisplay) {
    preview.push({
      code: printErrorDisplay.error_code,
      message: printErrorDisplay.message,
      module_label: '打印任务',
      severity_label: '打印错误',
    });
  }

  return preview.slice(0, 3);
}

function loadMachineTaskContext(machineIds = []) {
  if (!Array.isArray(machineIds) || machineIds.length === 0) {
    return {
      activeTaskCounts: new Map(),
      currentTaskMap: new Map(),
    };
  }

  const placeholders = machineIds.map(() => '?').join(', ');
  const activeTaskRows = db.prepare(`
    SELECT machine_id, COUNT(*) AS cnt
    FROM production_tasks
    WHERE machine_id IN (${placeholders})
      AND status IN ('printing', 'assigned')
    GROUP BY machine_id
  `).all(...machineIds);

  const currentTaskRows = db.prepare(`
    SELECT pt.machine_id, pt.id, pt.status, pt.product_name, pt.quantity, pt.started_at, pt.due_date,
           pt.estimated_minutes, pt.actual_minutes, pt.notes,
           o.order_no, mf.name AS model_name
    FROM production_tasks pt
    LEFT JOIN orders o ON pt.order_id = o.id
    LEFT JOIN model_files mf ON pt.model_file_id = mf.id
    WHERE pt.machine_id IN (${placeholders})
      AND pt.status IN ('printing', 'assigned')
    ORDER BY CASE pt.status WHEN 'printing' THEN 0 ELSE 1 END,
             COALESCE(pt.started_at, pt.created_at) DESC
  `).all(...machineIds);

  const currentTaskMap = new Map();
  currentTaskRows.forEach(task => {
    if (!currentTaskMap.has(task.machine_id)) {
      currentTaskMap.set(task.machine_id, task);
    }
  });

  return {
    activeTaskCounts: new Map(activeTaskRows.map(row => [row.machine_id, row.cnt])),
    currentTaskMap,
  };
}

async function serializeMachine(machine, {
  includeFullCloud = false,
  activeTaskCounts = new Map(),
  currentTaskMap = new Map(),
} = {}) {
  const parsedCloud = parseMachineCloudData(machine.beehive_data);
  const activeTasks = activeTaskCounts.get(machine.id) || 0;
  const currentTask = currentTaskMap.get(machine.id) || null;

  if (!includeFullCloud) {
    return {
      ...machine,
      active_tasks: activeTasks,
      current_task: currentTask,
      cloud_data: summarizeMachineCloudData(parsedCloud || {}),
    };
  }

  let cloudData = parsedCloud;
  if (cloudData) {
    const deviceType = cloudData.dev_product_name || machine.model || '';
    cloudData.hms_display = await bambuHms.describeHmsList(cloudData.hms || [], deviceType);
    cloudData.print_error_display = await bambuHms.describePrintError(cloudData.print_error, deviceType);
  }

  return {
    ...machine,
    active_tasks: activeTasks,
    current_task: currentTask,
    cloud_data: cloudData,
  };
}

function deleteMachineHistory(machineId) {
  if (!machineId) return;
  db.prepare('DELETE FROM machine_activity_sessions WHERE machine_id = ?').run(machineId);
  db.prepare('DELETE FROM machine_issue_events WHERE machine_id = ?').run(machineId);
  telemetryHistory.deleteSamplesByMachine(machineId);
}

// ===== 设备 CRUD =====

router.get('/', async (req, res) => {
  const { status, type, detail } = req.query;
  const includeFullCloud = String(detail || '') === '1';
  let where = ['1=1'];
  const params = [];
  if (status) { where.push('status = ?'); params.push(status); }
  if (type)   { where.push('type = ?');   params.push(type); }
  const list = db.prepare(`SELECT * FROM machines WHERE ${where.join(' AND ')} ORDER BY code`).all(...params);
  reconcileMachineStatuses(list);
  const taskContext = loadMachineTaskContext(list.map(machine => machine.id));
  const result = await Promise.all(list.map(machine => serializeMachine(machine, {
    includeFullCloud,
    ...taskContext,
  })));

  res.json({ code: 200, data: result });
});

router.get('/monitor/board', async (req, res) => {
  const attentionLimit = Math.max(1, Math.min(Number(req.query.attention_limit) || 10, 20));
  const list = db.prepare('SELECT * FROM machines ORDER BY code').all();
  reconcileMachineStatuses(list);
  const taskContext = loadMachineTaskContext(list.map(machine => machine.id));
  const summaryMachines = await Promise.all(list.map(machine => serializeMachine(machine, taskContext)));
  const machineMap = new Map(list.map(machine => [machine.id, machine]));

  await Promise.all(summaryMachines.map(async machine => {
    if (getAlertCountFromCloud(machine.cloud_data) <= 0) return;
    const row = machineMap.get(machine.id);
    const parsedCloud = parseMachineCloudData(row?.beehive_data);
    if (!parsedCloud) return;
    machine.cloud_data = {
      ...(machine.cloud_data || {}),
      alert_preview: await buildAlertPreview(row, parsedCloud),
    };
  }));

  const attentionIds = summaryMachines
    .filter(machine => {
      const status = deriveMachineDisplayStatus(machine);
      if (status === 'offline') return false;
      return ['error', 'paused'].includes(status) || getAlertCountFromCloud(machine.cloud_data) > 0;
    })
    .sort((left, right) => getAttentionPriority(left) - getAttentionPriority(right))
    .slice(0, attentionLimit)
    .map(machine => machine.id);

  const detailedAttention = (await Promise.all(attentionIds.map(machineId => {
    const machine = machineMap.get(machineId);
    if (!machine) return null;
    return serializeMachine(machine, {
      includeFullCloud: true,
      ...taskContext,
    });
  }))).filter(Boolean).map(machine => ({
    ...machine,
    monitor_status: deriveMachineDisplayStatus(machine),
    alert_count: getAlertCountFromCloud(machine.cloud_data),
  }));

  res.json({
    code: 200,
    data: {
      refreshed_at: new Date().toISOString(),
      machines: summaryMachines,
      attention_machines: detailedAttention,
      account: buildBambuAccountSummary(),
    },
  });
});

router.get('/analytics', (req, res) => {
  const days = Number(req.query.days) || 7;
  const list = db.prepare('SELECT * FROM machines ORDER BY code').all();
  reconcileMachineStatuses(list);
  res.json({
    code: 200,
    data: machineActivity.getAnalytics({
      days,
      machine_id: req.query.machine_id,
      date_from: req.query.date_from,
      date_to: req.query.date_to,
    }),
  });
});

router.get('/:id/telemetry', (req, res) => {
  const machine = db.prepare('SELECT id, code, name FROM machines WHERE id = ?').get(req.params.id);
  if (!machine) return res.status(404).json({ code: 404, message: '设备不存在' });

  res.json({
    code: 200,
    data: {
      machine,
      samples: telemetryHistory.getRecentSamples(machine.id, {
        hours: req.query.hours,
        limit: req.query.limit,
      }),
    },
  });
});

router.get('/:id/detail', async (req, res) => {
  if (req.params.id === 'bambu') return res.status(404).json({ code: 404, message: '设备不存在' });
  const machine = db.prepare('SELECT * FROM machines WHERE id = ?').get(req.params.id);
  if (!machine) return res.status(404).json({ code: 404, message: '设备不存在' });
  const detail = await serializeMachine(machine, {
    includeFullCloud: true,
    ...loadMachineTaskContext([machine.id]),
  });
  res.json({ code: 200, data: detail });
});

router.post('/', (req, res) => {
  const id = uuidv4();
  const { code, name, type, brand, model, build_volume, supported_materials, location, notes, ip_address } = req.body;
  if (!code || !name) return res.status(400).json({ code: 400, message: '设备编号和名称必填' });
  db.prepare(`INSERT INTO machines (id, code, name, type, brand, model, build_volume, supported_materials, location, notes, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, code, name, type || null, brand || null, model || null, build_volume || null,
      supported_materials || null, location || null, notes || null, ip_address || null);
  res.json({ code: 200, message: '创建成功', data: { id } });
});

router.put('/:id', (req, res) => {
  if (req.params.id === 'bambu') return; // 避免路由冲突，下面单独处理
  const allowed = ['name', 'type', 'brand', 'model', 'build_volume', 'supported_materials',
    'status', 'location', 'notes', 'ip_address', 'beehive_device_id'];
  const updates = allowed.filter(k => req.body[k] !== undefined).map(k => `${k} = ?`).join(', ');
  const values  = allowed.filter(k => req.body[k] !== undefined).map(k => req.body[k]);
  if (!updates) return res.status(400).json({ code: 400, message: '无有效更新字段' });
  db.prepare(`UPDATE machines SET ${updates}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...values, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

router.delete('/:id', (req, res) => {
  const used = db.prepare(
    "SELECT COUNT(*) as cnt FROM production_tasks WHERE machine_id = ? AND status IN ('pending','assigned','printing')"
  ).get(req.params.id).cnt;
  if (used > 0) return res.status(400).json({ code: 400, message: '设备有进行中的任务，无法删除' });
  deleteMachineHistory(req.params.id);
  db.prepare('DELETE FROM machines WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

router.post('/:id/control', async (req, res) => {
  const machine = db.prepare('SELECT * FROM machines WHERE id = ?').get(req.params.id);
  if (!machine) return res.status(404).json({ code: 404, message: '设备不存在' });
  if (!machine.beehive_device_id) return res.status(400).json({ code: 400, message: '当前设备未接入拓竹云 MQTT' });

  const { action, enabled, level } = req.body || {};
  const serial = String(machine.beehive_device_id);

  try {
    await bambuMqtt.startFromStoredAccount([machine]);

    switch (action) {
      case 'refresh':
        bambuMqtt.refreshDevice(serial);
        return res.json({ code: 200, message: '已请求刷新设备实时状态' });
      case 'pause':
        bambuMqtt.pauseDevice(serial);
        return res.json({ code: 200, message: '已发送暂停指令' });
      case 'resume':
        bambuMqtt.resumeDevice(serial);
        return res.json({ code: 200, message: '已发送继续指令' });
      case 'stop':
        bambuMqtt.stopDevice(serial);
        return res.json({ code: 200, message: '已发送停止指令' });
      case 'set_light':
        bambuMqtt.setChamberLight(serial, !!enabled);
        return res.json({ code: 200, message: enabled ? '已打开舱灯' : '已关闭舱灯' });
      case 'set_speed':
        bambuMqtt.setSpeedProfile(serial, level);
        return res.json({ code: 200, message: '已发送速度档位切换指令' });
      default:
        return res.status(400).json({ code: 400, message: '不支持的设备控制动作' });
    }
  } catch (error) {
    return res.status(400).json({ code: 400, message: error.message || '发送设备控制指令失败' });
  }
});

// ===== 拓竹云集成 =====

const BAMBU_REGIONS = {
  0: {
    website: 'https://bambulab.com',
    api: 'https://api.bambulab.com',
    devicesUrl: 'https://api.bambulab.com/v1/iot-service/api/user/bind',
    printUrl: 'https://api.bambulab.com/v1/iot-service/api/user/print',
  },
  1: {
    website: 'https://bambulab.cn',
    api: 'https://api.bambulab.cn',
    devicesUrl: 'https://api.bambulab.cn/v1/iot-service/api/user/bind',
    printUrl: 'https://api.bambulab.cn/v1/iot-service/api/user/print',
  },
};

function getBambuRegionConfig(region = 1) {
  return BAMBU_REGIONS[Number(region)] || BAMBU_REGIONS[1];
}

function isEmailAccount(account = '') {
  return String(account).includes('@');
}

function getBambuHeaders(region = 1) {
  const cfg = getBambuRegionConfig(region);
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    Origin: cfg.website,
    Referer: `${cfg.website}/`,
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  };
}

function extractBambuMessage(error) {
  return error?.response?.data?.message
    || error?.response?.data?.error
    || error?.message
    || '未知错误';
}

function getBambuAuthorizedHeaders(token, region = 1) {
  return {
    Authorization: `Bearer ${token}`,
    ...getBambuHeaders(region),
  };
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
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeBambuTime(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) return normalizeBambuTime(Number(trimmed));
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? trimmed : d.toISOString();
  }
  return null;
}

function isRecentMqttSnapshot(cloud = {}) {
  if (!cloud?.mqtt_updated_at) return false;
  const ts = new Date(cloud.mqtt_updated_at).getTime();
  return Number.isFinite(ts) && (Date.now() - ts) < 120000;
}

function getBambuDeviceKeys(device = {}) {
  return [
    device.dev_id,
    device.device_id,
    device.id,
    device.serial,
    device.sn,
    device.devId,
  ].filter(Boolean).map(value => String(value));
}

function mergeBambuDeviceSnapshot(bindDevices = [], printDevices = []) {
  const printMap = new Map();
  for (const device of printDevices) {
    for (const key of getBambuDeviceKeys(device)) {
      if (!printMap.has(key)) printMap.set(key, device);
    }
  }

  return bindDevices.map(device => {
    let detail = null;
    for (const key of getBambuDeviceKeys(device)) {
      if (printMap.has(key)) {
        detail = printMap.get(key);
        break;
      }
    }
    return detail ? { ...device, ...detail } : device;
  });
}

async function fetchBambuDevices(token, region = 1) {
  const cfg = getBambuRegionConfig(region);
  const headers = getBambuAuthorizedHeaders(token, region);
  const bindRes = await axios.get(cfg.devicesUrl, { headers, timeout: 10000 });

  let printDevices = [];
  try {
    const printRes = await axios.get(cfg.printUrl, { headers, timeout: 10000 });
    printDevices = printRes.data?.devices || [];
  } catch (e) {
    if (e.response?.status === 401) throw e;
  }

  return mergeBambuDeviceSnapshot(bindRes.data?.devices || [], printDevices);
}

function includesAny(text, tokens) {
  return tokens.some(token => text.includes(token));
}

function deriveBambuMachineStatus(device) {
  const online = [device.online, device.dev_online].some(value => value === true || value === 1);
  if (!online) return 'offline';

  const taskStatus = String(firstNonEmpty(device.task_status, device.taskStatus, device.print_task_status) || '').trim().toUpperCase();
  const printStatus = String(firstNonEmpty(device.print_status, device.printStatus) || '').trim().toUpperCase();
  const signal = `${taskStatus} ${printStatus}`;

  if (includesAny(signal, ['PAUSE'])) return 'paused';
  if (includesAny(signal, ['ERROR', 'FAIL', 'FAILED', 'CANCEL', 'EXCEPTION'])) return 'error';
  if (includesAny(signal, ['RUNNING', 'PRINTING', 'SLICING', 'PREPARE', 'HEATING', 'CALIBRAT', 'BED_LEVEL'])) return 'printing';
  return 'idle';
}

function buildBambuCloudData(device, status, now, existingCloud = {}) {
  const preferRealtime = isRecentMqttSnapshot(existingCloud);
  const pick = (restValue, existingValue) => (
    preferRealtime
      ? firstNonEmpty(existingValue, restValue)
      : firstNonEmpty(restValue, existingValue)
  );

  return {
    ...existingCloud,
    status,
    online: [device.online, device.dev_online].some(value => value === true || value === 1),
    print_status: String(pick(firstNonEmpty(device.print_status, device.printStatus), existingCloud.print_status) || ''),
    print_job: toFiniteNumber(pick(firstNonEmpty(device.print_job, device.printJob), existingCloud.print_job)),
    task_status: String(pick(firstNonEmpty(device.task_status, device.taskStatus, device.print_task_status), existingCloud.task_status) || ''),
    task_name: String(pick(firstNonEmpty(device.task_name, device.taskName, device.project_name, device.projectName, device.subtask_name, device.file_name), existingCloud.task_name) || ''),
    progress: toFiniteNumber(pick(firstNonEmpty(device.progress, device.mc_percent, device.percent), existingCloud.progress)),
    nozzle_temp: toFiniteNumber(pick(firstNonEmpty(device.nozzle_temp, device.nozzleTemp), existingCloud.nozzle_temp)),
    bed_temp: toFiniteNumber(pick(firstNonEmpty(device.bed_temp, device.bedTemp), existingCloud.bed_temp)),
    remaining_time: toFiniteNumber(pick(firstNonEmpty(device.remaining_time, device.remainingTime), existingCloud.remaining_time)),
    layer_current: toFiniteNumber(pick(firstNonEmpty(device.layer_current, device.layerCurrent), existingCloud.layer_current)),
    layer_total: toFiniteNumber(pick(firstNonEmpty(device.layer_total, device.layerTotal), existingCloud.layer_total)),
    start_time: normalizeBambuTime(pick(firstNonEmpty(device.start_time, device.startTime, device.task_start_time, device.taskStartTime), existingCloud.start_time)),
    last_report_at: normalizeBambuTime(pick(firstNonEmpty(device.last_report_time, device.lastReportTime, device.report_time, device.reportTime, device.updated_at, device.updatedAt), existingCloud.last_report_at)),
    dev_model_name: String(firstNonEmpty(device.dev_model_name, device.devModelName, existingCloud.dev_model_name) || ''),
    dev_product_name: String(firstNonEmpty(device.dev_product_name, device.devProductName, existingCloud.dev_product_name) || ''),
    nozzle_diameter: toFiniteNumber(firstNonEmpty(device.nozzle_diameter, device.nozzleDiameter, existingCloud.nozzle_diameter)),
    ip_address: String(firstNonEmpty(device.dev_ip, device.ip, device.lan_ip, device.lanIp, existingCloud.ip_address) || ''),
    firmware_version: String(firstNonEmpty(device.firmware_version, device.version, device.dev_version, existingCloud.firmware_version) || ''),
    wifi_signal: toFiniteNumber(firstNonEmpty(device.wifi_signal, device.wifiSignal, existingCloud.wifi_signal)),
    current_stage: String(firstNonEmpty(device.current_stage, device.stage_name, device.stageName, existingCloud.current_stage) || ''),
    updated_at: now,
  };
}

function clearBambuLinkedMachines(now = new Date().toISOString()) {
  const linkedMachines = db.prepare(`
    SELECT
      m.id,
      m.code,
      m.name,
      COALESCE(task_refs.cnt, 0) AS task_refs,
      COALESCE(plan_refs.cnt, 0) AS plan_refs
    FROM machines m
    LEFT JOIN (
      SELECT machine_id, COUNT(*) AS cnt
      FROM production_tasks
      WHERE machine_id IS NOT NULL
      GROUP BY machine_id
    ) task_refs ON task_refs.machine_id = m.id
    LEFT JOIN (
      SELECT machine_id, COUNT(*) AS cnt
      FROM production_plans
      WHERE machine_id IS NOT NULL
      GROUP BY machine_id
    ) plan_refs ON plan_refs.machine_id = m.id
    WHERE m.beehive_device_id IS NOT NULL
    ORDER BY m.code
  `).all();

  const deleteMachine = db.prepare('DELETE FROM machines WHERE id = ?');
  const detachMachine = db.prepare(`
    UPDATE machines
    SET
      beehive_device_id = NULL,
      beehive_data = NULL,
      beehive_synced_at = NULL,
      status = 'offline',
      updated_at = ?
    WHERE id = ?
  `);

  const result = {
    total: linkedMachines.length,
    deleted: 0,
    detached: 0,
    detached_devices: [],
  };

  db.transaction(() => {
    linkedMachines.forEach(machine => {
      const refCount = Number(machine.task_refs || 0) + Number(machine.plan_refs || 0);
      if (refCount === 0) {
        deleteMachineHistory(machine.id);
        deleteMachine.run(machine.id);
        result.deleted += 1;
        return;
      }

      detachMachine.run(now, machine.id);
      result.detached += 1;
      result.detached_devices.push({
        id: machine.id,
        code: machine.code,
        name: machine.name,
        refs: refCount,
      });
    });
  })();

  return result;
}

function inferBambuMachineType(modelName = '', productName = '') {
  const model = String(modelName || '').trim().toUpperCase();
  const product = String(productName || '').trim().toUpperCase();

  const MODEL_TYPE = {
    'BL-P001': 'FDM',
    'BL-P002': 'FDM',
    'BL-P003': 'FDM',
    C12: 'FDM',
    C11: 'FDM',
    N2S: 'FDM',
    N1: 'FDM',
  };

  if (MODEL_TYPE[model]) return MODEL_TYPE[model];
  if (['X1', 'X1C', 'P1S', 'P1P', 'A1', 'A1 MINI', 'H2D'].some(keyword => product.includes(keyword))) {
    return 'FDM';
  }

  return 'FDM';
}

function buildUniqueMachineCode(serial = '', type = 'FDM') {
  const prefix = String(type || 'FDM').trim().toUpperCase() || 'FDM';
  const normalizedSerial = String(serial || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const candidates = [];

  if (normalizedSerial.length >= 4) candidates.push(`${prefix}-${normalizedSerial.slice(-4)}`);
  if (normalizedSerial.length >= 6) candidates.push(`${prefix}-${normalizedSerial.slice(-6)}`);
  if (normalizedSerial.length >= 8) candidates.push(`${prefix}-${normalizedSerial.slice(-8)}`);
  if (normalizedSerial) candidates.push(`${prefix}-${normalizedSerial}`);
  candidates.push(`${prefix}-${Date.now().toString().slice(-8)}`);

  const seen = new Set();
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    const existing = db.prepare('SELECT beehive_device_id FROM machines WHERE code = ?').get(candidate);
    if (!existing || String(existing.beehive_device_id || '') === normalizedSerial) return candidate;
  }

  let index = 2;
  while (index < 1000) {
    const candidate = `${prefix}-${normalizedSerial || 'DEVICE'}-${index}`;
    const existing = db.prepare('SELECT beehive_device_id FROM machines WHERE code = ?').get(candidate);
    if (!existing || String(existing.beehive_device_id || '') === normalizedSerial) return candidate;
    index += 1;
  }

  return `${prefix}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

function getBambuAccount() {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'bambu_account'").get();
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return null; }
}

function buildBambuAccountSummary() {
  const acc = getBambuAccount();
  const mqttEnabled = bambuMqtt.isEnabled();
  if (!acc || !mqttEnabled) return null;
  return {
    label: acc.label,
    synced_at: acc.synced_at,
    realtime: bambuMqtt.getState(),
  };
}

// GET /api/devices/bambu/account
router.get('/bambu/account', (req, res) => {
  res.json({ code: 200, data: buildBambuAccountSummary() });
});

// POST /api/devices/bambu/send-code  — 发送短信验证码
router.post('/bambu/send-code', async (req, res) => {
  const { account, region = 1 } = req.body;
  const loginAccount = String(account || '').trim();
  if (!loginAccount) return res.status(400).json({ code: 400, message: '请填写手机号或邮箱' });

  const cfg = getBambuRegionConfig(region);
  const emailLogin = isEmailAccount(loginAccount);
  const url = emailLogin
    ? `${cfg.api}/v1/user-service/user/sendemail/code`
    : `${cfg.api}/v1/user-service/user/sendsmscode`;
  const payload = emailLogin
    ? { email: loginAccount, type: 'codeLogin' }
    : { phone: loginAccount, type: 'codeLogin' };

  try {
    await axios.post(url, payload, {
      headers: getBambuHeaders(region),
      timeout: 10000,
    });
    res.json({ code: 200, message: emailLogin ? '验证码已发送，请查收邮件' : '验证码已发送，请查收短信' });
  } catch (e) {
    if (!emailLogin && e.response?.status === 418 && e.response?.data?.captchaId) {
      return res.status(400).json({
        code: 400,
        message: '拓竹当前会先校验人机验证，手机号验证码暂时无法直接由服务器代发。请改用“浏览器登录”或“直接粘贴 Token”。',
        data: { need_captcha: true, captcha_id: e.response.data.captchaId },
      });
    }
    const msg = extractBambuMessage(e);
    res.status(400).json({ code: 400, message: `发送失败: ${msg}` });
  }
});

// POST /api/devices/bambu/verify-code  — 验证码登录
router.post('/bambu/verify-code', async (req, res) => {
  const { account, code, region = 1 } = req.body;
  const loginAccount = String(account || '').trim();
  const loginCode = String(code || '').trim();
  if (!loginAccount || !loginCode) return res.status(400).json({ code: 400, message: '手机号/邮箱和验证码不能为空' });

  const cfg = getBambuRegionConfig(region);
  let token;
  try {
    const r = await axios.post(`${cfg.api}/v1/user-service/user/login`,
      { account: loginAccount, code: loginCode },
      { headers: getBambuHeaders(region), timeout: 10000 }
    );
    token = r.data?.accessToken || r.data?.token;
    if (!token) throw new Error(r.data?.message || '未返回 token，验证码可能有误');
  } catch (e) {
    const msg = extractBambuMessage(e);
    return res.status(400).json({ code: 400, message: `验证失败: ${msg}` });
  }

  let devices = [];
  try {
    devices = await fetchBambuDevices(token, region);
  } catch { /* 设备列表失败不影响 token 保存 */ }

  const now = new Date().toISOString();
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('bambu_account', ?, ?)")
    .run(JSON.stringify({ token, label: loginAccount, region: Number(region), synced_at: now }), now);
  bambuMqtt.setEnabled(true);

  const result = syncDevicesToDB(devices, now);
  await bambuMqtt.startFromStoredAccount(devices);
  res.json({
    code: 200,
    message: `登录成功，发现 ${devices.length} 台设备`,
    data: { devices: result.list, created: result.created, updated: result.updated },
  });
});

// POST /api/devices/bambu/connect  — 粘贴 token 直接接入
router.post('/bambu/connect', async (req, res) => {
  const { token, label, region = 0 } = req.body;
  if (!token) return res.status(400).json({ code: 400, message: 'token 不能为空' });

  // 验证 token 可用并拉取设备
  let devices = [];
  try {
    devices = await fetchBambuDevices(token, region);
  } catch (e) {
    if (e.response?.status === 401) return res.status(400).json({ code: 400, message: 'Token 无效或已过期，请重新获取' });
    if (e.response?.status === 403) return res.status(400).json({ code: 400, message: 'Token 被拒绝，请确认 Token 正确且来自拓竹账号' });
    return res.status(400).json({ code: 400, message: `连接失败: ${extractBambuMessage(e)}` });
  }

  const now = new Date().toISOString();
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('bambu_account', ?, ?)")
    .run(JSON.stringify({ token, label: label || '拓竹账号', region: Number(region), synced_at: now }), now);
  bambuMqtt.setEnabled(true);

  const result = syncDevicesToDB(devices, now);
  await bambuMqtt.startFromStoredAccount(devices);
  res.json({
    code: 200,
    message: `连接成功，发现 ${devices.length} 台设备`,
    data: { devices: result.list, created: result.created, updated: result.updated },
  });
});

// POST /api/devices/bambu/sync
router.post('/bambu/sync', async (req, res) => {
  const acc = getBambuAccount();
  if (!acc?.token) return res.status(400).json({ code: 400, message: '请先连接拓竹账号' });

  let devices = [];
  try {
    devices = await fetchBambuDevices(acc.token, acc.region);
  } catch (e) {
    // token 过期时返回 401，提示重新登录
    if (e.response?.status === 401) {
      bambuMqtt.setEnabled(false);
      db.prepare("DELETE FROM app_settings WHERE key = 'bambu_account'").run();
      bambuMqtt.stop();
      return res.status(401).json({ code: 401, message: '登录已过期，请重新登录拓竹账号' });
    }
    return res.status(400).json({ code: 400, message: '同步失败，请检查网络' });
  }

  const now = new Date().toISOString();
  // 更新 token 的 synced_at
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('bambu_account', ?, ?)")
    .run(JSON.stringify({ ...acc, synced_at: now }), now);
  bambuMqtt.setEnabled(true);

  const result = syncDevicesToDB(devices, now);
  await bambuMqtt.startFromStoredAccount(devices);

  res.json({
    code: 200,
    message: `同步完成，共 ${devices.length} 台设备`,
    data: { devices: result.list, created: result.created, updated: result.updated },
  });
});

// DELETE /api/devices/bambu/account  — 断开拓竹账号
router.delete('/bambu/account', (req, res) => {
  const now = new Date().toISOString();
  bambuMqtt.setEnabled(false);
  db.prepare("DELETE FROM app_settings WHERE key = 'bambu_account'").run();
  bambuMqtt.stop();
  const cleared = clearBambuLinkedMachines(now);
  const detachedNote = cleared.detached
    ? `，另有 ${cleared.detached} 台因已被本地任务/计划引用，仅解除云绑定并清空实时数据`
    : '';
  res.json({
    code: 200,
    message: `已断开拓竹账号，并清空 ${cleared.deleted} 台已同步设备${detachedNote}`,
    data: cleared,
  });
});

// ── 设备同步到本地 machines 表 ──────────────────────────────
// Bambu 云端设备字段：dev_id(序列号), name, dev_model_name, dev_product_name, online, print_status
function syncDevicesToDB(devices, now) {
  let created = 0, updated = 0;
  const list = [];

  for (const d of devices) {
    const serial    = d.dev_id || '';
    const devName   = d.name || d.dev_product_name || serial;
    const modelName = d.dev_model_name || '';
    const productName = d.dev_product_name || '';
    const status    = deriveBambuMachineStatus(d);

    // 按序列号查找已有设备
    const existing = db.prepare("SELECT * FROM machines WHERE beehive_device_id = ?").get(serial);

    if (existing) {
      let existingCloud = null;
      try { existingCloud = existing.beehive_data ? JSON.parse(existing.beehive_data) : null; } catch { /**/ }
      const keepRealtimeStatus = isRecentMqttSnapshot(existingCloud || {});
      const nextStatus = keepRealtimeStatus ? (existingCloud?.status || status) : status;
      const nextCloud = buildBambuCloudData(d, nextStatus, now, existingCloud || {});
      const issueSeverity = bambuHms.summarizeIssueSeverity(nextCloud, nextStatus);
      const cloudData = JSON.stringify(nextCloud);
      db.prepare(`UPDATE machines SET status = ?, beehive_data = ?, beehive_synced_at = ?, updated_at = ? WHERE id = ?`)
        .run(nextStatus, cloudData, now, now, existing.id);
      machineActivity.recordSnapshot(existing.id, {
        status: nextStatus,
        task_name: nextCloud.task_name,
        print_file: nextCloud.print_file,
        issue_severity_label: issueSeverity?.label,
        issue_severity_color: issueSeverity?.color,
        at: now,
        source: 'sync',
      });
      telemetryHistory.recordSample(existing.id, nextCloud, {
        status: nextStatus,
        at: now,
        source: 'sync',
      });
      list.push({ ...existing, status: nextStatus, cloud_data: JSON.parse(cloudData) });
      updated++;
    } else {
      // 新设备自动录入
      const id = uuidv4();
      const type = inferBambuMachineType(modelName, productName);
      const code = buildUniqueMachineCode(serial, type);
      const displayModel = productName || modelName || null;
      const nextCloud = buildBambuCloudData(d, status, now);
      const issueSeverity = bambuHms.summarizeIssueSeverity(nextCloud, status);
      const cloudData = JSON.stringify(nextCloud);
      db.prepare(`INSERT INTO machines (id, code, name, type, brand, model, status, beehive_device_id, beehive_data, beehive_synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, code, devName, type, 'Bambu Lab', displayModel, status, serial, cloudData, now);
      machineActivity.recordSnapshot(id, {
        status,
        task_name: nextCloud.task_name,
        print_file: nextCloud.print_file,
        issue_severity_label: issueSeverity?.label,
        issue_severity_color: issueSeverity?.color,
        at: now,
        source: 'sync',
      });
      telemetryHistory.recordSample(id, nextCloud, {
        status,
        at: now,
        source: 'sync',
        force: true,
      });
      list.push({ id, code, name: devName, type, brand: 'Bambu Lab', model: displayModel, status, beehive_device_id: serial });
      created++;
    }
  }

  return { list, created, updated };
}

module.exports = router;
