const axios = require('axios');

const HMS_TEXT_ZH_URL = 'https://raw.githubusercontent.com/greghesp/ha-bambulab/main/scripts/hms_error_text/hms_zh_cn.json';
const HMS_TEXT_EN_URL = 'https://raw.githubusercontent.com/greghesp/ha-bambulab/main/scripts/hms_error_text/hms_en.json';

const HMS_SEVERITY_MAP = {
  fatal: { key: 'fatal', label: '致命', color: 'red' },
  serious: { key: 'serious', label: '严重', color: 'volcano' },
  common: { key: 'common', label: '一般', color: 'orange' },
  info: { key: 'info', label: '提示', color: 'blue' },
  unknown: { key: 'unknown', label: '未知', color: 'default' },
};

const HMS_MODULE_MAP = {
  mainboard: '主板',
  xcam: '相机',
  ams: 'AMS',
  toolhead: '工具头',
  mc: '运动控制',
  unknown: '未知模块',
};

const COMMON_HMS_TEXTS = {
  '0500040000010044': {
    'AMS A固件与打印机不匹配，请到“固件”页面进行升级。': [],
  },
};

const COMMON_PRINT_ERROR_TEXTS = {
  '0500C010': {
    message: 'MicroSD 卡异常，请重新插拔、格式化或更换存储卡。',
    recommended_action: '先检查 MicroSD 卡是否松动或已损坏；如条件允许，完成当前任务后备份数据，并重新格式化或更换一张稳定的高速卡。',
  },
  '0500C011': {
    message: '检测到 MicroSD 卡性能下降，可能影响打印文件读取、日志或录像写入。',
    recommended_action: '如果机器仍在打印，建议优先完成当前任务；随后检查 MicroSD 卡健康状态，备份数据后重新格式化，必要时更换更稳定的存储卡。',
  },
  '05004016': {
    message: 'MicroSD 卡处于写保护状态，请更换存储卡。',
    recommended_action: '确认当前存储卡未被锁定；若仍无法写入，建议直接更换一张新的 MicroSD 卡。',
  },
};

const cache = {
  data: null,
  promise: null,
};

function toFiniteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function buildHmsCode(attr, code) {
  const attrNum = toFiniteNumber(attr);
  const codeNum = toFiniteNumber(code);
  if (!(attrNum > 0 && codeNum > 0)) return '';

  return [
    Math.floor(attrNum / 0x10000).toString(16).toUpperCase().padStart(4, '0'),
    (attrNum & 0xFFFF).toString(16).toUpperCase().padStart(4, '0'),
    Math.floor(codeNum / 0x10000).toString(16).toUpperCase().padStart(4, '0'),
    (codeNum & 0xFFFF).toString(16).toUpperCase().padStart(4, '0'),
  ].join('_');
}

function buildPrintErrorCode(code) {
  const codeNum = toFiniteNumber(code);
  if (!(codeNum > 0)) return '';
  return [
    Math.floor(codeNum / 0x10000).toString(16).toUpperCase().padStart(4, '0'),
    (codeNum & 0xFFFF).toString(16).toUpperCase().padStart(4, '0'),
  ].join('');
}

function getSeverityKey(code) {
  const severity = toFiniteNumber(code) >> 16;
  if (severity === 1) return 'fatal';
  if (severity === 2) return 'serious';
  if (severity === 3) return 'common';
  if (severity === 4) return 'info';
  return 'unknown';
}

function getModuleKey(attr) {
  const moduleCode = (toFiniteNumber(attr) >> 24) & 0xFF;
  if (moduleCode === 0x05) return 'mainboard';
  if (moduleCode === 0x0C) return 'xcam';
  if (moduleCode === 0x07) return 'ams';
  if (moduleCode === 0x08) return 'toolhead';
  if (moduleCode === 0x03) return 'mc';
  return 'unknown';
}

function normalizeDeviceType(deviceType = '') {
  return String(deviceType || '').trim().toUpperCase();
}

