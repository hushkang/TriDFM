import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  startTransition,
  memo,
} from 'react';
import {
  Button,
  Col,
  DatePicker,
  Empty,
  Input,
  Progress,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Switch,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  BulbOutlined,
  ClockCircleOutlined,
  DisconnectOutlined,
  PrinterOutlined,
  ReloadOutlined,
  SearchOutlined,
  VideoCameraOutlined,
  WarningOutlined,
  WifiOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { devicesApi } from '../../api';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

const { Title, Text, Link } = Typography;
const { RangePicker } = DatePicker;

const BOARD_REFRESH_MS = 20000;
const BOARD_ANALYTICS_REFRESH_MS = 180000;
const ALERT_VOICE_MODE_STORAGE_KEY = 'devices_monitor_alert_voice_mode';

type AnalyticsPreset = 'today' | '24h' | '7d' | '30d' | 'custom';
type AlertVoiceMode = 'off' | 'paused' | 'paused_error';

const ALERT_VOICE_OPTIONS = [
  { label: '静音', value: 'off' },
  { label: '仅暂停播报', value: 'paused' },
  { label: '暂停+故障播报', value: 'paused_error' },
];

const STATUS_META: Record<string, { label: string; color: string; tone: string }> = {
  online: { label: '在线', color: '#2dd4bf', tone: 'rgba(45,212,191,0.16)' },
  idle: { label: '空闲', color: '#38bdf8', tone: 'rgba(56,189,248,0.15)' },
  printing: { label: '打印中', color: '#60a5fa', tone: 'rgba(96,165,250,0.18)' },
  paused: { label: '已暂停', color: '#f59e0b', tone: 'rgba(245,158,11,0.16)' },
  scheduled: { label: '已排产', color: '#a78bfa', tone: 'rgba(167,139,250,0.16)' },
  maintenance: { label: '维护中', color: '#fb7185', tone: 'rgba(251,113,133,0.16)' },
  error: { label: '故障', color: '#f43f5e', tone: 'rgba(244,63,94,0.16)' },
  offline: { label: '离线', color: '#94a3b8', tone: 'rgba(148,163,184,0.16)' },
};

const ANALYTICS_PRESET_OPTIONS = [
  { label: '今天', value: 'today' },
  { label: '近24小时', value: '24h' },
  { label: '近7天', value: '7d' },
  { label: '近30天', value: '30d' },
  { label: '自定义', value: 'custom' },
];

function fmtTemp(v?: number | null) {
  return v != null ? `${Math.round(v)}°C` : '--';
}

function fmtTime(secs?: number | null) {
  if (!secs) return '--';
  const s = secs > 1440 ? secs : secs * 60;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function fmtMinutesSpan(v?: number | null) {
  if (v == null) return '--';
  const minutes = Math.max(Math.round(v), 0);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} 分钟`;
  if (m === 0) return `${h} 小时`;
  return `${h} 小时 ${m} 分`;
}

function fmtLiveDuration(v?: number | null) {
  if (v == null) return '--';
  const totalSeconds = Math.max(Math.floor(v * 60), 0);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0) return `${h} 小时 ${m} 分 ${s} 秒`;
  if (m > 0) return `${m} 分 ${s} 秒`;
  return `${s} 秒`;
}

function fmtRatio(v?: number | null) {
  if (v == null || !Number.isFinite(v)) return '--';
  return `${Math.round(v)}%`;
}

function fmtAt(v?: string | null) {
  if (!v) return '--';
  const d = dayjs(v);
  return d.isValid() ? d.format('MM-DD HH:mm') : v;
}

function fmtDateTime(v?: string | null) {
  if (!v) return '--';
  const d = dayjs(v);
  return d.isValid() ? d.format('MM-DD HH:mm') : v;
}

function loadAlertVoiceMode(): AlertVoiceMode {
  if (typeof window === 'undefined') return 'paused';
  const raw = window.localStorage.getItem(ALERT_VOICE_MODE_STORAGE_KEY);
  if (raw === 'off' || raw === 'paused' || raw === 'paused_error') return raw;
  return 'paused';
}

function persistAlertVoiceMode(mode: AlertVoiceMode) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(ALERT_VOICE_MODE_STORAGE_KEY, mode);
  window.dispatchEvent(new Event('device-alert-voice-mode-change'));
}

function hasValue(v: any) {
  return v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '');
}

function hasCloudRealtimeDetails(cd?: any) {
  if (!cd) return false;
  return [
    cd.task_name,
    cd.progress,
    cd.nozzle_temp,
    cd.bed_temp,
    cd.remaining_time,
    cd.layer_current,
    cd.last_report_at,
  ].some(hasValue);
}

function getAlertCount(cd?: any) {
  if (!cd) return 0;
  if (Number.isFinite(Number(cd?.alert_count))) return Number(cd.alert_count);
  const hmsCount = Array.isArray(cd?.hms_display) ? cd.hms_display.length : (Array.isArray(cd?.hms) ? cd.hms.length : 0);
  const printErrorCount = cd?.print_error && Number(cd.print_error) !== 0 ? 1 : 0;
  return hmsCount + printErrorCount;
}

function hasDetailedAlertPreview(preview: any[] = []) {
  return Array.isArray(preview) && preview.some(item => {
    const message = String(item?.message || '').trim().toLowerCase();
    if (!message) return false;
    return !message.includes('暂未找到对应')
      && !message.includes('no hms description found')
      && !message.includes('no print error description found');
  });
}

function isChamberLightOn(cd?: any) {
  return Array.isArray(cd?.lights_report) && cd.lights_report.some((item: any) => item?.node === 'chamber_light' && item?.mode === 'on');
}

function isCameraOnline(cd?: any) {
  return String(cd?.ipcam?.ipcam_dev || '') === '1';
}

function getDisplayStatus(machine: any) {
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

function areJsonBlocksEqual(left: any, right: any) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function isSameMachineRecord(left: any, right: any) {
  if (!left || !right) return false;
  return left.id === right.id
    && left.code === right.code
    && left.name === right.name
    && left.type === right.type
    && left.brand === right.brand
    && left.model === right.model
    && left.status === right.status
    && left.location === right.location
    && left.ip_address === right.ip_address
    && left.build_volume === right.build_volume
    && left.beehive_device_id === right.beehive_device_id
    && left.beehive_synced_at === right.beehive_synced_at
    && left.active_tasks === right.active_tasks
    && areJsonBlocksEqual(left.current_task, right.current_task)
    && areJsonBlocksEqual(left.cloud_data, right.cloud_data);
}

function mergeMachineList(prev: any[], next: any[]) {
  if (!Array.isArray(prev) || prev.length === 0) return next;
  if (!Array.isArray(next) || next.length === 0) return next;

  const prevMap = new Map(prev.map(item => [item.id, item]));
  let changed = prev.length !== next.length;

  const merged = next.map((item, index) => {
    const prevItem = prevMap.get(item.id);
    if (prev[index]?.id !== item.id) changed = true;
    if (prevItem && isSameMachineRecord(prevItem, item)) {
      return prevItem;
    }
    changed = true;
    return item;
  });

  return changed ? merged : prev;
}

function getMachineModelLabel(machine: any) {
  return String(
    machine?.cloud_data?.dev_product_name
      || machine?.cloud_data?.dev_model_name
      || machine?.model
      || machine?.type
      || '未标注'
  );
}

function getMachineFileLabel(machine: any) {
  return machine?.cloud_data?.task_name
    || machine?.cloud_data?.print_file
    || machine?.current_task?.model_name
    || machine?.current_task?.product_name
    || '';
}

function splitTopModelLabel(value?: string | null) {
  const raw = String(value || '').trim();
  if (!raw) {
    return { title: '未命名图纸', extension: '' };
  }

  const match = raw.match(/^(.*?)(\.[^./\\]+)$/);
  if (!match) {
    return { title: raw, extension: '' };
  }

  return {
    title: match[1] || raw,
    extension: match[2].slice(1).toUpperCase(),
  };
}

function getRemainingMinutesSortValue(machine: any) {
  const raw = Number(machine?.cloud_data?.remaining_time);
  if (!Number.isFinite(raw) || raw <= 0) return Number.POSITIVE_INFINITY;
  return raw > 1440 ? raw / 60 : raw;
}

function getIssueStatusLabel(status?: string | null) {
  const value = String(status || '').trim();
  const map: Record<string, string> = {
    paused: '已暂停',
    error: '故障',
    offline: '离线',
    printing: '打印中',
    idle: '空闲',
    online: '在线',
    scheduled: '已排产',
  };
  return map[value] || (value || '--');
}

function getIssueStatusColor(status?: string | null) {
  const value = String(status || '').trim();
  const map: Record<string, string> = {
    paused: 'warning',
    error: 'error',
    offline: 'default',
    printing: 'processing',
    idle: 'cyan',
    online: 'success',
    scheduled: 'purple',
  };
  return map[value] || 'default';
}

function getIssueSeverityRank(label?: string | null) {
  const map: Record<string, number> = {
    致命: 0,
    严重: 1,
    打印错误: 1,
    一般: 2,
    提示: 3,
  };
  return map[String(label || '').trim()] ?? 9;
}

function getIssueDurationMinutes(item: any, nowMs: number) {
  if (!item) return null;
  if (!item.is_open) return item.duration_minutes ?? null;
  const startedMs = dayjs(item.started_at).valueOf();
  if (!Number.isFinite(startedMs)) return item.duration_minutes ?? null;
  return Math.max((nowMs - startedMs) / 60000, 0);
}

function getPresetRange(preset: AnalyticsPreset): [dayjs.Dayjs, dayjs.Dayjs] {
  const end = dayjs();
  if (preset === '24h') return [end.subtract(24, 'hour'), end];
  if (preset === '7d') return [end.subtract(7, 'day'), end];
  if (preset === '30d') return [end.subtract(30, 'day'), end];
  return [end.startOf('day'), end];
}

function buildAnalyticsParams(range: [dayjs.Dayjs, dayjs.Dayjs]) {
  const [start, end] = range;
  return {
    date_from: start.toISOString(),
    date_to: end.toISOString(),
    days: Math.max(1, Math.ceil(end.diff(start, 'day', true))),
  };
}

function buildFallbackIssue(machine: any) {
  const status = machine?.monitor_status || getDisplayStatus(machine);

  if (status === 'offline') {
    return {
      key: 'offline',
      severity_label: '离线',
      severity_color: 'default',
      module_label: '连接状态',
      message: '设备离线，暂未收到新的状态上报。',
      recommended_action: '先检查设备电源、网络和云连接状态，确认恢复在线后再刷新大屏。',
      wiki_url: '',
      code: '',
    };
  }

  if (status === 'paused') {
    return {
      key: 'paused',
      severity_label: '已暂停',
      severity_color: 'warning',
      module_label: '任务状态',
      message: '任务已暂停，等待人工确认是否继续。',
      recommended_action: '优先查看机身面板和当前打印件状态，确认暂停原因后再决定继续还是终止。',
      wiki_url: '',
      code: '',
    };
  }

  return {
    key: 'attention',
    severity_label: '关注',
    severity_color: 'orange',
    module_label: '设备状态',
    message: '设备存在异常或状态矛盾，需要人工复核。',
    recommended_action: '打开设备详情或机身面板查看实时状态，再决定继续、取消或停机排查。',
    wiki_url: '',
    code: '',
  };
}

function isIssueExplained(issue: any) {
  const message = String(issue?.message || '').trim().toLowerCase();
  if (!message) return false;
  return !message.includes('未找到对应') && !message.includes('no hms description found') && !message.includes('no print error description found');
}

function getAttentionIssues(machine: any) {
  const cd = machine?.cloud_data || {};
  const hmsIssues = Array.isArray(cd?.hms_display)
    ? cd.hms_display.map((item: any, index: number) => ({
      key: item?.hms_code || `hms-${index}`,
      severity_label: item?.severity_label || '告警',
      severity_color: item?.severity_color || 'error',
      module_label: item?.module_label || '未知模块',
      message: item?.message || '未找到告警说明',
      recommended_action: item?.recommended_action || '',
      wiki_url: item?.wiki_url || '',
      code: item?.hms_code || '',
    }))
    : [];

  const printError = cd?.print_error_display
    ? [{
      key: cd.print_error_display.error_code || 'print-error',
      severity_label: '打印错误',
      severity_color: 'error',
      module_label: '打印任务',
      message: cd.print_error_display.message || '打印任务异常',
      recommended_action: cd.print_error_display.recommended_action || '',
      wiki_url: '',
      code: cd.print_error_display.error_code || '',
    }]
    : [];

  const issues = [...hmsIssues, ...printError];
  const severityRank: Record<string, number> = {
    致命: 0,
    严重: 1,
    一般: 2,
    提示: 3,
    打印错误: 1,
    离线: 4,
    已暂停: 4,
    关注: 5,
  };

  return issues.length > 0
    ? issues
      .sort((left: any, right: any) => {
        const explainedDelta = Number(isIssueExplained(right)) - Number(isIssueExplained(left));
        if (explainedDelta !== 0) return explainedDelta;
        const leftRank = severityRank[left?.severity_label] ?? 9;
        const rightRank = severityRank[right?.severity_label] ?? 9;
        if (leftRank !== rightRank) return leftRank - rightRank;
        return String(left?.module_label || '').localeCompare(String(right?.module_label || ''), 'zh-CN');
      })
      .slice(0, 3)
    : [buildFallbackIssue(machine)];
}

function getAttentionReasonTags(machine: any) {
  const cd = machine?.cloud_data || {};
  const status = machine?.monitor_status || getDisplayStatus(machine);
  const reasons = [];

  if (Array.isArray(cd?.hms_display) && cd.hms_display.length > 0) {
    reasons.push({ label: `HMS 告警 ${cd.hms_display.length} 条`, color: 'error' });
  }

  if (cd?.print_error_display) {
    reasons.push({ label: '打印错误', color: 'volcano' });
  }

  if (status === 'paused') {
    reasons.push({ label: '任务已暂停', color: 'warning' });
  }

  if (status === 'offline') {
    reasons.push({ label: '设备离线', color: 'default' });
  }

  if (reasons.length === 0) {
    reasons.push({ label: '状态待人工复核', color: 'default' });
  }

  return reasons;
}

function getAttentionMachinePriority(machine: any) {
  const issues = getAttentionIssues(machine);
  const status = machine?.monitor_status || getDisplayStatus(machine);
  const hasExplicitExplanation = issues.some(isIssueExplained) ? 0 : 1;
  const hasAlert = getAlertCount(machine?.cloud_data) > 0 ? 0 : 1;
  const statusRanks: Record<string, number> = {
    error: 0,
    paused: 1,
    printing: 2,
    offline: 3,
    scheduled: 4,
    online: 5,
    idle: 6,
    maintenance: 7,
  };
  const statusRank = statusRanks[status] ?? 9;
  const remainingRank = getRemainingMinutesSortValue(machine);
  const lastReportMs = dayjs(machine?.cloud_data?.last_report_at || machine?.updated_at || 0).valueOf() || 0;
  const reportAgeMinutes = lastReportMs > 0 ? Math.min(Math.max((Date.now() - lastReportMs) / 60000, 0), 999999) : 999999;

  return (statusRank * 100000000)
    + (hasExplicitExplanation * 1000000)
    + (hasAlert * 100000)
    + Math.min(remainingRank, 99999)
    + reportAgeMinutes;
}

const panelStyle: React.CSSProperties = {
  background: 'rgba(8, 20, 38, 0.82)',
  border: '1px solid rgba(148, 163, 184, 0.18)',
  borderRadius: 20,
  boxShadow: '0 18px 48px rgba(2, 6, 23, 0.28)',
  backdropFilter: 'blur(10px)',
};

const tileBaseStyle: React.CSSProperties = {
  borderRadius: 18,
  border: '1px solid rgba(148, 163, 184, 0.16)',
  padding: 14,
  minHeight: 132,
  transition: 'transform 180ms ease, border-color 180ms ease',
};

const MonitorMachineTile = memo(function MonitorMachineTile({ machine }: any) {
  const status = getDisplayStatus(machine);
  const meta = STATUS_META[status] || STATUS_META.offline;
  const cd = machine.cloud_data || {};
  const progress = cd?.progress != null ? Math.round(cd.progress) : null;
  const alertCount = getAlertCount(cd);
  const alertPreview = Array.isArray(cd?.alert_preview) ? cd.alert_preview : [];
  const canHoverAlert = hasDetailedAlertPreview(alertPreview);
  const printFile = getMachineFileLabel(machine);
  const nozzle = fmtTemp(cd?.nozzle_temp);
  const bed = fmtTemp(cd?.bed_temp);
  const remaining = fmtTime(cd?.remaining_time);
  const layer = cd?.layer_current && cd?.layer_total ? `${cd.layer_current}/${cd.layer_total}` : '--';
  const modelLabel = getMachineModelLabel(machine);

  return (
    <div
      style={{
        ...tileBaseStyle,
        background: `linear-gradient(180deg, ${meta.tone}, rgba(15, 23, 42, 0.82))`,
        borderColor: `${meta.color}66`,
        boxShadow: `inset 0 1px 0 ${meta.color}33, 0 14px 28px rgba(2, 6, 23, 0.22)`,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 10 }}>
        <div style={{ minWidth: 0 }}>
          <Text strong style={{ display: 'block', color: '#e2e8f0', fontSize: 14 }} ellipsis>
            {machine.name || machine.code}
          </Text>
          <Text style={{ color: '#94a3b8', fontSize: 11 }} ellipsis>
            {[machine.code, modelLabel].filter(Boolean).join(' · ')}
          </Text>
        </div>
        <Tag color={status === 'printing' ? 'processing' : status === 'error' ? 'error' : status === 'paused' ? 'warning' : 'default'} style={{ margin: 0 }}>
          {meta.label}
        </Tag>
      </div>

      {printFile ? (
        <Text style={{ display: 'block', color: '#cbd5e1', fontSize: 12, minHeight: 36 }} ellipsis={{ tooltip: printFile }}>
          {printFile}
        </Text>
      ) : (
        <Text style={{ display: 'block', color: '#64748b', fontSize: 12, minHeight: 36 }}>
          当前无任务文件
        </Text>
      )}

      {progress != null && (
        <Progress
          percent={progress}
          showInfo={false}
          strokeColor={meta.color}
          trailColor="rgba(148,163,184,0.14)"
          size="small"
          style={{ margin: '10px 0 6px' }}
        />
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        <div>
          <Text style={{ color: '#94a3b8', fontSize: 11 }}>喷嘴 / 热床</Text>
          <div style={{ color: '#f8fafc', fontSize: 12 }}>{nozzle} / {bed}</div>
        </div>
        <div>
          <Text style={{ color: '#94a3b8', fontSize: 11 }}>剩余 / 层数</Text>
          <div style={{ color: '#f8fafc', fontSize: 12 }}>{remaining} / {layer}</div>
        </div>
      </div>

      <div style={{ marginTop: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Space size={[4, 4]} wrap>
          {isCameraOnline(cd) && <Tag icon={<VideoCameraOutlined />} color="blue" style={{ margin: 0 }}>相机</Tag>}
          {isChamberLightOn(cd) && <Tag icon={<BulbOutlined />} color="gold" style={{ margin: 0 }}>舱灯</Tag>}
          {alertCount > 0 && canHoverAlert && (
            <Tooltip
              title={alertPreview.length > 0 ? (
                <div style={{ display: 'grid', gap: 8, maxWidth: 360 }}>
                  {alertPreview.map((item: any) => (
                    <div key={`${item.code || item.message}`} style={{ display: 'grid', gap: 2 }}>
                      <Text style={{ color: '#f8fafc' }}>
                        {item.module_label ? `${item.module_label} · ` : ''}{item.message}
                      </Text>
                      <Text style={{ color: '#94a3b8', fontSize: 12 }}>
                        {item.severity_label || '告警'}{item.code ? ` · ${item.code}` : ''}
                      </Text>
                    </div>
                  ))}
                </div>
              ) : '当前设备存在告警'}
            >
              <Tag icon={<WarningOutlined />} color="error" style={{ margin: 0, cursor: 'help' }}>
                {alertCount} 告警
              </Tag>
            </Tooltip>
          )}
          {alertCount > 0 && !canHoverAlert && (
            <Tag icon={<WarningOutlined />} color="error" style={{ margin: 0 }}>
              {alertCount} 告警
            </Tag>
          )}
        </Space>
        <Text style={{ color: '#94a3b8', fontSize: 11 }}>
          {fmtAt(cd?.last_report_at)}
        </Text>
      </div>
    </div>
  );
});

const ClickableStatCard = memo(function ClickableStatCard({
  title,
  value,
  color,
  subtitle,
  onClick,
}: any) {
  return (
    <div
      onClick={onClick}
      style={{
        ...panelStyle,
        padding: '18px 18px 14px',
        cursor: onClick ? 'pointer' : 'default',
        borderColor: onClick ? 'rgba(125, 211, 252, 0.22)' : 'rgba(148, 163, 184, 0.18)',
      }}
    >
      <Statistic
        title={<span style={{ color: '#94a3b8' }}>{title}</span>}
        value={value}
        valueStyle={{ color, fontSize: 28, fontWeight: 700 }}
      />
      {subtitle ? (
        <Text style={{ color: '#94a3b8', fontSize: 12, display: 'block', marginTop: 6 }}>
          {subtitle}
        </Text>
      ) : null}
    </div>
  );
});

const AttentionMachineCard = memo(function AttentionMachineCard({ machine }: any) {
  const status = machine?.monitor_status || getDisplayStatus(machine);
  const meta = STATUS_META[status] || STATUS_META.offline;
  const cd = machine.cloud_data || {};
  const issues = getAttentionIssues(machine);
  const printFile = getMachineFileLabel(machine);
  const alertCount = getAlertCount(cd);
  const alertPreview = Array.isArray(cd?.alert_preview) ? cd.alert_preview : [];
  const canHoverAlert = hasDetailedAlertPreview(alertPreview);
  const attentionReasons = getAttentionReasonTags(machine);

  return (
    <div style={{ ...panelStyle, padding: 18, borderColor: `${meta.color}55`, background: `linear-gradient(180deg, ${meta.tone}, rgba(8, 20, 38, 0.86))` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 10, alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0 }}>
          <Text strong style={{ display: 'block', color: '#f8fafc', fontSize: 16 }} ellipsis>
            {machine.name || machine.code}
          </Text>
          <Text style={{ color: '#94a3b8', fontSize: 12 }} ellipsis>
            {[machine.code, getMachineModelLabel(machine)].filter(Boolean).join(' · ')}
          </Text>
        </div>
        <Tag color={status === 'error' ? 'error' : status === 'paused' ? 'warning' : 'default'} style={{ margin: 0 }}>
          {meta.label}
        </Tag>
      </div>

      <div style={{ marginBottom: 12 }}>
        <Text style={{ color: '#cbd5e1', display: 'block', fontSize: 12 }} ellipsis={{ tooltip: printFile || '当前无打印文件' }}>
          {printFile || '当前无打印文件'}
        </Text>
        <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {attentionReasons.map((reason: any) => (
            <Tag key={reason.label} color={reason.color} style={{ margin: 0 }}>
              {reason.label}
            </Tag>
          ))}
        </div>
        <Space size={[8, 8]} wrap style={{ marginTop: 8 }}>
          {alertCount > 0 && canHoverAlert && (
            <Tooltip
              title={alertPreview.length > 0 ? (
                <div style={{ display: 'grid', gap: 8, maxWidth: 360 }}>
                  {alertPreview.map((item: any) => (
                    <div key={`${item.code || item.message}`} style={{ display: 'grid', gap: 2 }}>
                      <Text style={{ color: '#f8fafc' }}>
                        {item.module_label ? `${item.module_label} · ` : ''}{item.message}
                      </Text>
                      <Text style={{ color: '#94a3b8', fontSize: 12 }}>
                        {item.severity_label || '告警'}{item.code ? ` · ${item.code}` : ''}
                      </Text>
                    </div>
                  ))}
                </div>
              ) : '当前设备存在告警'}
            >
              <Tag icon={<WarningOutlined />} color="error" style={{ margin: 0, cursor: 'help' }}>
                {alertCount} 条告警
              </Tag>
            </Tooltip>
          )}
          {alertCount > 0 && !canHoverAlert && <Tag icon={<WarningOutlined />} color="error" style={{ margin: 0 }}>{alertCount} 条告警</Tag>}
          {status === 'offline' && <Tag icon={<DisconnectOutlined />} style={{ margin: 0 }}>当前离线</Tag>}
          <Tag icon={<ClockCircleOutlined />} style={{ margin: 0 }}>最近上报 {fmtAt(cd?.last_report_at)}</Tag>
        </Space>
      </div>

      <div style={{ display: 'grid', gap: 10 }}>
        {issues.map((issue: any) => (
          <div key={issue.key} style={{ padding: '12px 14px', borderRadius: 14, background: 'rgba(15,23,42,0.55)', border: '1px solid rgba(148,163,184,0.12)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
              <Space size={[6, 6]} wrap>
                <Tag color={issue.severity_color || 'default'} style={{ margin: 0 }}>{issue.severity_label || '告警'}</Tag>
                <Tag style={{ margin: 0 }}>{issue.module_label || '设备状态'}</Tag>
                {issue.code && <Tag style={{ margin: 0 }}>{issue.code}</Tag>}
              </Space>
              {issue.wiki_url && (
                <Link href={issue.wiki_url} target="_blank" style={{ color: '#7dd3fc', fontSize: 12 }}>
                  处理文档
                </Link>
              )}
            </div>
            <Text strong style={{ display: 'block', color: '#f8fafc', marginBottom: 6 }}>
              {issue.message}
            </Text>
            <Text style={{ color: '#cbd5e1', fontSize: 12 }}>
              建议处理：{issue.recommended_action || '先到设备详情或机身面板核对当前报码与状态，再执行下一步操作。'}
            </Text>
          </div>
        ))}
      </div>
    </div>
  );
});

export default function DevicesMonitor() {
  const navigate = useNavigate();
  const attentionSectionRef = useRef<HTMLDivElement | null>(null);
  const statsSectionRef = useRef<HTMLDivElement | null>(null);
  const topModelsSectionRef = useRef<HTMLDivElement | null>(null);
  const matrixSectionRef = useRef<HTMLDivElement | null>(null);
  const sectionRefMap = useRef<Record<string, React.RefObject<HTMLDivElement | null>>>({
    attention: attentionSectionRef,
    topModels: topModelsSectionRef,
    matrix: matrixSectionRef,
  });
  const [machines, setMachines] = useState<any[]>([]);
  const [attentionMachines, setAttentionMachines] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [account, setAccount] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [lastRefreshAt, setLastRefreshAt] = useState<string | null>(null);
  const [analyticsPreset, setAnalyticsPreset] = useState<AnalyticsPreset>('today');
  const [analyticsRange, setAnalyticsRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>(() => getPresetRange('today'));
  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<string | undefined>();
  const [modelFilter, setModelFilter] = useState<string | undefined>();
  const [alertOnly, setAlertOnly] = useState(false);
  const [attentionStatusFilter, setAttentionStatusFilter] = useState<string | undefined>();
  const [attentionAlertOnly, setAttentionAlertOnly] = useState(false);
  const [pendingJumpTarget, setPendingJumpTarget] = useState<'attention' | 'topModels' | 'matrix' | null>(null);
  const [issueNowMs, setIssueNowMs] = useState(() => Date.now());
  const [statsPanelHeight, setStatsPanelHeight] = useState(0);
  const [alertVoiceMode, setAlertVoiceMode] = useState<AlertVoiceMode>(() => loadAlertVoiceMode());
  const [isPageActive, setIsPageActive] = useState(() => (
    typeof document === 'undefined'
      ? true
      : document.visibilityState === 'visible' && window.document.hasFocus()
  ));
  const supportsSpeechAlert = typeof window !== 'undefined'
    && 'speechSynthesis' in window
    && 'SpeechSynthesisUtterance' in window;

  const deferredKeyword = useDeferredValue(keyword.trim());

  const fetchBoard = useCallback(async (options?: { silent?: boolean }) => {
    const silent = !!options?.silent;
    if (!silent) setLoading(true);
    try {
      const r: any = await devicesApi.monitorBoard({ attention_limit: 12 });
      const payload = r.data || {};
      startTransition(() => {
        setMachines(prev => mergeMachineList(prev, payload.machines || []));
        setAttentionMachines(payload.attention_machines || []);
        setAccount(payload.account || null);
      });
      setLastRefreshAt(payload.refreshed_at || new Date().toISOString());
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const fetchAnalytics = useCallback(async () => {
    const r: any = await devicesApi.analytics(buildAnalyticsParams(analyticsRange));
    startTransition(() => setAnalytics(r.data || null));
  }, [analyticsRange]);

  useEffect(() => {
    fetchBoard();
  }, [fetchBoard]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  useEffect(() => {
    const syncPageActive = () => {
      setIsPageActive(document.visibilityState === 'visible' && window.document.hasFocus());
    };

    document.addEventListener('visibilitychange', syncPageActive);
    window.addEventListener('focus', syncPageActive);
    window.addEventListener('blur', syncPageActive);
    return () => {
      document.removeEventListener('visibilitychange', syncPageActive);
      window.removeEventListener('focus', syncPageActive);
      window.removeEventListener('blur', syncPageActive);
    };
  }, []);

  useEffect(() => {
    persistAlertVoiceMode(alertVoiceMode);
    if (alertVoiceMode === 'off' && supportsSpeechAlert) {
      window.speechSynthesis.cancel();
    }
  }, [alertVoiceMode, supportsSpeechAlert]);

  useEffect(() => () => {
    if (supportsSpeechAlert) {
      window.speechSynthesis.cancel();
    }
  }, [supportsSpeechAlert]);

  useEffect(() => {
    const node = statsSectionRef.current;
    if (!node) return;

    const syncHeight = () => {
      const nextHeight = Math.ceil(node.getBoundingClientRect().height);
      setStatsPanelHeight(prev => (Math.abs(prev - nextHeight) <= 1 ? prev : nextHeight));
    };

    syncHeight();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', syncHeight);
      return () => window.removeEventListener('resize', syncHeight);
    }

    const observer = new ResizeObserver(() => syncHeight());
    observer.observe(node);
    window.addEventListener('resize', syncHeight);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', syncHeight);
    };
  }, [analytics, account]);

  useEffect(() => {
    if (!isPageActive) return;
    const timer = window.setInterval(() => {
      fetchBoard({ silent: true });
    }, BOARD_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [fetchBoard, isPageActive]);

  useEffect(() => {
    if (!isPageActive) return;
    const timer = window.setInterval(() => {
      fetchAnalytics();
    }, BOARD_ANALYTICS_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [fetchAnalytics, isPageActive]);

  useEffect(() => {
    if (!isPageActive) return;
    const timer = window.setInterval(() => {
      setIssueNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPageActive]);

  const statusWeight: Record<string, number> = {
    printing: 0,
    error: 1,
    paused: 2,
    scheduled: 3,
    online: 4,
    idle: 5,
    maintenance: 6,
    offline: 7,
  };

  const sortedMachines = useMemo(() => [...machines].sort((left, right) => {
    const leftStatus = getDisplayStatus(left);
    const rightStatus = getDisplayStatus(right);
    const wl = statusWeight[leftStatus] ?? 99;
    const wr = statusWeight[rightStatus] ?? 99;
    if (wl !== wr) return wl - wr;
    if (leftStatus === 'printing' && rightStatus === 'printing') {
      const remainingDelta = getRemainingMinutesSortValue(left) - getRemainingMinutesSortValue(right);
      if (remainingDelta !== 0) return remainingDelta;
      const progressDelta = Number(right?.cloud_data?.progress || 0) - Number(left?.cloud_data?.progress || 0);
      if (progressDelta !== 0) return progressDelta;
    }
    const alertDelta = getAlertCount(right.cloud_data) - getAlertCount(left.cloud_data);
    if (alertDelta !== 0) return alertDelta;
    return String(left.name || left.code || '').localeCompare(String(right.name || right.code || ''), 'zh-CN');
  }), [machines]);

  const sortedAttentionMachines = useMemo(() => [...attentionMachines].sort((left, right) => (
    getAttentionMachinePriority(left) - getAttentionMachinePriority(right)
  )), [attentionMachines]);

  const filteredAttentionMachines = useMemo(() => sortedAttentionMachines.filter(machine => {
    const status = machine?.monitor_status || getDisplayStatus(machine);
    if (status === 'offline') return false;
    if (attentionStatusFilter && status !== attentionStatusFilter) return false;
    if (attentionAlertOnly && getAlertCount(machine.cloud_data) <= 0) return false;
    return true;
  }), [attentionAlertOnly, attentionStatusFilter, sortedAttentionMachines]);

  const counts = useMemo(() => ({
    total: machines.length,
    printing: machines.filter(machine => getDisplayStatus(machine) === 'printing').length,
    paused: machines.filter(machine => getDisplayStatus(machine) === 'paused').length,
    error: machines.filter(machine => getDisplayStatus(machine) === 'error').length,
    offline: machines.filter(machine => getDisplayStatus(machine) === 'offline').length,
    alerts: machines.filter(machine => getAlertCount(machine.cloud_data) > 0).length,
  }), [machines]);

  const modelOptions = useMemo(() => Array.from(new Set(
    machines.map(machine => getMachineModelLabel(machine)).filter(Boolean)
  ))
    .sort((left, right) => String(left).localeCompare(String(right), 'zh-CN'))
    .map(item => ({ label: item, value: item })), [machines]);

  const filteredMachines = useMemo(() => {
    const loweredKeyword = deferredKeyword.toLowerCase();
    return sortedMachines.filter(machine => {
      const status = getDisplayStatus(machine);
      if (statusFilter && status !== statusFilter) return false;
      if (modelFilter && getMachineModelLabel(machine) !== modelFilter) return false;
      if (alertOnly && getAlertCount(machine.cloud_data) <= 0) return false;

      if (!loweredKeyword) return true;
      const haystack = [
        machine.name,
        machine.code,
        getMachineModelLabel(machine),
        machine.cloud_data?.task_name,
        machine.cloud_data?.print_file,
        machine.current_task?.model_name,
        machine.current_task?.product_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return haystack.includes(loweredKeyword);
    });
  }, [alertOnly, deferredKeyword, modelFilter, sortedMachines, statusFilter]);

  const overview = analytics?.overview || {};
  const allModelStats = Array.isArray(analytics?.top_models) ? analytics.top_models : [];
  const topModels = allModelStats.slice(0, 10);
  const shiftUtilization = Array.isArray(analytics?.shift_utilization) ? analytics.shift_utilization : [];
  const issueLogs = Array.isArray(analytics?.issue_logs) ? analytics.issue_logs : [];
  const issueOverview = analytics?.issue_overview || {};
  const rangeStart = analytics?.range_start ? dayjs(analytics.range_start) : analyticsRange[0];
  const rangeEnd = analytics?.range_end ? dayjs(analytics.range_end) : analyticsRange[1];
  const rangeLabel = `${rangeStart.format('MM-DD HH:mm')} - ${rangeEnd.format('MM-DD HH:mm')}`;
  const activeFilterCount = Number(!!deferredKeyword) + Number(!!statusFilter) + Number(!!modelFilter) + Number(alertOnly);
  const sortedIssueLogs = useMemo(() => [...issueLogs].sort((left, right) => {
    const openDelta = Number(Boolean(right?.is_open)) - Number(Boolean(left?.is_open));
    if (openDelta !== 0) return openDelta;
    const leftDuration = getIssueDurationMinutes(left, issueNowMs) ?? 0;
    const rightDuration = getIssueDurationMinutes(right, issueNowMs) ?? 0;
    if (rightDuration !== leftDuration) return rightDuration - leftDuration;
    const severityDelta = getIssueSeverityRank(left?.severity_label) - getIssueSeverityRank(right?.severity_label);
    if (severityDelta !== 0) return severityDelta;
    const leftTime = dayjs(left?.is_open ? left?.started_at : (left?.ended_at || left?.started_at)).valueOf() || 0;
    const rightTime = dayjs(right?.is_open ? right?.started_at : (right?.ended_at || right?.started_at)).valueOf() || 0;
    if (rightTime !== leftTime) return rightTime - leftTime;
    return String(left?.machine_name || left?.machine_code || '').localeCompare(String(right?.machine_name || right?.machine_code || ''), 'zh-CN');
  }), [issueLogs, issueNowMs]);

  useEffect(() => {
    if (!pendingJumpTarget) return;
    const ref = sectionRefMap.current[pendingJumpTarget];
    const timer = window.setTimeout(() => {
      ref?.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setPendingJumpTarget(null);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [
    pendingJumpTarget,
    filteredMachines.length,
    filteredAttentionMachines.length,
    topModels.length,
    statusFilter,
    modelFilter,
    alertOnly,
    attentionStatusFilter,
    attentionAlertOnly,
    deferredKeyword,
  ]);

  const focusMatrix = useCallback((next: { status?: string; alertOnly?: boolean } = {}) => {
    setKeyword('');
    setModelFilter(undefined);
    setStatusFilter(next.status);
    setAlertOnly(!!next.alertOnly);
    setAttentionStatusFilter(undefined);
    setAttentionAlertOnly(false);
    setPendingJumpTarget('matrix');
  }, []);

  const focusAttention = useCallback((next: { status?: string; alertOnly?: boolean } = {}) => {
    setKeyword('');
    setModelFilter(undefined);
    setStatusFilter(next.status);
    setAlertOnly(!!next.alertOnly);
    setAttentionStatusFilter(next.status);
    setAttentionAlertOnly(!!next.alertOnly);
    setPendingJumpTarget('attention');
  }, []);

  if (loading && machines.length === 0) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'radial-gradient(circle at top, #0f3b63 0%, #07111f 48%, #030712 100%)' }}>
        <Spin size="large" />
      </div>
    );
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'radial-gradient(circle at top, #0f3b63 0%, #07111f 46%, #030712 100%)',
        padding: '24px 24px 40px',
        color: '#e2e8f0',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, marginBottom: 22, flexWrap: 'wrap' }}>
        <div>
          <Space size={12} wrap>
            <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/devices')}>
              返回设备页
            </Button>
            <Tag color={isPageActive ? 'success' : 'default'} style={{ margin: 0 }}>
              {isPageActive ? '大屏自动刷新中' : '大屏已暂停刷新'}
            </Tag>
            {account?.realtime && (
              <Tag color={account.realtime.connected ? 'processing' : 'default'} style={{ margin: 0 }}>
                MQTT {account.realtime.connected ? '已连接' : '未连接'}
              </Tag>
            )}
          </Space>
          <Title level={2} style={{ color: '#f8fafc', margin: '14px 0 6px' }}>
            设备监控大屏
          </Title>
          <Text style={{ color: '#94a3b8' }}>
            最近刷新 {lastRefreshAt ? dayjs(lastRefreshAt).fromNow() : '刚刚'}，统计窗口 {rangeLabel}
          </Text>
        </div>
        <Space>
          <Space size={8}>
            <Text style={{ color: '#94a3b8', fontSize: 12 }}>语音播报</Text>
            <Select
              value={alertVoiceMode}
              options={ALERT_VOICE_OPTIONS}
              onChange={(value: AlertVoiceMode) => setAlertVoiceMode(value)}
              disabled={!supportsSpeechAlert}
              style={{ width: 156 }}
            />
          </Space>
          <Button icon={<ReloadOutlined />} onClick={() => Promise.all([fetchBoard(), fetchAnalytics()])}>
            立即刷新
          </Button>
        </Space>
      </div>

      <Row gutter={[16, 16]} align="top" style={{ marginBottom: 18 }}>
        {[
          {
            title: '设备总数',
            value: counts.total,
            color: '#f8fafc',
            subtitle: '点击跳到设备矩阵',
            onClick: () => focusMatrix({ status: undefined, alertOnly: false }),
          },
          {
            title: '打印中',
            value: counts.printing,
            color: '#60a5fa',
            subtitle: '默认按快打完优先',
            onClick: () => focusMatrix({ status: 'printing', alertOnly: false }),
          },
          {
            title: '已暂停',
            value: counts.paused,
            color: '#f59e0b',
            subtitle: '等待人工判断是否继续',
            onClick: () => focusMatrix({ status: 'paused', alertOnly: false }),
          },
          {
            title: '故障设备',
            value: counts.error,
            color: '#f43f5e',
            subtitle: '状态已进入 error',
            onClick: () => focusMatrix({ status: 'error', alertOnly: false }),
          },
          {
            title: '告警设备',
            value: counts.alerts,
            color: '#fb7185',
            subtitle: '收到 HMS / 打印错误',
            onClick: () => focusMatrix({ status: undefined, alertOnly: true }),
          },
          {
            title: '离线',
            value: counts.offline,
            color: '#94a3b8',
            subtitle: '去设备矩阵里排查',
            onClick: () => focusMatrix({ status: 'offline', alertOnly: false }),
          },
          {
            title: '窗口打印次数',
            value: overview.print_runs ?? 0,
            color: '#2dd4bf',
            subtitle: '点击跳到高频图纸',
            onClick: () => setPendingJumpTarget('topModels'),
          },
        ].map(item => (
          <Col key={item.title} xs={12} md={8} xl={Math.max(3, Math.floor(24 / 7))}>
            <ClickableStatCard {...item} />
          </Col>
        ))}
      </Row>

      <div ref={attentionSectionRef} style={{ ...panelStyle, padding: 18, marginBottom: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
          <div>
            <Title level={4} style={{ color: '#f8fafc', margin: 0 }}>
              需关注设备 / 处理中心
            </Title>
            <Text style={{ color: '#94a3b8', fontSize: 12 }}>
              这里聚合 HMS / 打印错误，以及已暂停、故障这类需要值班处理的设备
            </Text>
          </div>
          <Tag color={filteredAttentionMachines.length > 0 ? 'error' : 'default'} style={{ margin: 0 }}>
            {filteredAttentionMachines.length} 台待关注
          </Tag>
        </div>

        <Text style={{ color: '#94a3b8', display: 'block', marginBottom: 12 }}>
          说明：`故障设备` 指当前状态已经判定为 `error`；`告警设备` 指收到了 HMS 或打印错误报码，不一定已经停机。
        </Text>

        {filteredAttentionMachines.length > 0 ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
            {filteredAttentionMachines.map(machine => (
              <AttentionMachineCard key={machine.id} machine={machine} />
            ))}
          </div>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span style={{ color: '#94a3b8' }}>当前筛选条件下没有待关注设备</span>} />
        )}
      </div>

      <Row gutter={[16, 16]} style={{ marginBottom: 18 }}>
        <Col xs={24} xl={8}>
          <div ref={statsSectionRef} style={{ ...panelStyle, padding: 18, minHeight: 300 }}>
            <Title level={4} style={{ color: '#f8fafc', marginTop: 0, marginBottom: 14 }}>
              统计窗口
            </Title>

            <div style={{ display: 'grid', gap: 12, marginBottom: 14 }}>
              <div>
                <Text style={{ display: 'block', color: '#94a3b8', fontSize: 12, marginBottom: 6 }}>快速范围</Text>
                <Select
                  value={analyticsPreset}
                  options={ANALYTICS_PRESET_OPTIONS}
                  onChange={(value: AnalyticsPreset) => {
                    setAnalyticsPreset(value);
                    if (value !== 'custom') {
                      setAnalyticsRange(getPresetRange(value));
                    }
                  }}
                  style={{ width: '100%' }}
                />
              </div>

              <div>
                <Text style={{ display: 'block', color: '#94a3b8', fontSize: 12, marginBottom: 6 }}>精确到时间段</Text>
                <RangePicker
                  showTime={{ format: 'HH:mm' }}
                  format="MM-DD HH:mm"
                  value={analyticsRange}
                  allowClear={false}
                  onChange={(value: any) => {
                    if (!value || !value[0] || !value[1]) return;
                    setAnalyticsPreset('custom');
                    setAnalyticsRange([value[0], value[1]]);
                  }}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gap: 10 }}>
              {[
                { label: '工作时长', value: fmtMinutesSpan(overview.work_minutes) },
                { label: '空闲时长', value: fmtMinutesSpan(overview.idle_minutes) },
                { label: '日志覆盖率', value: fmtRatio(overview.coverage_ratio) },
                { label: 'MQTT 最近消息', value: account?.realtime?.last_message_at ? dayjs(account.realtime.last_message_at).fromNow() : '--' },
              ].map(item => (
                <div key={item.label} style={{ padding: '12px 14px', background: 'rgba(15,23,42,0.48)', borderRadius: 14 }}>
                  <Text style={{ color: '#94a3b8', fontSize: 12 }}>{item.label}</Text>
                  <div style={{ color: '#f8fafc', fontSize: 20, fontWeight: 700, marginTop: 2 }}>{item.value}</div>
                </div>
              ))}
            </div>

          </div>
        </Col>

        <Col xs={24} xl={8}>
          <div
            ref={topModelsSectionRef}
            style={{
              ...panelStyle,
              padding: 18,
              height: statsPanelHeight > 0 ? statsPanelHeight : undefined,
              minHeight: statsPanelHeight > 0 ? statsPanelHeight : 300,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 14, alignItems: 'center' }}>
              <div>
                <Title level={4} style={{ color: '#f8fafc', margin: 0 }}>
                  图纸热度
                </Title>
                <Text style={{ color: '#94a3b8', fontSize: 12 }}>
                  当前统计窗口内打印次数最多的图纸
                </Text>
              </div>
              <Tag style={{ margin: 0 }}>前 {topModels.length} 个</Tag>
            </div>

            {topModels.length > 0 ? (
              <div
                style={{
                  overflowY: 'auto',
                  overflowX: 'hidden',
                  paddingRight: 4,
                  maxHeight: Math.max((statsPanelHeight || 300) - 92, 180),
                }}
              >
                {topModels.map((item: any, index: number) => {
                  const fileInfo = splitTopModelLabel(item.label);
                  return (
                    <div
                      key={item.label}
                      style={{
                        padding: '10px 12px',
                        marginBottom: index === topModels.length - 1 ? 0 : 8,
                        borderRadius: 14,
                        background: 'rgba(15,23,42,0.48)',
                        border: '1px solid rgba(148,163,184,0.12)',
                        overflow: 'hidden',
                        flexShrink: 0,
                      }}
                    >
                      <div style={{ display: 'grid', gridTemplateColumns: '30px minmax(0, 1fr) auto', gap: 10, alignItems: 'start' }}>
                        <div
                          style={{
                            width: 30,
                            height: 30,
                            borderRadius: 999,
                            background: index < 3 ? 'rgba(59,130,246,0.18)' : 'rgba(148,163,184,0.12)',
                            color: '#e2e8f0',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          {index + 1}
                        </div>

                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <Tooltip title={item.label}>
                              <Text
                                strong
                                style={{
                                  color: '#e2e8f0',
                                  fontSize: 13,
                                  minWidth: 0,
                                  flex: 1,
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                              >
                                {fileInfo.title}
                              </Text>
                            </Tooltip>
                            {fileInfo.extension && (
                              <Tag
                                style={{
                                  margin: 0,
                                  color: '#94a3b8',
                                  borderColor: 'rgba(148,163,184,0.18)',
                                  background: 'rgba(15,23,42,0.62)',
                                  flex: '0 0 auto',
                                }}
                              >
                                {fileInfo.extension}
                              </Tag>
                            )}
                          </div>

                          <Text style={{ color: '#94a3b8', fontSize: 12 }}>
                            最近打印 {fmtAt(item.last_print_at)}
                          </Text>
                        </div>

                        <div
                          style={{
                            minWidth: 72,
                            padding: '5px 8px',
                            borderRadius: 10,
                            background: 'rgba(30,41,59,0.56)',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                            textAlign: 'center',
                            alignSelf: 'start',
                          }}
                        >
                          <Text style={{ display: 'block', color: '#94a3b8', fontSize: 10, lineHeight: 1.1 }}>
                            打印次数
                          </Text>
                          <Text strong style={{ color: '#60a5fa', fontSize: 14, lineHeight: 1.05 }}>
                            {item.print_runs}
                          </Text>
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 8 }}>
                        <div style={{ padding: '7px 10px', borderRadius: 12, background: 'rgba(8,20,38,0.48)' }}>
                          <Text style={{ display: 'block', color: '#94a3b8', fontSize: 11 }}>
                            累计时长
                          </Text>
                          <Text style={{ color: '#e2e8f0', fontSize: 12 }}>
                            {fmtMinutesSpan(item.total_minutes)}
                          </Text>
                        </div>
                        <div style={{ padding: '7px 10px', borderRadius: 12, background: 'rgba(8,20,38,0.48)' }}>
                          <Text style={{ display: 'block', color: '#94a3b8', fontSize: 11 }}>
                            涉及机器
                          </Text>
                          <Text style={{ color: '#e2e8f0', fontSize: 12 }}>
                            {item.machine_count || '--'} 台
                          </Text>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span style={{ color: '#94a3b8' }}>当前统计窗口还没有累计到高频图纸</span>} />
            )}
          </div>
        </Col>

        <Col xs={24} xl={8}>
          <div style={{ ...panelStyle, padding: 18, minHeight: 300 }}>
            <Title level={4} style={{ color: '#f8fafc', marginTop: 0, marginBottom: 14 }}>
              班次利用率
            </Title>
            {shiftUtilization.length > 0 ? (
              <div style={{ display: 'grid', gap: 14 }}>
                {shiftUtilization.map((item: any) => (
                  <div key={item.key}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <Text strong style={{ color: '#e2e8f0' }}>{item.label}</Text>
                      <Text style={{ color: '#94a3b8' }}>{fmtRatio(item.utilization_ratio)}</Text>
                    </div>
                    <Progress percent={Math.round(item.utilization_ratio || 0)} showInfo={false} strokeColor="#38bdf8" trailColor="rgba(148,163,184,0.14)" />
                    <div style={{ marginTop: 6, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={{ color: '#94a3b8', fontSize: 12 }}>工作 {fmtMinutesSpan(item.work_minutes)}</Text>
                      <Text style={{ color: '#94a3b8', fontSize: 12 }}>覆盖 {fmtRatio(item.coverage_ratio)}</Text>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span style={{ color: '#94a3b8' }}>班次利用率还在累计</span>} />
            )}

            <Space size={[8, 8]} wrap style={{ marginTop: 16 }}>
              <Tag icon={<WifiOutlined />} color={account?.realtime?.connected ? 'processing' : 'default'} style={{ margin: 0 }}>
                {account?.realtime?.connected ? '云 MQTT 在线' : '云 MQTT 断开'}
              </Tag>
              <Tag icon={<PrinterOutlined />} color="blue" style={{ margin: 0 }}>
                有实时明细 {machines.filter(machine => hasCloudRealtimeDetails(machine.cloud_data)).length} 台
              </Tag>
            </Space>
          </div>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginBottom: 18 }}>
        <Col xs={24} xl={24}>
          <div style={{ ...panelStyle, padding: 18, minHeight: 320 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <div>
                <Title level={4} style={{ color: '#f8fafc', margin: 0 }}>
                  问题处理日志
                </Title>
                <Text style={{ color: '#94a3b8', fontSize: 12 }}>
                  未恢复问题会持续保留；已恢复记录按当前时间窗口统计处理耗时
                </Text>
              </div>
              <Space size={[8, 8]} wrap>
                <Tag color="error" style={{ margin: 0 }}>故障 {issueOverview.error || 0}</Tag>
                <Tag color="warning" style={{ margin: 0 }}>暂停 {issueOverview.paused || 0}</Tag>
                <Tag style={{ margin: 0 }}>处理中 {issueOverview.open || 0}</Tag>
              </Space>
            </div>

            {sortedIssueLogs.length > 0 ? (
              <div style={{ display: 'grid', gap: 10, maxHeight: 360, overflow: 'auto', paddingRight: 4 }}>
                {sortedIssueLogs.map((item: any) => {
                  const dynamicDuration = getIssueDurationMinutes(item, issueNowMs);
                  const urgentRank = getIssueSeverityRank(item.severity_label);
                  const urgentBorder = item.is_open
                    ? (urgentRank <= 1 ? 'rgba(244,63,94,0.5)' : 'rgba(245,158,11,0.38)')
                    : 'rgba(148,163,184,0.12)';
                  const urgentGlow = item.is_open
                    ? (urgentRank <= 1 ? '0 0 0 1px rgba(244,63,94,0.12), 0 14px 28px rgba(127,29,29,0.18)' : '0 0 0 1px rgba(245,158,11,0.12), 0 14px 28px rgba(120,53,15,0.14)')
                    : 'none';
                  return (
                  <div
                    key={item.id}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 14,
                      background: item.is_open
                        ? 'linear-gradient(180deg, rgba(30,41,59,0.72), rgba(15,23,42,0.54))'
                        : 'rgba(15,23,42,0.48)',
                      border: `1px solid ${urgentBorder}`,
                      boxShadow: urgentGlow,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 0 }}>
                        <Text strong style={{ display: 'block', color: '#f8fafc' }}>
                          {item.machine_name || item.machine_code}
                        </Text>
                        <Text style={{ color: '#94a3b8', fontSize: 12 }}>
                          {item.machine_code}
                        </Text>
                      </div>
                      <Space size={[6, 6]} wrap>
                        {item.severity_label && (
                          <Tag color={item.severity_color || 'default'} style={{ margin: 0 }}>
                            {item.severity_label}
                          </Tag>
                        )}
                        <Tag color={getIssueStatusColor(item.issue_status)} style={{ margin: 0 }}>
                          {getIssueStatusLabel(item.issue_status)}
                        </Tag>
                        <Tag color={item.is_open ? 'processing' : getIssueStatusColor(item.resolved_status)} style={{ margin: 0 }}>
                          {item.is_open ? '处理中' : `恢复到 ${getIssueStatusLabel(item.resolved_status)}`}
                        </Tag>
                        {item.is_open && (
                          <Tag color={urgentRank <= 1 ? 'error' : 'warning'} style={{ margin: 0 }}>
                            需尽快处理
                          </Tag>
                        )}
                      </Space>
                    </div>

                    <Text style={{ display: 'block', color: '#cbd5e1', fontSize: 12, marginTop: 8 }} ellipsis={{ tooltip: item.print_file || item.task_name || '当前无文件' }}>
                      {item.print_file || item.task_name || '当前无文件'}
                    </Text>

                    <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                      <Text style={{ color: '#94a3b8', fontSize: 12 }}>
                        开始 {fmtDateTime(item.started_at)}
                      </Text>
                      <Text style={{ color: '#94a3b8', fontSize: 12 }}>
                        {item.is_open ? '持续中' : `结束 ${fmtDateTime(item.ended_at)}`}
                      </Text>
                      <Text style={{ color: item.is_open ? '#fda4af' : '#f8fafc', fontSize: 12, fontWeight: 700 }}>
                        {item.is_open ? '已持续 ' : '处理耗时 '}{item.is_open ? fmtLiveDuration(dynamicDuration) : fmtMinutesSpan(dynamicDuration)}
                      </Text>
                    </div>
                  </div>
                )})}
              </div>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span style={{ color: '#94a3b8' }}>当前没有未恢复问题，所选时间段内也没有恢复记录</span>} />
            )}
          </div>
        </Col>
      </Row>

      <div ref={matrixSectionRef} style={{ ...panelStyle, padding: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
          <div>
            <Title level={4} style={{ color: '#f8fafc', margin: 0 }}>
              设备矩阵
            </Title>
            <Text style={{ color: '#94a3b8', fontSize: 12 }}>
              支持按状态、机型、关键词和告警筛选，减少一次性扫全场的负担
            </Text>
          </div>
          <Space size={[8, 8]} wrap>
            <Tag color="processing" style={{ margin: 0 }}>打印 {counts.printing}</Tag>
            <Tag color="warning" style={{ margin: 0 }}>暂停 {counts.paused}</Tag>
            <Tag color="error" style={{ margin: 0 }}>故障 {counts.error}</Tag>
            <Tag style={{ margin: 0 }}>离线 {counts.offline}</Tag>
            {activeFilterCount > 0 && <Tag color="cyan" style={{ margin: 0 }}>已筛选 {activeFilterCount} 项</Tag>}
          </Space>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <Input
            allowClear
            value={keyword}
            onChange={event => setKeyword(event.target.value)}
            prefix={<SearchOutlined />}
            placeholder="搜索设备名、编号、图纸文件"
            style={{ width: 280 }}
          />
          <Select
            allowClear
            value={statusFilter}
            onChange={value => setStatusFilter(value)}
            placeholder="状态筛选"
            style={{ width: 150 }}
            options={Object.entries(STATUS_META).map(([value, meta]) => ({ value, label: meta.label }))}
          />
          <Select
            allowClear
            value={modelFilter}
            onChange={value => setModelFilter(value)}
            placeholder="机型筛选"
            style={{ minWidth: 180 }}
            options={modelOptions}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px', borderRadius: 12, background: 'rgba(15,23,42,0.48)' }}>
            <Switch checked={alertOnly} onChange={setAlertOnly} />
            <Text style={{ color: '#cbd5e1', fontSize: 12 }}>仅看有告警设备</Text>
          </div>
          <Button
            onClick={() => {
              setKeyword('');
              setStatusFilter(undefined);
              setModelFilter(undefined);
              setAlertOnly(false);
            }}
          >
            重置筛选
          </Button>
        </div>

        <Text style={{ color: '#94a3b8', display: 'block', marginBottom: 14 }}>
          当前显示 {filteredMachines.length} / {machines.length} 台设备
        </Text>

        {filteredMachines.length > 0 ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            {filteredMachines.map(machine => (
              <MonitorMachineTile key={machine.id} machine={machine} />
            ))}
          </div>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span style={{ color: '#94a3b8' }}>当前筛选条件下没有设备</span>} />
        )}
      </div>
    </div>
  );
}