function pickLocalizedMessage(entry, deviceType = '') {
  if (!entry || typeof entry !== 'object') return '';
  const normalizedType = normalizeDeviceType(deviceType);
  const messages = Object.entries(entry);

  for (const [message, models] of messages) {
    if (!Array.isArray(models) || models.length === 0) return message;
    if (normalizedType && models.some(model => normalizeDeviceType(model) === normalizedType)) return message;
  }

  return messages[0]?.[0] || '';
}

function pickBestMessage(primaryEntry, fallbackEntry, deviceType = '') {
  return pickLocalizedMessage(primaryEntry, deviceType)
    || pickLocalizedMessage(fallbackEntry, deviceType)
    || '';
}

async function loadHmsData() {
  if (cache.data) return cache.data;
  if (cache.promise) return cache.promise;

  cache.promise = Promise.allSettled([
    axios.get(HMS_TEXT_ZH_URL, { timeout: 8000 }),
    axios.get(HMS_TEXT_EN_URL, { timeout: 8000 }),
  ])
    .then(([zhResponse, enResponse]) => {
      const zhData = zhResponse.status === 'fulfilled' ? (zhResponse.value?.data || {}) : {};
      const enData = enResponse.status === 'fulfilled' ? (enResponse.value?.data || {}) : {};
      cache.data = {
        zh: {
          device_hms: zhData.device_hms || {},
          device_error: zhData.device_error || {},
        },
        en: {
          device_hms: enData.device_hms || {},
          device_error: enData.device_error || {},
        },
      };
      return cache.data;
    })
    .catch(() => {
      cache.data = cache.data || {
        zh: { device_hms: {}, device_error: {} },
        en: { device_hms: {}, device_error: {} },
      };
      return cache.data;
    })
    .finally(() => {
      cache.promise = null;
    });

  return cache.promise;
}

function buildHmsWikiUrl(hmsCode = '') {
  return hmsCode ? `https://wiki.bambulab.com/en/x1/troubleshooting/hmscode/${hmsCode}` : '';
}

function containsAny(text = '', keywords = []) {
  return keywords.some(keyword => text.includes(keyword));
}

function buildRecommendedAction({ moduleKey = 'unknown', message = '', severityKey = 'unknown', isPrintError = false } = {}) {
  const text = String(message || '').trim();

  if (containsAny(text, ['固件', '升级', 'firmware', 'upgrade'])) {
    return '到设备固件页同时升级打印机和 AMS 固件，升级完成后重启设备再重试。';
  }

  if (moduleKey === 'ams') {
    if (containsAny(text, ['送料', '退料', '换料', '卡料', '堵塞', '耗材', 'RFID', 'feed', 'unload', 'filament', 'clog', 'tray'])) {
      return '检查当前料槽、PTFE 管和耗材头部是否卡料，必要时重新上料后再执行一次换料或重试。';
    }
    return '先检查 AMS 连接、槽位余量和当前料盘状态，再在设备上执行一次 AMS 自检或重试。';
  }

  if (moduleKey === 'toolhead') {
    if (containsAny(text, ['温度', '加热', '热床', '喷嘴', 'temperature', 'heat', 'bed', 'nozzle'])) {
      return '检查喷嘴与热床温度是否正常到位，确认热端、热敏和风扇工作正常后再恢复打印。';
    }
    if (containsAny(text, ['堵塞', '挤出', '回抽', 'clog', 'extrud', 'retract'])) {
      return '优先检查喷嘴堵塞、冷端散热和挤出轮打滑，必要时执行清料或更换喷嘴。';
    }
    return '检查工具头线缆、风扇和喷嘴状态，确认无卡料后再继续任务。';
  }

  if (moduleKey === 'mc') {
    return '检查 X/Y/Z 运动机构是否受阻、皮带是否松脱、限位是否异常，排除后再回零重试。';
  }

  if (moduleKey === 'mainboard') {
    return '先重启设备并检查供电与线缆连接；若同一报码反复出现，建议停机并安排主板侧排查。';
  }

  if (moduleKey === 'xcam') {
    return '检查相机连接和网络状态，必要时重启设备或重新开启直播/相机功能。';
  }

  if (isPrintError) {
    return '查看设备面板上的打印错误详情，处理完成后再决定继续、重打或取消任务。';
  }

  if (severityKey === 'fatal' || severityKey === 'serious') {
    return '建议先暂停使用这台设备，按报码排查后再恢复生产，避免继续打印扩大异常。';
  }

  return '先记录报码与当前任务，按提示逐项排查；若短时间内重复出现，建议转入人工检修。';
}

function summarizeIssueSeverity(cloud = {}, status = '') {
  const hmsList = Array.isArray(cloud?.hms) ? cloud.hms : [];
  if (hmsList.length > 0) {
    const best = hmsList.reduce((current, item) => {
      const severityKey = getSeverityKey(item?.code);
      const rank = { fatal: 0, serious: 1, common: 2, info: 3, unknown: 4 }[severityKey] ?? 4;
      if (!current || rank < current.rank) {
        return {
          rank,
          label: HMS_SEVERITY_MAP[severityKey]?.label || HMS_SEVERITY_MAP.unknown.label,
          color: HMS_SEVERITY_MAP[severityKey]?.color || HMS_SEVERITY_MAP.unknown.color,
        };
      }
      return current;
    }, null);
    if (best) return best;
  }

  if (Number(cloud?.print_error) > 0) {
    return {
      label: '打印错误',
      color: 'volcano',
      rank: 1,
    };
  }

  if (status === 'error') {
    return {
      label: '严重',
      color: 'volcano',
      rank: 1,
    };
  }

  if (status === 'paused') {
    return {
      label: '一般',
      color: 'orange',
      rank: 2,
    };
  }

  if (status === 'offline') {
    return {
      label: '提示',
      color: 'default',
      rank: 3,
    };
  }

  return null;
}

async function describeHmsList(hms = [], deviceType = '') {
  if (!Array.isArray(hms) || hms.length === 0) return [];

  const data = await loadHmsData();

  return hms.map(item => {
    const attr = toFiniteNumber(item?.attr);
    const code = toFiniteNumber(item?.code);
    const hmsCode = buildHmsCode(attr, code);
    const normalizedCode = hmsCode.replace(/_/g, '');
    const entryZh = data.zh?.device_hms?.[normalizedCode] || COMMON_HMS_TEXTS[normalizedCode] || null;
    const entryEn = data.en?.device_hms?.[normalizedCode] || null;
    const severityKey = getSeverityKey(code);
    const moduleKey = getModuleKey(attr);
    const message = pickBestMessage(entryZh, entryEn, deviceType) || '暂未找到对应的 HMS 说明';

    return {
      hms_code: hmsCode,
      message,
      severity: severityKey,
      severity_label: HMS_SEVERITY_MAP[severityKey]?.label || HMS_SEVERITY_MAP.unknown.label,
      severity_color: HMS_SEVERITY_MAP[severityKey]?.color || HMS_SEVERITY_MAP.unknown.color,
      module: moduleKey,
      module_label: HMS_MODULE_MAP[moduleKey] || HMS_MODULE_MAP.unknown,
      wiki_url: buildHmsWikiUrl(hmsCode),
      recommended_action: buildRecommendedAction({
        moduleKey,
        message,
        severityKey,
      }),
      timestamp: item?.timestamp || null,
      action: item?.action ?? null,
      attr,
      code,
    };
  });
}

async function describePrintError(printError, deviceType = '') {
  const numeric = toFiniteNumber(printError);
  if (!(numeric > 0)) return null;

  const data = await loadHmsData();
  const printErrorCode = buildPrintErrorCode(numeric);
  const commonEntry = COMMON_PRINT_ERROR_TEXTS[printErrorCode] || null;
  const entryZh = data.zh?.device_error?.[printErrorCode] || null;
  const entryEn = data.en?.device_error?.[printErrorCode] || null;
  const message = commonEntry?.message || pickBestMessage(entryZh, entryEn, deviceType) || '暂未找到对应的打印错误说明';
  const recommendedAction = commonEntry?.recommended_action || buildRecommendedAction({
    message,
    isPrintError: true,
  });

  return {
    error_code: printErrorCode,
    raw_value: numeric,
    message,
    recommended_action: recommendedAction,
  };
}

module.exports = {
  buildHmsCode,
  describeHmsList,
  describePrintError,
  summarizeIssueSeverity,
};
