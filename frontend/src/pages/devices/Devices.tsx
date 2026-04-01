/**
 * 设备管理 —— 打印机舰队
 * 账号接入：验证码登录、浏览器登录、手动粘贴 Token
 */
import React, { useState, useEffect, useCallback, useRef, useMemo, startTransition, memo } from 'react';
import {
  Row, Col, Card, Button, Space, Modal, Form, Input, Select, Popconfirm,
  message, Progress, Typography, Statistic, Tag, Alert, Tabs, Steps,
  Drawer, Descriptions, Empty, Tooltip, DatePicker, Pagination, List,
} from 'antd';
import {
  PlusOutlined, EditOutlined, DeleteOutlined, ReloadOutlined,
  PrinterOutlined, CheckCircleFilled, ExclamationCircleFilled,
  PauseCircleFilled, MinusCircleFilled, SettingOutlined,
  SyncOutlined, UserOutlined, DisconnectOutlined, ClockCircleOutlined,
  LinkOutlined, KeyOutlined, CheckOutlined, GlobalOutlined,
  MobileOutlined, EyeOutlined, BulbOutlined, StopOutlined,
  CaretRightOutlined, ThunderboltOutlined, VideoCameraOutlined,
  WarningOutlined, WifiOutlined, FundProjectionScreenOutlined,
} from '@ant-design/icons';
import { devicesApi } from '../../api';
import { useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

const { Text, Paragraph } = Typography;
const { RangePicker } = DatePicker;
const machineTypes = ['FDM', 'SLA', 'SLS', 'SLM', 'DLP', 'MJF', 'Polyjet'];
const LOCAL_REFRESH_MS = 10000;
const ACCOUNT_REFRESH_MS = 60000;
const ANALYTICS_REFRESH_MS = 120000;
const CLOUD_SYNC_CONNECTED_MS = 10 * 60 * 1000;
const CLOUD_SYNC_FALLBACK_MS = 5 * 60 * 1000;
const ACTION_REFRESH_STEPS_MS = [1200, 3000, 5000, 8000, 12000];
const ANALYTICS_DAY_OPTIONS = [
  { value: 7, label: '近 7 天' },
  { value: 30, label: '近 30 天' },
  { value: 90, label: '近 90 天' },
];
const DEVICE_PAGE_SIZE_OPTIONS = [24, 48, 96];

const STATUS: Record<string, { label: string; icon: React.ReactNode; color: string }> = {
  online:      { label: '在线',   icon: <CheckCircleFilled />,      color: '#13c2c2' },
  idle:        { label: '空闲',   icon: <CheckCircleFilled />,      color: '#52c41a' },
  printing:    { label: '打印中', icon: <PrinterOutlined />,         color: '#1677ff' },
  paused:      { label: '已暂停', icon: <PauseCircleFilled />,       color: '#fa8c16' },
  scheduled:   { label: '已排产', icon: <ClockCircleOutlined />,     color: '#722ed1' },
  maintenance: { label: '维护中', icon: <SettingOutlined />,         color: '#fa8c16' },
  error:       { label: '故障',   icon: <ExclamationCircleFilled />, color: '#ff4d4f' },
  offline:     { label: '离线',   icon: <MinusCircleFilled />,       color: '#bfbfbf' },
};
const SPEED_OPTIONS = [
  { value: 1, label: '静音' },
  { value: 2, label: '标准' },
  { value: 3, label: '运动' },
  { value: 4, label: '狂飙' },
];
const TREND_COLORS = {
  work: '#1677ff',
  idle: '#52c41a',
  paused: '#faad14',
  error: '#ff4d4f',
};

function fmtTemp(v?: number | null) { return v != null ? `${Math.round(v)}°` : null; }
function fmtTime(secs?: number | null) {
  if (!secs) return null;
  const s = secs > 1440 ? secs : secs * 60;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
function fmtAt(v?: string | null) {
  if (!v) return null;
  const d = dayjs(v);
  return d.isValid() ? d.format('MM-DD HH:mm') : v;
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
function fmtRatio(v?: number | null) {
  if (v == null || !Number.isFinite(v)) return '--';
  return `${Math.round(v)}%`;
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
    cd.start_time,
    cd.last_report_at,
  ].some(hasValue);
}
function toFiniteNumber(v: any) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(typeof v === 'string' ? String(v).replace(/[^\d.-]/g, '') : v);
  return Number.isFinite(n) ? n : null;
}
function fmtPercent(v?: number | null) {
  return v != null ? `${Math.round(v)}%` : null;
}
function fmtDbm(v?: number | null) {
  return v != null ? `${Math.round(v)} dBm` : null;
}
function getSpeedLabel(level?: number | null, fallback?: string | null) {
  const match = SPEED_OPTIONS.find(item => item.value === level);
  return match?.label || fallback || null;
}
function fanToPercent(v?: number | null) {
  if (v == null) return null;
  return `${Math.round((Math.max(0, Math.min(15, v)) / 15) * 100)}%`;
}
function getAlertCount(cd?: any) {
  if (toFiniteNumber(cd?.alert_count) != null) return Number(cd.alert_count);
  const hmsCount = Array.isArray(cd?.hms_display) ? cd.hms_display.length : (Array.isArray(cd?.hms) ? cd.hms.length : 0);
  const printErrorCount = cd?.print_error_display ? 1 : (cd?.print_error && Number(cd.print_error) !== 0 ? 1 : 0);
  return hmsCount + printErrorCount;
}
function isChamberLightOn(cd?: any) {
  return Array.isArray(cd?.lights_report) && cd.lights_report.some((item: any) => item?.node === 'chamber_light' && item?.mode === 'on');
}
function isCameraOnline(cd?: any) {
  return String(cd?.ipcam?.ipcam_dev || '') === '1';
}
function getCurrentAmsIndex(cd?: any) {
  const value = String(cd?.ams?.tray_now ?? '').trim();
  if (!value || value === '255') return null;
  if (value === '254') return 254;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function getTargetAmsIndex(cd?: any) {
  const value = String(cd?.ams?.tray_tar ?? '').trim();
  if (!value || value === '255') return null;
  if (value === '254') return 254;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function getAmsSlotLabel(index?: number | null) {
  if (index == null) return null;
  if (index === 254) return '外置料盘';
  return `AMS${Math.floor(index / 4) + 1}-${(index % 4) + 1}`;
}
function normalizeHexColor(value?: string | null) {
  const raw = String(value || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6,8}$/.test(raw)) return null;
  if (raw.length === 8 && raw.slice(6, 8).toUpperCase() === '00') return null;
  return `#${raw.slice(0, 6)}`;
}
function isTrayEmpty(tray?: any) {
  if (!tray) return true;
  const hasType = !!String(tray?.tray_type || '').trim();
  const hasInfo = !!String(tray?.tray_info_idx || '').trim();
  const hasColor = !!normalizeHexColor(tray?.tray_color);
  const hasPalette = Array.isArray(tray?.cols) && tray.cols.some((color: string) => normalizeHexColor(color));
  return !(hasType || hasInfo || hasColor || hasPalette);
}
function getTrayColors(tray?: any) {
  const fromPalette = Array.isArray(tray?.cols)
    ? tray.cols.map((color: string) => normalizeHexColor(color)).filter(Boolean)
    : [];
  if (fromPalette.length > 0) return fromPalette;
  const single = normalizeHexColor(tray?.tray_color);
  return single ? [single] : [];
}
function getTrayGradient(tray?: any) {
  if (isTrayEmpty(tray)) {
    return 'repeating-linear-gradient(135deg, #f5f5f5 0 10px, #fafafa 10px 20px)';
  }
  const colors = getTrayColors(tray);
  if (colors.length === 0) return '#e6f4ff';
  if (colors.length === 1) return colors[0] as string;
  const step = 100 / Math.max(colors.length - 1, 1);
  const stops = colors.map((color: string, index: number) => `${color} ${Math.round(index * step)}%`).join(', ');
  return `linear-gradient(90deg, ${stops})`;
}
function findTrayByGlobalIndex(cd?: any, index?: number | null) {
  if (index == null || !cd) return null;
  if (index === 254) return cd?.vt_tray || null;
  const modules = Array.isArray(cd?.ams?.ams) ? cd.ams.ams : [];
  const moduleIndex = Math.floor(index / 4);
  const trayIndex = index % 4;
  return modules[moduleIndex]?.tray?.[trayIndex] || null;
}
function getTraySummary(cd?: any, index?: number | null) {
  if (index == null) return null;
  const tray = findTrayByGlobalIndex(cd, index);
  return {
    index,
    slotLabel: getAmsSlotLabel(index),
    tray,
    material: tray?.tray_type || (index === 254 ? '外置料盘' : (isTrayEmpty(tray) ? '空槽' : '未识别')),
    profile: tray?.tray_info_idx || null,
    colors: getTrayColors(tray),
    remain: toFiniteNumber(tray?.remain),
  };
}
function getLoadedTraySummaries(cd?: any) {
  const modules = Array.isArray(cd?.ams?.ams) ? cd.ams.ams : [];
  const trays = modules.flatMap((module: any, moduleIndex: number) =>
    (Array.isArray(module?.tray) ? module.tray : [])
      .map((tray: any, trayIndex: number) => ({
        index: (Number.isFinite(Number(module?.id)) ? Number(module.id) : moduleIndex) * 4
          + (Number.isFinite(Number(tray?.id)) ? Number(tray.id) : trayIndex),
        tray,
      }))
  );

  if (cd?.vt_tray && !isTrayEmpty(cd.vt_tray)) {
    trays.push({ index: 254, tray: cd.vt_tray });
  }

  return trays
    .filter((item: any) => !isTrayEmpty(item.tray))
    .map((item: any) => getTraySummary(cd, item.index))
    .filter(Boolean);
}
function formatHmsTime(value?: number | string | null) {
  if (!value && value !== 0) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return fmtAt(new Date((n < 1e12 ? n * 1000 : n)).toISOString());
}
function estimateTaskTelemetry(task?: any) {
  if (!task?.started_at || !task?.estimated_minutes) return null;
  const started = dayjs(task.started_at);
  if (!started.isValid()) return null;
  const totalMinutes = Number(task.estimated_minutes);
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return null;

  const elapsedMinutes = Math.max(dayjs().diff(started, 'minute', true), 0);
  const percent = Math.max(0, Math.min(Math.round((elapsedMinutes / totalMinutes) * 100), 100));
  const remainingMinutes = Math.max(Math.round(totalMinutes - elapsedMinutes), 0);

  return {
    percent,
    remaining: fmtTime(remainingMinutes),
    total: fmtTime(totalMinutes),
  };
}
function cloudStatusColor(v?: string | null) {
  const s = String(v || '').toUpperCase();
  if (!s) return 'default';
  if (s.includes('PAUSE')) return 'warning';
  if (['ERROR', 'FAIL', 'FAILED', 'CANCEL', 'EXCEPTION'].some(t => s.includes(t))) return 'error';
  if (['RUNNING', 'PRINTING', 'SLICING', 'PREPARE', 'HEATING', 'CALIBRAT', 'BED_LEVEL'].some(t => s.includes(t))) return 'processing';
  if (['SUCCESS', 'FINISH', 'FINISHED', 'IDLE', 'ACTIVE'].some(t => s.includes(t))) return 'success';
  return 'default';
}
function cloudStatusLabel(v?: string | null) {
  const s = String(v || '').trim().toUpperCase();
  if (!s) return null;
  const labels: Record<string, string> = {
    ACTIVE: '在线待命',
    IDLE: '空闲',
    SUCCESS: '上次任务完成',
    RUNNING: '打印中',
    PRINTING: '打印中',
    PAUSE: '已暂停',
    PAUSED: '已暂停',
    FAILED: '打印失败',
    ERROR: '设备异常',
    CANCEL: '任务取消',
  };
  return labels[s] || v;
}
function getDisplayStatus(machine: any) {
  const rawStatus = machine.status || 'offline';
  const cloud = machine.cloud_data || {};
  const localTaskStatus = machine.current_task?.status || '';
  const signal = String(cloud.task_status || cloud.print_status || cloud.current_stage || '').toUpperCase();
  const online = cloud.online ?? rawStatus !== 'offline';
  const hasRealtime = hasCloudRealtimeDetails(cloud);
  const isRunningSignal = ['RUNNING', 'PRINTING', 'PREPARE', 'HEAT', 'SLICING'].some(t => signal.includes(t));
  const isPauseSignal = signal.includes('PAUSE');
  const isErrorSignal = ['ERROR', 'FAIL', 'FAILED', 'CANCEL', 'EXCEPTION'].some(t => signal.includes(t));

  if (!online || rawStatus === 'offline') return 'offline';
  if (localTaskStatus === 'printing' || isRunningSignal || rawStatus === 'printing') return 'printing';
  if (isPauseSignal || rawStatus === 'paused') return 'paused';
  if (isErrorSignal || rawStatus === 'error') return 'error';
  if (localTaskStatus === 'assigned') return 'scheduled';
  if (['SUCCESS', 'ACTIVE'].some(t => signal.includes(t)) && !hasRealtime) return 'online';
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

function formatAnalyticsRangeLabel(start?: string | null, end?: string | null) {
  const startText = fmtAt(start);
  const endText = fmtAt(end);
  if (!startText || !endText) return null;
  return `${startText} - ${endText}`;
}

function TrendBarChart({ data, emptyText = '暂无趋势数据' }: any) {
  const points = Array.isArray(data) ? data : [];
  if (points.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />;
  }

  const chartHeight = 132;
  const maxMinutes = Math.max(...points.map((item: any) => item.capacity_minutes || item.observed_minutes || 0), 1);

  return (
    <div>
      <Space size={12} wrap style={{ marginBottom: 10 }}>
        <Tag color="blue" style={{ margin: 0 }}>工作</Tag>
        <Tag color="success" style={{ margin: 0 }}>空闲</Tag>
        <Tag color="warning" style={{ margin: 0 }}>暂停</Tag>
        <Tag color="error" style={{ margin: 0 }}>异常</Tag>
      </Space>
      <div style={{ overflowX: 'auto', paddingBottom: 4 }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${points.length}, minmax(24px, 1fr))`,
            gap: 10,
            alignItems: 'end',
            minWidth: Math.max(points.length * 36, 240),
          }}
        >
          {points.map((item: any) => {
            const segments = [
              { key: 'work', value: item.work_minutes || 0, color: TREND_COLORS.work },
              { key: 'idle', value: item.idle_minutes || 0, color: TREND_COLORS.idle },
              { key: 'paused', value: item.paused_minutes || 0, color: TREND_COLORS.paused },
              { key: 'error', value: item.error_minutes || 0, color: TREND_COLORS.error },
            ];
            const capacityHeight = Math.max(Math.round(((item.capacity_minutes || 0) / maxMinutes) * chartHeight), 6);
            let stackedHeight = 0;

            return (
              <div key={item.key} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                <Tooltip
                  title={
                    <div style={{ minWidth: 168 }}>
                      <div style={{ marginBottom: 6 }}>{item.label}</div>
                      <div>工作 {fmtMinutesSpan(item.work_minutes)}</div>
                      <div>空闲 {fmtMinutesSpan(item.idle_minutes)}</div>
                      <div>暂停 {fmtMinutesSpan(item.paused_minutes)}</div>
                      <div>异常 {fmtMinutesSpan(item.error_minutes)}</div>
                      <div>工作占比 {fmtRatio(item.work_ratio)}</div>
                      <div>覆盖 {fmtRatio(item.coverage_ratio)}</div>
                    </div>
                  }
                >
                  <div style={{ position: 'relative', width: 24, height: chartHeight, cursor: 'help' }}>
                    <div
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: capacityHeight,
                        background: '#f5f5f5',
                        border: '1px solid #e5e7eb',
                        borderRadius: 999,
                      }}
                    />
                    {segments.map(segment => {
                      if (!(segment.value > 0)) return null;
                      const segmentHeight = Math.max(Math.round((segment.value / maxMinutes) * chartHeight), 3);
                      const bottom = stackedHeight;
                      stackedHeight += segmentHeight;
                      return (
                        <div
                          key={`${item.key}-${segment.key}`}
                          style={{
                            position: 'absolute',
                            left: 2,
                            right: 2,
                            bottom,
                            height: segmentHeight,
                            background: segment.color,
                            borderRadius: 999,
                          }}
                        />
                      );
                    })}
                  </div>
                </Tooltip>
                <Text style={{ fontSize: 11 }}>{item.label}</Text>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── 打印机卡片 ─────────────────────────────────────────────
const PrinterCard = memo(function PrinterCard({ machine, onEdit, onDelete, onOpenDetail }: any) {
  const st = getDisplayStatus(machine);
  const cfg = STATUS[st] || STATUS.offline;
  const cd = machine.cloud_data;
  const currentTask = machine.current_task;
  const estimated = estimateTaskTelemetry(currentTask);
  const cloudConnected = !!machine.beehive_device_id;
  const title = machine.name || machine.code;
  const codeText = machine.code && machine.code !== title ? machine.code : null;
  const progress  = cd?.progress ?? estimated?.percent ?? null;
  const nozzle    = fmtTemp(cd?.nozzle_temp);
  const bed       = fmtTemp(cd?.bed_temp);
  const remaining = fmtTime(cd?.remaining_time) || estimated?.remaining || null;
  const printFile = cd?.task_name || cd?.print_file || currentTask?.model_name || currentTask?.product_name || null;
  const layer     = cd?.layer_current && cd?.layer_total ? `${cd.layer_current}/${cd.layer_total}` : null;
  const cloudStatus = cd?.task_status || cd?.print_status || cd?.current_stage || null;
  const cloudStatusText = cloudStatusLabel(cloudStatus);
  const online = cd?.online ?? st !== 'offline';
  const startedAt = fmtAt(cd?.start_time);
  const lastReportAt = fmtAt(cd?.last_report_at);
  const localStartedAt = fmtAt(currentTask?.started_at);
  const dueAt = fmtAt(currentTask?.due_date);
  const nozzleDiameter = cd?.nozzle_diameter ? `${cd.nozzle_diameter}mm喷嘴` : null;
  const ipAddress = cd?.ip_address || machine.ip_address || null;
  const firmwareVersion = cd?.firmware_version || null;
  const modelLabel = cd?.dev_product_name || machine.model || null;
  const cloudLiveMissing = cloudConnected && !hasCloudRealtimeDetails(cd);
  const chamberTemp = fmtTemp(cd?.chamber_temp);
  const speedLabel = getSpeedLabel(cd?.speed_level, cd?.speed_name);
  const wifiLabel = fmtDbm(cd?.wifi_signal);
  const alertCount = getAlertCount(cd);
  const lightOn = isChamberLightOn(cd);
  const cameraOnline = isCameraOnline(cd);
  const localTaskStatusText = currentTask?.status === 'printing'
    ? '本地任务进行中'
    : currentTask?.status === 'assigned'
      ? '本地任务已排产'
      : null;
  const metricCards = [
    { label: '喷嘴', value: nozzle || '--', emphasize: !!nozzle },
    { label: '热床', value: bed || '--', emphasize: !!bed },
    { label: estimated?.remaining && !fmtTime(cd?.remaining_time) ? '预计剩余' : '剩余时间', value: remaining || '--', emphasize: !!remaining },
    { label: cd?.progress != null ? '云端进度' : estimated?.percent != null ? '排产进度' : '进度', value: progress != null ? `${Math.round(progress)}%` : '--', emphasize: progress != null },
  ];
  const cloudInfo = [
    cloudStatusText ? { label: '云端状态', value: cloudStatusText } : null,
    printFile ? { label: cd?.task_name ? '当前文件' : '本地任务', value: printFile } : null,
    startedAt ? { label: '云端开始', value: startedAt } : null,
    lastReportAt ? { label: '上报', value: lastReportAt } : null,
    nozzleDiameter ? { label: '喷嘴', value: nozzleDiameter } : null,
    ipAddress ? { label: 'IP', value: ipAddress } : null,
    firmwareVersion ? { label: '固件', value: firmwareVersion } : null,
  ].filter(Boolean) as Array<{ label: string; value: string }>;
  const localInfo = [
    localTaskStatusText ? { label: '排产状态', value: localTaskStatusText } : null,
    currentTask?.order_no ? { label: '订单', value: currentTask.order_no } : null,
    currentTask?.quantity ? { label: '数量', value: `${currentTask.quantity}` } : null,
    localStartedAt ? { label: '本地开始', value: localStartedAt } : null,
    dueAt ? { label: '截止', value: dueAt } : null,
    estimated?.total ? { label: '预计总时长', value: estimated.total } : null,
  ].filter(Boolean) as Array<{ label: string; value: string }>;

  return (
    <div style={{
      background: '#fff', borderRadius: 12, overflow: 'hidden',
      boxShadow: '0 1px 8px rgba(0,0,0,0.07)',
      border: `1px solid ${st === 'printing' ? '#91caff' : '#f0f0f0'}`,
    }}>
      <div style={{ height: 3, background: cfg.color, opacity: st === 'offline' ? 0.3 : 1 }} />
      <div style={{ padding: '12px 14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
          <div>
            <Text strong style={{ display: 'block', fontSize: 15, lineHeight: 1.3, color: '#1f1f1f' }}>
              {title}
            </Text>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
              {codeText && <Text type="secondary" style={{ fontSize: 11 }}>{codeText}</Text>}
              <Tag
                style={{ margin: 0, borderColor: cfg.color, color: cfg.color, background: `${cfg.color}12` }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {cfg.icon}
                  {cfg.label}
                </span>
              </Tag>
              {cloudConnected && (
                <Tag style={{ margin: 0 }} color={online ? 'success' : 'default'}>
                  {online ? '在线' : '离线'}
                </Tag>
              )}
              {cloudStatusText && (
                <Tag style={{ margin: 0 }} color={cloudStatusColor(cloudStatus)}>
                  {cloudStatusText}
                </Tag>
              )}
            </div>
          </div>
          <Space size={0}>
            <Tooltip title="设备详情">
              <Button size="small" type="text" icon={<EyeOutlined />} onClick={() => onOpenDetail(machine)} />
            </Tooltip>
            <Button size="small" type="text" icon={<EditOutlined />} onClick={() => onEdit(machine)} />
            <Popconfirm title="确认删除该设备？" onConfirm={() => onDelete(machine.id)}>
              <Button size="small" type="text" icon={<DeleteOutlined />} danger />
            </Popconfirm>
          </Space>
        </div>

        <div style={{ marginBottom: 8, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {machine.type  && <Tag style={{ fontSize: 10, margin: 0 }} color="blue">{machine.type}</Tag>}
          {machine.brand && <Tag style={{ fontSize: 10, margin: 0 }}>{machine.brand} {modelLabel || ''}</Tag>}
          {machine.location && <Tag style={{ fontSize: 10, margin: 0 }}>📍{machine.location}</Tag>}
          {localTaskStatusText && <Tag style={{ fontSize: 10, margin: 0 }} color="purple">{localTaskStatusText}</Tag>}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8, marginBottom: 8 }}>
          {metricCards.map(item => (
            <div
              key={item.label}
              style={{
                padding: '8px 6px',
                borderRadius: 10,
                background: item.emphasize ? '#f6ffed' : '#fafafa',
                border: item.emphasize ? '1px solid #d9f7be' : '1px solid #f0f0f0',
                textAlign: 'center',
              }}
            >
              <Text type="secondary" style={{ display: 'block', fontSize: 10, marginBottom: 2 }}>{item.label}</Text>
              <Text strong={item.emphasize} style={{ fontSize: 12, color: item.emphasize ? '#262626' : '#8c8c8c' }}>{item.value}</Text>
            </div>
          ))}
        </div>

        <div style={{ marginBottom: 8, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {chamberTemp && <Tag style={{ fontSize: 10, margin: 0 }} color="orange">舱温 {chamberTemp}</Tag>}
          {speedLabel && <Tag style={{ fontSize: 10, margin: 0 }} color="geekblue">速度 {speedLabel}</Tag>}
          {wifiLabel && <Tag style={{ fontSize: 10, margin: 0 }} icon={<WifiOutlined />}>Wi-Fi {wifiLabel}</Tag>}
          {cameraOnline && <Tag style={{ fontSize: 10, margin: 0 }} icon={<VideoCameraOutlined />} color="blue">相机在线</Tag>}
          {lightOn && <Tag style={{ fontSize: 10, margin: 0 }} icon={<BulbOutlined />} color="gold">舱灯开</Tag>}
          {alertCount > 0 && <Tag style={{ fontSize: 10, margin: 0 }} icon={<WarningOutlined />} color="error">{alertCount} 个告警</Tag>}
        </div>

        {(st === 'printing' || progress != null) && (
          <div>
            {printFile && (
              <Text style={{ fontSize: 11, display: 'block', color: '#555', marginBottom: 4 }} ellipsis>
                {printFile.replace(/\.[^.]+$/, '')}
              </Text>
            )}
            <Progress
              percent={progress != null ? Math.round(progress) : 0}
              strokeColor={{ '0%': '#1677ff', '100%': '#52c41a' }}
              size="small" style={{ marginBottom: 4 }}
            />
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11, color: '#555' }}>
              {nozzle && <span>🌡 <strong>{nozzle}</strong></span>}
              {bed && <span>🛏 <strong>{bed}</strong></span>}
              {remaining && <span>⏱ <strong>{remaining}</strong></span>}
              {layer && <span>层 <strong>{layer}</strong></span>}
            </div>
            {estimated && cd?.progress == null && (
              <Text type="secondary" style={{ display: 'block', marginTop: 4, fontSize: 10 }}>
                当前进度和剩余时间按本地排产时长估算
              </Text>
            )}
          </div>
        )}

        {cloudLiveMissing && (
          <div style={{ marginTop: 8, padding: '6px 8px', borderRadius: 8, background: '#fafafa', border: '1px solid #f0f0f0' }}>
            <Text type="secondary" style={{ fontSize: 11 }}>
              拓竹云当前只返回基础状态，未返回温度、剩余时间或当前文件名
            </Text>
          </div>
        )}

        {localInfo.length > 0 && (
          <div style={{ display: 'grid', gap: 4, marginTop: 8 }}>
            {localInfo.map(item => (
              <div key={`${item.label}-${item.value}`} style={{ display: 'flex', gap: 6, fontSize: 11, color: '#666' }}>
                <Text type="secondary" style={{ fontSize: 11, minWidth: 52 }}>{item.label}</Text>
                <Text style={{ fontSize: 11, color: '#444', flex: 1 }} ellipsis>{item.value}</Text>
              </div>
            ))}
          </div>
        )}

        {cloudConnected && cloudInfo.length > 0 && (
          <div style={{ display: 'grid', gap: 4, marginTop: st === 'printing' || progress != null ? 8 : 0 }}>
            {cloudInfo.map(item => (
              <div key={`${item.label}-${item.value}`} style={{ display: 'flex', gap: 6, fontSize: 11, color: '#666' }}>
                <Text type="secondary" style={{ fontSize: 11, minWidth: 52 }}>{item.label}</Text>
                <Text style={{ fontSize: 11, color: '#444', flex: 1 }} ellipsis>{item.value}</Text>
              </div>
            ))}
          </div>
        )}

        {!cloudConnected && st !== 'printing' && machine.build_volume && (
          <Text type="secondary" style={{ fontSize: 11 }}>{machine.build_volume}</Text>
        )}
        {machine.active_tasks > 0 && (
          <div style={{ marginTop: 6 }}>
            <Tag color="processing" style={{ fontSize: 10 }}>
              <ClockCircleOutlined /> {machine.active_tasks} 个任务
            </Tag>
          </div>
        )}
        <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between' }}>
          {machine.beehive_device_id && (
            <Text type="secondary" style={{ fontSize: 10, fontFamily: 'monospace' }}>
              {machine.beehive_device_id}
            </Text>
          )}
          {machine.beehive_synced_at && (
            <Text type="secondary" style={{ fontSize: 10 }}>
              {dayjs(machine.beehive_synced_at).fromNow()}
            </Text>
          )}
        </div>
      </div>
    </div>
  );
});

function DetailMetric({ label, value, suffix }: any) {
  return (
    <Card size="small" bodyStyle={{ padding: '12px 14px' }}>
      <Statistic
        title={label}
        value={value ?? '--'}
        suffix={suffix}
        valueStyle={{ fontSize: 22 }}
      />
    </Card>
  );
}

function AmsTrayCard({ tray, globalIndex, currentIndex, targetIndex }: any) {
  const colors = getTrayColors(tray);
  const remain = toFiniteNumber(tray?.remain);
  const isCurrent = globalIndex === currentIndex;
  const isTarget = globalIndex === targetIndex;
  const slotLabel = globalIndex === 254 ? '外置料盘' : `槽位 ${Number(tray?.id) + 1}`;
  const isEmpty = isTrayEmpty(tray);
  const gradient = getTrayGradient(tray);

  return (
    <div
      style={{
        padding: 12,
        borderRadius: 12,
        border: isCurrent ? '1px solid #91caff' : '1px solid #f0f0f0',
        background: isCurrent ? '#f0f9ff' : '#fff',
      }}
    >
      <div
        style={{
          height: 8,
          borderRadius: 999,
          background: gradient,
          border: '1px solid #f0f0f0',
          marginBottom: 10,
        }}
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <Text strong>{slotLabel}</Text>
        <Space size={4}>
          {isCurrent && <Tag color="processing" style={{ margin: 0 }}>当前</Tag>}
          {isTarget && <Tag color="gold" style={{ margin: 0 }}>目标</Tag>}
        </Space>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
        <div style={{
          width: 24, height: 24, borderRadius: 999, background: gradient,
          border: '1px solid #d9d9d9',
        }} />
        <div style={{ minWidth: 0 }}>
          <Text style={{ display: 'block' }}>{isEmpty ? '空槽' : (tray?.tray_type || '未识别')}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>{tray?.tray_info_idx || (isEmpty ? '当前没有料盘信息' : '无料盘档案')}</Text>
        </div>
      </div>
      {colors.length > 0 && (
        <div style={{ display: 'flex', gap: 4, marginBottom: 8, flexWrap: 'wrap' }}>
          {colors.map((color: string, index: number) => (
            <div
              key={`${slotLabel}-${color}-${index}`}
              style={{ width: 18, height: 10, borderRadius: 999, background: color, border: '1px solid rgba(0,0,0,0.08)' }}
            />
          ))}
        </div>
      )}
      <div style={{ display: 'grid', gap: 4 }}>
        <Text type="secondary" style={{ fontSize: 11 }}>
          余量 {remain != null && remain >= 0 ? `${remain}%` : (isEmpty ? '--' : '未知')}
        </Text>
        <Text type="secondary" style={{ fontSize: 11 }}>
          温度建议 {tray?.nozzle_temp_min || '--'} - {tray?.nozzle_temp_max || '--'}°C
        </Text>
      </div>
    </div>
  );
}

function TraySummaryCard({ title, summary }: any) {
  return (
    <Card size="small" title={title}>
      {summary ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 48,
              height: 16,
              borderRadius: 999,
              background: getTrayGradient(summary.tray),
              border: '1px solid #d9d9d9',
              flexShrink: 0,
            }}
          />
          <div style={{ minWidth: 0 }}>
            <Text strong style={{ display: 'block' }}>
              {summary.slotLabel} · {summary.material}
            </Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {summary.profile || '无料盘档案'}
              {summary.remain != null && summary.remain >= 0 ? ` · 余量 ${summary.remain}%` : ''}
            </Text>
          </div>
        </div>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无槽位信息" />
      )}
    </Card>
  );
}

function DeviceDetailDrawer({ machine, open, onClose, onEdit, onAction, actionLoading, mqttConnected, detailLoading }: any) {
  if (!machine) {
    return <Drawer title="设备详情" open={open} onClose={onClose} width={840} />;
  }

  const cd = machine.cloud_data || {};
  const st = getDisplayStatus(machine);
  const cfg = STATUS[st] || STATUS.offline;
  const progress = cd?.progress ?? null;
  const printFile = cd?.task_name || cd?.print_file || machine.current_task?.model_name || machine.current_task?.product_name || null;
  const currentAmsIndex = getCurrentAmsIndex(cd);
  const targetAmsIndex = getTargetAmsIndex(cd);
  const currentTraySummary = getTraySummary(cd, currentAmsIndex);
  const targetTraySummary = getTraySummary(cd, targetAmsIndex);
  const loadedTraySummaries = getLoadedTraySummaries(cd);
  const amsModules = Array.isArray(cd?.ams?.ams) ? cd.ams.ams : [];
  const vtTray = cd?.vt_tray;
  const lightOn = isChamberLightOn(cd);
  const cameraOnline = isCameraOnline(cd);
  const alertCount = getAlertCount(cd);
  const controlsDisabled = !machine.beehive_device_id || !mqttConnected;
  const canPause = !controlsDisabled && st === 'printing';
  const canResume = !controlsDisabled && st === 'paused';
  const canStop = !controlsDisabled && ['printing', 'paused'].includes(st);
  const speedLabel = getSpeedLabel(cd?.speed_level, cd?.speed_name);
  const alerts = [
    ...(cd?.print_error_display
      ? [{
        key: `print-${cd.print_error_display.error_code || cd.print_error}`,
        title: cd.print_error_display.message,
        time: null,
        severity_label: '打印错误',
        severity_color: 'red',
        module_label: '打印任务',
        code: cd.print_error_display.error_code || String(cd.print_error),
        wiki_url: '',
      }]
      : (cd?.print_error && Number(cd.print_error) !== 0
        ? [{ key: `print-${cd.print_error}`, title: `打印错误码 ${cd.print_error}`, time: null, severity_label: '打印错误', severity_color: 'red', module_label: '打印任务', code: String(cd.print_error), wiki_url: '' }]
        : [])),
    ...((Array.isArray(cd?.hms_display) ? cd.hms_display : []).map((item: any) => ({
      key: `hms-${item?.hms_code || item?.code}`,
      title: item?.message || '未找到对应的 HMS 中文说明',
      time: formatHmsTime(item?.timestamp),
      severity_label: item?.severity_label || '未知',
      severity_color: item?.severity_color || 'default',
      module_label: item?.module_label || '未知模块',
      code: item?.hms_code || '',
      wiki_url: item?.wiki_url || '',
    }))),
    ...(!(Array.isArray(cd?.hms_display) && cd.hms_display.length)
      ? ((Array.isArray(cd?.hms) ? cd.hms : []).map((item: any, index: number) => ({
        key: `hms-${item?.code || index}`,
        title: `HMS ${item?.code || '未知'}`,
        time: formatHmsTime(item?.timestamp),
        severity_label: '未知',
        severity_color: 'default',
        module_label: '未知模块',
        code: '',
        wiki_url: '',
      })))
      : []),
  ];

  return (
    <Drawer
      title={`${machine.name || machine.code} 设备详情`}
      open={open}
      onClose={onClose}
      width={840}
      extra={
        <Space>
          {detailLoading && <Tag style={{ margin: 0 }}>详情更新中</Tag>}
          <Button icon={<EditOutlined />} onClick={() => onEdit(machine)}>编辑</Button>
          <Button icon={<ReloadOutlined />} loading={actionLoading === 'refresh'} onClick={() => onAction(machine, 'refresh')}>
            刷新状态
          </Button>
        </Space>
      }
    >
      <Space wrap size={[8, 8]} style={{ marginBottom: 16 }}>
        <Tag color={cfg.color} style={{ margin: 0 }}>{cfg.label}</Tag>
        {cd?.dev_product_name && <Tag style={{ margin: 0 }}>{cd.dev_product_name}</Tag>}
        {cd?.task_status && <Tag color={cloudStatusColor(cd.task_status)} style={{ margin: 0 }}>{cloudStatusLabel(cd.task_status) || cd.task_status}</Tag>}
        {speedLabel && <Tag icon={<ThunderboltOutlined />} color="geekblue" style={{ margin: 0 }}>速度 {speedLabel}</Tag>}
        {cameraOnline && <Tag icon={<VideoCameraOutlined />} color="blue" style={{ margin: 0 }}>相机在线</Tag>}
        {lightOn && <Tag icon={<BulbOutlined />} color="gold" style={{ margin: 0 }}>舱灯开启</Tag>}
        {alertCount > 0 && <Tag icon={<WarningOutlined />} color="error" style={{ margin: 0 }}>{alertCount} 个告警</Tag>}
      </Space>

      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        <Col xs={12} sm={8} lg={4}><DetailMetric label="喷嘴" value={fmtTemp(cd?.nozzle_temp)} /></Col>
        <Col xs={12} sm={8} lg={4}><DetailMetric label="热床" value={fmtTemp(cd?.bed_temp)} /></Col>
        <Col xs={12} sm={8} lg={4}><DetailMetric label="舱温" value={fmtTemp(cd?.chamber_temp)} /></Col>
        <Col xs={12} sm={8} lg={4}><DetailMetric label="剩余" value={fmtTime(cd?.remaining_time)} /></Col>
        <Col xs={12} sm={8} lg={4}><DetailMetric label="进度" value={progress != null ? Math.round(progress) : '--'} suffix={progress != null ? '%' : ''} /></Col>
        <Col xs={12} sm={8} lg={4}><DetailMetric label="层数" value={cd?.layer_current && cd?.layer_total ? `${cd.layer_current}/${cd.layer_total}` : '--'} /></Col>
      </Row>

      <Card size="small" title="控制台" style={{ marginBottom: 16 }}>
        {controlsDisabled ? (
          <Alert
            type="warning"
            showIcon
            message="当前云 MQTT 未连接，控制操作已禁用"
            description="可以先点右上角“刷新状态”，或检查拓竹账号连接是否仍然有效。"
          />
        ) : (
          <>
            <Space wrap>
              <Button icon={<PauseCircleFilled />} disabled={!canPause} loading={actionLoading === 'pause'} onClick={() => onAction(machine, 'pause')}>
                暂停
              </Button>
              <Button icon={<CaretRightOutlined />} disabled={!canResume} loading={actionLoading === 'resume'} onClick={() => onAction(machine, 'resume')}>
                继续
              </Button>
              <Popconfirm title="确认停止当前打印？" onConfirm={() => onAction(machine, 'stop')}>
                <Button icon={<StopOutlined />} danger disabled={!canStop} loading={actionLoading === 'stop'}>
                  停止
                </Button>
              </Popconfirm>
              <Button icon={<BulbOutlined />} loading={actionLoading === 'set_light'} onClick={() => onAction(machine, 'set_light', { enabled: !lightOn })}>
                {lightOn ? '关闭舱灯' : '打开舱灯'}
              </Button>
              <Select
                value={toFiniteNumber(cd?.speed_level) || 2}
                style={{ width: 150 }}
                options={SPEED_OPTIONS}
                loading={actionLoading === 'set_speed'}
                onChange={value => onAction(machine, 'set_speed', { level: value })}
              />
            </Space>
            <div style={{ marginTop: 10 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                控制通过云 MQTT 下发，状态通常会在 1-3 秒内回写到页面。
              </Text>
            </div>
          </>
        )}
      </Card>

      <Tabs
        items={[
          {
            key: 'overview',
            label: '概览',
            children: (
              <>
                <Descriptions bordered size="small" column={2} style={{ marginBottom: 16 }}>
                  <Descriptions.Item label="设备名称">{machine.name || '-'}</Descriptions.Item>
                  <Descriptions.Item label="设备编号">{machine.code || '-'}</Descriptions.Item>
                  <Descriptions.Item label="拓竹序列号">{machine.beehive_device_id || '-'}</Descriptions.Item>
                  <Descriptions.Item label="当前文件" span={1}>{printFile || '-'}</Descriptions.Item>
                  <Descriptions.Item label="云端状态">{cloudStatusLabel(cd?.task_status || cd?.print_status) || cd?.task_status || cd?.print_status || '-'}</Descriptions.Item>
                  <Descriptions.Item label="喷嘴规格">{cd?.nozzle_diameter ? `${cd.nozzle_diameter}mm / ${cd?.nozzle_type || '未知材质'}` : '-'}</Descriptions.Item>
                  <Descriptions.Item label="固件版本">{cd?.firmware_version || '-'}</Descriptions.Item>
                  <Descriptions.Item label="Wi-Fi">{fmtDbm(cd?.wifi_signal) || '-'}</Descriptions.Item>
                  <Descriptions.Item label="当前活跃槽位">
                    {currentTraySummary ? `${currentTraySummary.slotLabel} · ${currentTraySummary.material}` : '-'}
                  </Descriptions.Item>
                  <Descriptions.Item label="下一次换料槽位">
                    {targetTraySummary ? `${targetTraySummary.slotLabel} · ${targetTraySummary.material}` : '-'}
                  </Descriptions.Item>
                  <Descriptions.Item label="相机">{cameraOnline ? `在线 / 延时摄影${String(cd?.ipcam?.timelapse || '') === 'enable' ? '开启' : '关闭'}` : '离线或未开启'}</Descriptions.Item>
                  <Descriptions.Item label="舱灯">{lightOn ? '开启' : '关闭'}</Descriptions.Item>
                  <Descriptions.Item label="云端上报">{fmtAt(cd?.last_report_at) || '-'}</Descriptions.Item>
                  <Descriptions.Item label="本地同步">{machine.beehive_synced_at ? dayjs(machine.beehive_synced_at).format('MM-DD HH:mm:ss') : '-'}</Descriptions.Item>
                </Descriptions>

                {machine.current_task ? (
                  <Card size="small" title="本地排产任务">
                    <Descriptions size="small" column={2}>
                      <Descriptions.Item label="状态">{machine.current_task.status}</Descriptions.Item>
                      <Descriptions.Item label="模型">{machine.current_task.model_name || machine.current_task.product_name || '-'}</Descriptions.Item>
                      <Descriptions.Item label="订单">{machine.current_task.order_no || '-'}</Descriptions.Item>
                      <Descriptions.Item label="数量">{machine.current_task.quantity || '-'}</Descriptions.Item>
                      <Descriptions.Item label="开始时间">{fmtAt(machine.current_task.started_at) || '-'}</Descriptions.Item>
                      <Descriptions.Item label="预计时长">{fmtTime(machine.current_task.estimated_minutes) || '-'}</Descriptions.Item>
                    </Descriptions>
                  </Card>
                ) : (
                  <Alert type="info" showIcon message="当前没有本地排产任务" />
                )}
              </>
            ),
          },
          {
            key: 'materials',
            label: '耗材 / AMS',
            children: (
              <>
                <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
                  <Col xs={24} md={12}>
                    <TraySummaryCard title="当前活跃槽位" summary={currentTraySummary} />
                  </Col>
                  <Col xs={24} md={12}>
                    <TraySummaryCard title="下一次换料槽位" summary={targetTraySummary} />
                  </Col>
                </Row>

                {loadedTraySummaries.length > 1 && (
                  <div style={{ marginBottom: 12 }}>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      当前检测到 {loadedTraySummaries.length} 个已装料槽位。多色打印时，“当前活跃槽位”只表示喷头此刻正在使用的料槽，其他颜色请看下面的 AMS 槽位概览。
                    </Text>
                  </div>
                )}

                {amsModules.length === 0 && !vtTray ? (
                  <Empty description="当前未收到 AMS 或外置料盘信息" />
                ) : (
                  <div style={{ display: 'grid', gap: 16 }}>
                    {amsModules.map((module: any) => (
                      <Card
                        key={module?.id}
                        size="small"
                        title={`AMS ${Number(module?.id) + 1}`}
                        extra={<Text type="secondary">湿度 {module?.humidity || '--'} / 温度 {module?.temp || '--'}°C</Text>}
                      >
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                          {(Array.isArray(module?.tray) ? module.tray : []).map((tray: any) => {
                            const globalIndex = (Number(module?.id) * 4) + Number(tray?.id);
                            return (
                              <AmsTrayCard
                                key={`${module?.id}-${tray?.id}`}
                                tray={tray}
                                globalIndex={globalIndex}
                                currentIndex={currentAmsIndex}
                                targetIndex={targetAmsIndex}
                              />
                            );
                          })}
                        </div>
                      </Card>
                    ))}

                    {vtTray && (
                      <Card size="small" title="外置料盘">
                        <AmsTrayCard tray={vtTray} globalIndex={254} currentIndex={currentAmsIndex} targetIndex={targetAmsIndex} />
                      </Card>
                    )}
                  </div>
                )}
              </>
            ),
          },
          {
            key: 'health',
            label: '健康 / 维护',
            children: (
              <>
                {alerts.length > 0 ? (
                  <Alert
                    type="error"
                    showIcon
                    message={`检测到 ${alerts.length} 条告警 / 错误`}
                    description={
                      <div style={{ display: 'grid', gap: 4 }}>
                        {alerts.map((item: any) => (
                          <div key={item.key} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                            <Tag color={item.severity_color} style={{ margin: 0 }}>{item.severity_label}</Tag>
                            <Tag style={{ margin: 0 }}>{item.module_label}</Tag>
                            <Text>{item.title}</Text>
                            {item.code && <Text code>{item.code}</Text>}
                            {item.wiki_url && (
                              <a href={item.wiki_url} target="_blank" rel="noreferrer">
                                Wiki
                              </a>
                            )}
                            {item.time && <Text type="secondary">{` · ${item.time}`}</Text>}
                          </div>
                        ))}
                      </div>
                    }
                    style={{ marginBottom: 16 }}
                  />
                ) : (
                  <Alert type="success" showIcon message="当前未发现 HMS 告警或打印错误码" style={{ marginBottom: 16 }} />
                )}

                <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
                  <Col xs={12} sm={6}><DetailMetric label="喉管风扇" value={fanToPercent(toFiniteNumber(cd?.heatbreak_fan_speed))} /></Col>
                  <Col xs={12} sm={6}><DetailMetric label="模型风扇" value={fanToPercent(toFiniteNumber(cd?.cooling_fan_speed))} /></Col>
                  <Col xs={12} sm={6}><DetailMetric label="辅助风扇" value={fanToPercent(toFiniteNumber(cd?.aux_fan_speed))} /></Col>
                  <Col xs={12} sm={6}><DetailMetric label="腔体风扇" value={fanToPercent(toFiniteNumber(cd?.chamber_fan_speed))} /></Col>
                </Row>

                <Descriptions bordered size="small" column={2}>
                  <Descriptions.Item label="网络质量">{fmtDbm(cd?.wifi_signal) || '-'}</Descriptions.Item>
                  <Descriptions.Item label="队列状态">{cd?.queue_total != null ? `${cd.queue_number || 0}/${cd.queue_total}（状态 ${cd.queue_status ?? 0}）` : '-'}</Descriptions.Item>
                  <Descriptions.Item label="速度档位">{speedLabel || '-'}</Descriptions.Item>
                  <Descriptions.Item label="速度倍率">{fmtPercent(cd?.speed_percent) || '-'}</Descriptions.Item>
                  <Descriptions.Item label="风扇档位">{cd?.fan_gear ?? '-'}</Descriptions.Item>
                  <Descriptions.Item label="打印类型">{cd?.print_type || '-'}</Descriptions.Item>
                  <Descriptions.Item label="任务 ID">{cd?.task_id || '-'}</Descriptions.Item>
                  <Descriptions.Item label="子任务 ID">{cd?.subtask_id || '-'}</Descriptions.Item>
                  <Descriptions.Item label="Project ID">{cd?.project_id || '-'}</Descriptions.Item>
                  <Descriptions.Item label="Profile ID">{cd?.profile_id || '-'}</Descriptions.Item>
                </Descriptions>
              </>
            ),
          },
        ]}
      />
    </Drawer>
  );
}

// ── 账号状态栏 ─────────────────────────────────────────────
function AccountBar({ account, syncing, onConnect, onSync, onDisconnect }: any) {
  if (!account) {
    return (
      <Card size="small" style={{ marginBottom: 16, borderStyle: 'dashed' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <Text strong>连接打印机账号</Text>
            <div><Text type="secondary" style={{ fontSize: 12 }}>连接后自动发现并同步名下所有设备</Text></div>
          </div>
          <Button type="primary" icon={<LinkOutlined />} onClick={onConnect}>连接账号</Button>
        </div>
      </Card>
    );
  }
  const realtime = account?.realtime;
  return (
    <Card size="small" style={{ marginBottom: 16, background: '#f6ffed', borderColor: '#b7eb8f' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Space>
          <CheckOutlined style={{ color: '#52c41a' }} />
          <div>
            <Text strong style={{ color: '#389e0d' }}>{account.label || '已连接'}</Text>
            {account.synced_at && (
              <div><Text type="secondary" style={{ fontSize: 11 }}>上次同步 {dayjs(account.synced_at).fromNow()}</Text></div>
            )}
            {realtime && (
              <div>
                <Text type="secondary" style={{ fontSize: 11 }}>
                  云 MQTT {realtime.connected ? '已连接' : '未连接'}
                  {realtime.last_message_at ? `，最近消息 ${dayjs(realtime.last_message_at).fromNow()}` : ''}
                </Text>
              </div>
            )}
          </div>
        </Space>
        <Space>
          <Button size="small" icon={<SyncOutlined spin={syncing} />} loading={syncing} onClick={onSync}>同步设备</Button>
          <Popconfirm title="确认断开账号并清空已同步设备？" onConfirm={onDisconnect}>
            <Button size="small" icon={<DisconnectOutlined />} />
          </Popconfirm>
        </Space>
      </div>
    </Card>
  );
}

// ── 主页面 ─────────────────────────────────────────────────
export default function Devices() {
  const navigate = useNavigate();
  const [machines, setMachines]       = useState<any[]>([]);
  const [loading, setLoading]         = useState(false);
  const [syncing, setSyncing]         = useState(false);
  const [account, setAccount]         = useState<any>(null);
  const [accountLoaded, setAccountLoaded] = useState(false);
  const [analyticsDays, setAnalyticsDays] = useState(30);
  const [analyticsRange, setAnalyticsRange] = useState<any>(null);
  const [selectedAnalyticsMachineId, setSelectedAnalyticsMachineId] = useState<string | undefined>();
  const [analytics, setAnalytics] = useState<any>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [isPageActive, setIsPageActive] = useState(() => (
    typeof document === 'undefined'
      ? true
      : document.visibilityState === 'visible' && window.document.hasFocus()
  ));
  const [lastUiRefreshAt, setLastUiRefreshAt] = useState<string | null>(null);
  const [detailId, setDetailId]       = useState<string | null>(null);
  const [detailMachine, setDetailMachine] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState('');
  const [cardPage, setCardPage] = useState(1);
  const [cardPageSize, setCardPageSize] = useState(48);
  const [loginOpen, setLoginOpen]     = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [tokenForm] = Form.useForm();
  const [codeForm] = Form.useForm();
  const [machineFormOpen, setMachineFormOpen] = useState(false);
  const [editRecord, setEditRecord]   = useState<any>(null);
  const [machineForm] = Form.useForm();
  const [sendingCode, setSendingCode] = useState(false);
  const [codeCooldown, setCodeCooldown] = useState(0);

  // 用于监听 bambulab 登录后的 cookie 提取
  const loginWinRef = useRef<Window | null>(null);
  const actionRefreshTimersRef = useRef<number[]>([]);
  const accountStateRef = useRef({ loaded: false, value: null as any });
  const [loginStep, setLoginStep] = useState(0); // 0=选方式, 1=等待登录, 2=完成
  const codeAccount = Form.useWatch('account', codeForm);
  const isPhoneCodeLogin = !!codeAccount && !String(codeAccount).includes('@');

  const fetchMachines = useCallback(async (options?: { silent?: boolean }) => {
    const silent = !!options?.silent;
    if (!silent) setLoading(true);
    try {
      const r: any = await devicesApi.list({ summary: 1 });
      const list = r.data || [];
      const nextList = accountStateRef.current.loaded && !accountStateRef.current.value
        ? list.filter((machine: any) => !(machine.beehive_device_id && machine.beehive_synced_at))
        : list;
      startTransition(() => {
        setMachines(prev => mergeMachineList(prev, nextList));
      });
      setLastUiRefreshAt(new Date().toISOString());
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const fetchAccount = useCallback(async () => {
    try {
      const r: any = await devicesApi.getBambuAccount();
      setAccount(r.data);
    } catch {
      /**/
    } finally {
      setAccountLoaded(true);
    }
  }, []);

  const fetchAnalytics = useCallback(async (options?: { silent?: boolean }) => {
    const silent = !!options?.silent;
    if (!silent) setAnalyticsLoading(true);
    try {
      const r: any = await devicesApi.analytics({
        days: analyticsDays,
        ...(selectedAnalyticsMachineId ? { machine_id: selectedAnalyticsMachineId } : {}),
        ...(analyticsRange?.[0] && analyticsRange?.[1]
          ? {
            date_from: analyticsRange[0].toISOString(),
            date_to: analyticsRange[1].toISOString(),
          }
          : {}),
      });
      startTransition(() => {
        setAnalytics(r.data || null);
      });
    } finally {
      if (!silent) setAnalyticsLoading(false);
    }
  }, [analyticsDays, analyticsRange, selectedAnalyticsMachineId]);

  const fetchMachineDetail = useCallback(async (id?: string | null, options?: { silent?: boolean }) => {
    if (!id) {
      setDetailMachine(null);
      return;
    }
    const silent = !!options?.silent;
    if (!silent) setDetailLoading(true);
    try {
      const r: any = await devicesApi.detail(id);
      startTransition(() => {
        setDetailMachine((prev: any) => {
          const next = r.data || null;
          return prev && next && isSameMachineRecord(prev, next) ? prev : next;
        });
      });
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMachines();
    fetchAccount();
  }, [fetchMachines, fetchAccount]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  useEffect(() => {
    accountStateRef.current = { loaded: accountLoaded, value: account };
  }, [account, accountLoaded]);

  useEffect(() => {
    if (!detailId) {
      setDetailMachine(null);
      return;
    }
    fetchMachineDetail(detailId);
  }, [detailId, fetchMachineDetail]);

  useEffect(() => {
    if (!accountLoaded || account) return;
    setMachines(prev => {
      const next = prev.filter(machine => !(machine.beehive_device_id && machine.beehive_synced_at));
      return next.length === prev.length ? prev : next;
    });
    setDetailId(prev => {
      if (!prev) return prev;
      const stillVisible = machines.some(machine => machine.id === prev && !(machine.beehive_device_id && machine.beehive_synced_at));
      return stillVisible ? prev : null;
    });
  }, [account, accountLoaded, machines]);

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
    if (!isPageActive || (!account && machines.length === 0)) return;
    const t = window.setInterval(() => {
      fetchMachines({ silent: true });
      if (detailId) fetchMachineDetail(detailId, { silent: true });
    }, LOCAL_REFRESH_MS);

    return () => window.clearInterval(t);
  }, [account, detailId, fetchMachineDetail, fetchMachines, isPageActive, machines.length]);

  useEffect(() => {
    if (!isPageActive || !account) return;
    const t = window.setInterval(() => {
      fetchAccount();
    }, ACCOUNT_REFRESH_MS);
    return () => window.clearInterval(t);
  }, [account, fetchAccount, isPageActive]);

  useEffect(() => {
    if (!isPageActive) return;
    const t = window.setInterval(() => {
      fetchAnalytics({ silent: true });
    }, ANALYTICS_REFRESH_MS);
    return () => window.clearInterval(t);
  }, [fetchAnalytics, isPageActive]);

  useEffect(() => {
    if (!account || !isPageActive) return;
    const syncInterval = account?.realtime?.connected ? CLOUD_SYNC_CONNECTED_MS : CLOUD_SYNC_FALLBACK_MS;
    const t = setInterval(async () => {
      try {
        await devicesApi.syncBambu();
        fetchMachines({ silent: true });
        fetchAccount();
        fetchAnalytics({ silent: true });
        if (detailId) fetchMachineDetail(detailId, { silent: true });
      } catch { /**/ }
    }, syncInterval);
    return () => clearInterval(t);
  }, [account, detailId, fetchAccount, fetchAnalytics, fetchMachineDetail, fetchMachines, isPageActive]);

  useEffect(() => {
    setCardPage(1);
  }, [cardPageSize]);

  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(machines.length / cardPageSize));
    if (cardPage > maxPage) setCardPage(maxPage);
  }, [cardPage, cardPageSize, machines.length]);

  useEffect(() => {
    if (codeCooldown <= 0) return;
    const t = window.setTimeout(() => setCodeCooldown(v => Math.max(0, v - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [codeCooldown]);

  useEffect(() => () => {
    actionRefreshTimersRef.current.forEach(timer => window.clearTimeout(timer));
    actionRefreshTimersRef.current = [];
  }, []);

  const resetLoginState = () => {
    setLoginStep(0);
    setCodeCooldown(0);
    codeForm.resetFields();
    tokenForm.resetFields();
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const r: any = await devicesApi.syncBambu();
      message.success(r.message || '同步完成');
      setAccount((a: any) => a ? { ...a, synced_at: new Date().toISOString() } : a);
      await Promise.all([
        fetchMachines(),
        fetchAnalytics({ silent: true }),
        detailId ? fetchMachineDetail(detailId, { silent: true }) : Promise.resolve(),
      ]);
    } catch (e: any) {
      const msg = e.response?.data?.message || '同步失败';
      if (e.response?.status === 401) { setAccount(null); message.error('Token 已过期，请重新连接账号'); }
      else message.error(msg);
    } finally { setSyncing(false); }
  };

  const handleDisconnect = async () => {
    try {
      const r: any = await devicesApi.disconnectBambu();
      setAccount(null);
      setDetailId(null);
      await fetchMachines();
      await fetchAnalytics({ silent: true });
      message.success(r.message || '已断开并清空设备');
    } catch {
      /**/
    }
  };

  const handleSendCode = async () => {
    const values = await codeForm.validateFields(['account', 'region']);
    setSendingCode(true);
    try {
      const r: any = await devicesApi.sendCode({
        account: values.account.trim(),
        region: values.region ?? 1,
      });
      message.success(r.message || '验证码已发送');
      setCodeCooldown(60);
    } catch {
      /** 交给响应拦截器提示错误 */
    } finally {
      setSendingCode(false);
    }
  };

  const handleCodeConnect = async () => {
    const values = await codeForm.validateFields();
    setLoginLoading(true);
    try {
      const r: any = await devicesApi.verifyCode({
        account: values.account.trim(),
        code: values.code.trim(),
        region: values.region ?? 1,
      });
      message.success(r.message || '登录成功');
      await Promise.all([fetchAccount(), fetchMachines(), fetchAnalytics({ silent: true })]);
      setLoginOpen(false);
      resetLoginState();
    } catch {
      /** 交给响应拦截器提示错误 */
    } finally {
      setLoginLoading(false);
    }
  };

  // 打开拓竹登录页（新窗口）
  const openLoginWindow = () => {
    const w = window.open('https://bambulab.cn/sign-in', 'bambu_login',
      'width=480,height=680,left=200,top=100,resizable=yes,scrollbars=yes');
    loginWinRef.current = w;
    setLoginStep(1);
  };

  // 用 Token 连接
  const handleTokenConnect = async () => {
    const values = await tokenForm.validateFields();
    setLoginLoading(true);
    try {
      const r: any = await devicesApi.connectBambu({
        token: values.token.trim(),
        label: values.label || '拓竹账号',
        region: values.region ?? 1,
      });
      message.success(r.message || '连接成功');
      await Promise.all([fetchAccount(), fetchMachines(), fetchAnalytics({ silent: true })]);
      setLoginOpen(false);
      resetLoginState();
    } catch (e: any) {
      message.error(e.response?.data?.message || '连接失败，请确认 Token 正确');
    } finally { setLoginLoading(false); }
  };

  const openCreate = useCallback(() => {
    setEditRecord(null);
    machineForm.resetFields();
    setMachineFormOpen(true);
  }, [machineForm]);
  const openEdit = useCallback((r: any) => {
    setEditRecord(r);
    machineForm.setFieldsValue(r);
    setMachineFormOpen(true);
  }, [machineForm]);
  const handleMachineSubmit = async () => {
    const values = await machineForm.validateFields();
    try {
      if (editRecord) { await devicesApi.update(editRecord.id, values); message.success('更新成功'); }
      else { await devicesApi.create(values); message.success('添加成功'); }
      setMachineFormOpen(false); fetchMachines();
    } catch (e: any) { message.error(e.response?.data?.message || '操作失败'); }
  };
  const handleDelete = useCallback(async (id: string) => {
    try { await devicesApi.delete(id); message.success('删除成功'); fetchMachines(); }
    catch (e: any) { message.error(e.response?.data?.message || '删除失败'); }
  }, [fetchMachines]);
  const openDetail = useCallback((record: any) => {
    setDetailId(record.id);
  }, []);

  const scheduleRealtimeRefresh = useCallback(() => {
    actionRefreshTimersRef.current.forEach(timer => window.clearTimeout(timer));
    actionRefreshTimersRef.current = ACTION_REFRESH_STEPS_MS.map(delay => window.setTimeout(() => {
      if (!document.hasFocus() || document.visibilityState !== 'visible') return;
      fetchMachines({ silent: true });
      if (detailId) fetchMachineDetail(detailId, { silent: true });
    }, delay));
  }, [detailId, fetchMachineDetail, fetchMachines]);

  const handleManualRefresh = async () => {
    await Promise.all([fetchMachines(), fetchAccount(), fetchAnalytics(), detailId ? fetchMachineDetail(detailId, { silent: true }) : Promise.resolve()]);
  };

  const handleDeviceAction = async (machine: any, action: string, payload: any = {}) => {
    setActionLoading(action);
    try {
      const r: any = await devicesApi.control(machine.id, { action, ...payload });
      message.success(r.message || '指令已发送');
      fetchMachines({ silent: true });
      if (detailId === machine.id) fetchMachineDetail(machine.id, { silent: true });
      scheduleRealtimeRefresh();
    } catch {
      /** 交给响应拦截器提示错误 */
    } finally {
      setActionLoading('');
    }
  };

  const sortedMachines = useMemo(() => [...machines].sort((a, b) => {
    const weight: Record<string, number> = {
      printing: 0,
      paused: 1,
      error: 2,
      scheduled: 3,
      online: 4,
      idle: 5,
      maintenance: 6,
      offline: 7,
    };
    const wa = weight[getDisplayStatus(a)] ?? 99;
    const wb = weight[getDisplayStatus(b)] ?? 99;
    if (wa !== wb) return wa - wb;
    return String(a.name || a.code || '').localeCompare(String(b.name || b.code || ''), 'zh-CN');
  }), [machines]);

  const visibleMachines = useMemo(() => {
    const start = (cardPage - 1) * cardPageSize;
    return sortedMachines.slice(start, start + cardPageSize);
  }, [cardPage, cardPageSize, sortedMachines]);

  const stats = useMemo(() => ({
    total: machines.length,
    online: machines.filter(m => !['offline'].includes(getDisplayStatus(m))).length,
    printing: machines.filter(m => getDisplayStatus(m) === 'printing').length,
    attention: machines.filter(m => ['paused', 'error', 'offline'].includes(getDisplayStatus(m))).length,
    realtimeMissing: machines.filter(m => m.beehive_device_id && !hasCloudRealtimeDetails(m.cloud_data)).length,
  }), [machines]);
  const analyticsOverview = analytics?.overview || {};
  const analyticsMachines = Array.isArray(analytics?.machines) ? analytics.machines : [];
  const analyticsTopModels = Array.isArray(analytics?.top_models) ? analytics.top_models : [];
  const analyticsShiftUtilization = Array.isArray(analytics?.shift_utilization) ? analytics.shift_utilization : [];
  const analyticsMachineTrends = analytics?.machine_trends || { hour: [], day: [], week: [] };
  const selectedAnalyticsMachine = analytics?.selected_machine || null;
  const selectedAnalyticsStatus = selectedAnalyticsMachine ? (STATUS[selectedAnalyticsMachine.current_status] || STATUS.offline) : null;
  const analyticsMachineValue = selectedAnalyticsMachineId || analytics?.selected_machine_id;
  const analyticsMachineOptions = useMemo(() => analyticsMachines.map((item: any) => ({
    value: item.machine_id,
    label: `${item.name || item.code}${item.code ? ` · ${item.code}` : ''}`,
  })), [analyticsMachines]);
  const analyticsRangeLabel = formatAnalyticsRangeLabel(analytics?.range_start, analytics?.range_end);
  const detailMachineView = useMemo(() => (
    detailMachine
    || machines.find(machine => machine.id === detailId)
    || null
  ), [detailId, detailMachine, machines]);

  return (
    <div>
      <Row gutter={12} style={{ marginBottom: 16 }}>
        {[
          { title: '全部设备', value: stats.total },
          { title: '在线设备', value: stats.online, color: '#13c2c2' },
          { title: '打印中',   value: stats.printing, color: '#1677ff' },
          { title: '需关注', value: stats.attention,  color: stats.attention > 0 ? '#ff4d4f' : undefined },
        ].map(s => (
          <Col key={s.title} span={6}>
            <Card size="small" bodyStyle={{ padding: '10px 16px' }}>
              <Statistic title={s.title} value={s.value} valueStyle={{ fontSize: 22, color: (s as any).color }} />
            </Card>
          </Col>
        ))}
      </Row>

      <AccountBar
        account={account} syncing={syncing}
        onConnect={() => { resetLoginState(); setLoginOpen(true); }}
        onSync={handleSync}
        onDisconnect={handleDisconnect}
      />

      <Card
        size="small"
        style={{ marginBottom: 16 }}
        title="运行统计"
        extra={(
          <Space size={8} wrap>
            <Select
              size="small"
              style={{ width: 110 }}
              value={analyticsDays}
              options={ANALYTICS_DAY_OPTIONS}
              onChange={value => setAnalyticsDays(value)}
              disabled={!!analyticsRange}
            />
            <RangePicker
              size="small"
              showTime={{ format: 'HH:mm' }}
              value={analyticsRange}
              allowClear
              onChange={value => setAnalyticsRange(value && value[0] && value[1] ? value : null)}
              placeholder={['开始时间', '结束时间']}
            />
            <Button size="small" onClick={() => setAnalyticsRange(null)} disabled={!analyticsRange}>
              清除时间段
            </Button>
          </Space>
        )}
      >
        <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
          {[
            { title: '已记录工作', value: fmtMinutesSpan(analyticsOverview.work_minutes), color: '#1677ff' },
            { title: '已记录空闲', value: fmtMinutesSpan(analyticsOverview.idle_minutes), color: '#52c41a' },
            { title: '打印次数', value: analyticsOverview.print_runs ?? 0, color: '#722ed1' },
            { title: '日志覆盖', value: fmtRatio(analyticsOverview.coverage_ratio), color: '#13c2c2' },
          ].map(item => (
            <Col key={item.title} xs={12} md={6}>
              <Card size="small" loading={analyticsLoading} bodyStyle={{ padding: '10px 14px' }}>
                <Statistic title={item.title} value={item.value} valueStyle={{ fontSize: 20, color: item.color }} />
              </Card>
            </Col>
          ))}
        </Row>

        {analytics?.tracking_started_at ? (
          <>
            <div style={{ marginBottom: 12, display: 'grid', gap: 6 }}>
              <Space size={[8, 8]} wrap>
                {analyticsRangeLabel && <Tag color="processing" style={{ margin: 0 }}>统计区间 {analyticsRangeLabel}</Tag>}
                {!analyticsRange && <Tag style={{ margin: 0 }}>按天汇总 {analyticsDays} 天</Tag>}
                <Tag style={{ margin: 0 }}>小时趋势可回看到分钟级时间段</Tag>
              </Space>
              <Text type="secondary" style={{ fontSize: 12 }}>
                自 {dayjs(analytics.tracking_started_at).format('MM-DD HH:mm')} 开始记录。统计基于机器运行日志自动累计，刚接通时历史覆盖会偏低，随着运行时间增长，工时、空闲时长和班次利用率会越来越完整。
              </Text>
            </div>
            <Row gutter={[16, 16]}>
              <Col xs={24} xl={14}>
                <Card
                  size="small"
                  title="单台设备趋势"
                  loading={analyticsLoading}
                  extra={(
                    <Select
                      size="small"
                      style={{ width: 220 }}
                      value={analyticsMachineValue}
                      options={analyticsMachineOptions}
                      onChange={value => setSelectedAnalyticsMachineId(value)}
                    />
                  )}
                >
                  {selectedAnalyticsMachine ? (
                    <>
                      <Space size={8} wrap style={{ marginBottom: 12 }}>
                        <Text strong>{selectedAnalyticsMachine.name || selectedAnalyticsMachine.code}</Text>
                        {selectedAnalyticsMachine.code && <Tag style={{ margin: 0 }}>{selectedAnalyticsMachine.code}</Tag>}
                        {selectedAnalyticsStatus && <Tag color={selectedAnalyticsStatus.color} style={{ margin: 0 }}>{selectedAnalyticsStatus.label}</Tag>}
                        {selectedAnalyticsMachine.last_activity_at && (
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            最近活动 {dayjs(selectedAnalyticsMachine.last_activity_at).fromNow()}
                          </Text>
                        )}
                      </Space>
                      <Tabs
                        size="small"
                        items={[
                          {
                            key: 'hour',
                            label: '小时趋势',
                            children: <TrendBarChart data={analyticsMachineTrends.hour} emptyText="当前时间段内还没有累计到小时级趋势数据" />,
                          },
                          {
                            key: 'day',
                            label: '日趋势',
                            children: <TrendBarChart data={analyticsMachineTrends.day} emptyText="近几天还没有累计到这台机器的趋势数据" />,
                          },
                          {
                            key: 'week',
                            label: '周趋势',
                            children: <TrendBarChart data={analyticsMachineTrends.week} emptyText="近几周还没有累计到这台机器的趋势数据" />,
                          },
                        ]}
                      />
                    </>
                  ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可分析的设备趋势" />
                  )}
                </Card>
              </Col>
              <Col xs={24} xl={10}>
                <Card size="small" title="班次利用率" loading={analyticsLoading}>
                  {analyticsShiftUtilization.length > 0 ? (
                    <div style={{ display: 'grid', gap: 12 }}>
                      {analyticsShiftUtilization.map((shift: any) => (
                        <div key={shift.key}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                            <Text strong>{shift.label}</Text>
                            <Space size={6}>
                              <Tag color="blue" style={{ margin: 0 }}>工作 {fmtMinutesSpan(shift.work_minutes)}</Tag>
                              <Tag style={{ margin: 0 }}>覆盖 {fmtRatio(shift.coverage_ratio)}</Tag>
                            </Space>
                          </div>
                          <Progress percent={Math.round(shift.utilization_ratio || 0)} size="small" status="active" />
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
                            <Text type="secondary" style={{ fontSize: 12 }}>
                              利用率 {fmtRatio(shift.utilization_ratio)}
                            </Text>
                            <Text type="secondary" style={{ fontSize: 12 }}>
                              工作占比 {fmtRatio(shift.work_ratio)}
                            </Text>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="班次利用率还在累计中" />
                  )}
                </Card>
              </Col>
            </Row>

            <Row gutter={[16, 16]} style={{ marginTop: 0 }}>
              <Col xs={24} xl={14}>
                <Card size="small" title="机器工时排行" loading={analyticsLoading}>
                  {analyticsMachines.length > 0 ? (
                    <List
                      dataSource={analyticsMachines.slice(0, 8)}
                      renderItem={(item: any, index) => (
                        <List.Item style={{ padding: '10px 0' }}>
                          <div style={{ width: '100%', display: 'grid', gridTemplateColumns: '40px minmax(0, 1fr) 180px', gap: 12, alignItems: 'center' }}>
                            <Tag color={index < 3 ? 'blue' : 'default'} style={{ width: 36, textAlign: 'center', margin: 0 }}>
                              #{index + 1}
                            </Tag>
                            <div style={{ minWidth: 0 }}>
                              <Text strong style={{ display: 'block' }} ellipsis={{ tooltip: item.name || item.code }}>
                                {item.name || item.code}
                              </Text>
                              {item.code && (
                                <Text type="secondary" style={{ fontSize: 12 }}>
                                  {item.code}
                                </Text>
                              )}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, gap: 8 }}>
                                <Text type="secondary" style={{ fontSize: 12 }}>工作 {fmtMinutesSpan(item.work_minutes)}</Text>
                                <Text type="secondary" style={{ fontSize: 12 }}>空闲 {fmtMinutesSpan(item.idle_minutes)}</Text>
                              </div>
                              <Progress percent={Math.round(item.work_ratio || 0)} size="small" status="active" />
                              <div style={{ marginTop: 4, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                                <Text type="secondary" style={{ fontSize: 12 }}>工作占比 {fmtRatio(item.work_ratio)}</Text>
                                <Text type="secondary" style={{ fontSize: 12 }}>覆盖 {fmtRatio(item.coverage_ratio)}</Text>
                              </div>
                            </div>
                          </div>
                        </List.Item>
                      )}
                    />
                  ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前还没有累计到机器工时排行" />
                  )}
                </Card>
              </Col>
              <Col xs={24} xl={10}>
                <Card size="small" title="高频图纸 / 文件" loading={analyticsLoading}>
                  {analyticsTopModels.length > 0 ? (
                    <List
                      dataSource={analyticsTopModels.slice(0, 8)}
                      renderItem={(item: any, index) => (
                        <List.Item style={{ padding: '12px 0' }}>
                          <div style={{ width: '100%', display: 'grid', gridTemplateColumns: '32px minmax(0, 1fr)', gap: 12, alignItems: 'start' }}>
                            <Tag color={index < 3 ? 'magenta' : 'default'} style={{ width: 28, textAlign: 'center', margin: 0 }}>
                              {index + 1}
                            </Tag>
                            <div style={{ minWidth: 0, display: 'grid', gap: 8 }}>
                              <Tooltip title={item.label}>
                                <Text strong style={{ display: 'block', fontSize: 13 }} ellipsis>
                                  {item.label}
                                </Text>
                              </Tooltip>
                              <Space size={[6, 6]} wrap>
                                <Tag color="blue" style={{ margin: 0 }}>{item.print_runs} 次</Tag>
                                <Tag style={{ margin: 0 }}>累计 {fmtMinutesSpan(item.total_minutes)}</Tag>
                                <Tag style={{ margin: 0 }}>涉及 {item.machine_count || 0} 台</Tag>
                                <Tag style={{ margin: 0 }}>最近 {fmtAt(item.last_print_at) || '--'}</Tag>
                              </Space>
                            </div>
                          </div>
                        </List.Item>
                      )}
                    />
                  ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前还没有累计到打印文件频次" />
                  )}
                </Card>
              </Col>
            </Row>
          </>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="运行日志已接通，等设备上报几轮后，这里会开始出现机器工时、空闲时长和高频图纸排行。"
          />
        )}
      </Card>

      {account && stats.realtimeMissing > 0 && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message={`当前有 ${stats.realtimeMissing} 台设备未返回完整云端实时明细`}
          description="页面已优先展示拓竹云可获取的基础状态，并在有本地排产任务时补充任务名、订单号、开始时间和预计剩余时长。"
        />
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
        <Space size={8} wrap>
          <Tooltip
            title={
              `只有当你停留在设备页且页面处于前台时，才会自动刷新。页面每 ${LOCAL_REFRESH_MS / 1000} 秒从本地服务刷新一次；` +
              `拓竹云设备清单仅做低频同步（MQTT 已连接时约每 ${CLOUD_SYNC_CONNECTED_MS / 60000} 分钟一次，未连接时约每 ${CLOUD_SYNC_FALLBACK_MS / 60000} 分钟一次）。`
            }
          >
            <Tag color={isPageActive ? (account?.realtime?.connected ? 'success' : 'processing') : 'default'} style={{ margin: 0, cursor: 'help' }}>
              {isPageActive ? '前台自动刷新中' : '自动刷新已暂停'}
            </Tag>
          </Tooltip>
          {lastUiRefreshAt && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              最近刷新 {dayjs(lastUiRefreshAt).fromNow()}
            </Text>
          )}
        </Space>

        <Space>
          <Button icon={<FundProjectionScreenOutlined />} onClick={() => navigate('/devices/monitor')}>
            监控大屏
          </Button>
          <Button icon={<ReloadOutlined />} onClick={handleManualRefresh} loading={loading}>手动刷新</Button>
          <Button icon={<PlusOutlined />} onClick={openCreate}>手动添加</Button>
        </Space>
      </div>

      <Row gutter={[16, 16]}>
        {visibleMachines.map(m => (
          <Col key={m.id} xs={24} sm={12} lg={8} xl={6}>
            <PrinterCard machine={m} onEdit={openEdit} onDelete={handleDelete} onOpenDetail={openDetail} />
          </Col>
        ))}
        {!loading && machines.length === 0 && (
          <Col span={24}>
            <div style={{ textAlign: 'center', padding: '60px 0', color: '#bfbfbf' }}>
              <PrinterOutlined style={{ fontSize: 56 }} />
              <div style={{ marginTop: 16 }}>{account ? '暂无设备，点击「同步设备」' : '请先连接账号以自动发现设备'}</div>
            </div>
          </Col>
        )}
      </Row>

      {machines.length > cardPageSize && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
          <Pagination
            size="small"
            current={cardPage}
            pageSize={cardPageSize}
            total={machines.length}
            showSizeChanger
            responsive
            pageSizeOptions={DEVICE_PAGE_SIZE_OPTIONS.map(String)}
            showTotal={(total, range) => `${range[0]}-${range[1]} / ${total} 台`}
            onChange={(page, size) => {
              setCardPage(page);
              if (size !== cardPageSize) setCardPageSize(size);
            }}
          />
        </div>
      )}

      <DeviceDetailDrawer
        machine={detailMachineView}
        open={!!detailId}
        onClose={() => setDetailId(null)}
        onEdit={openEdit}
        onAction={handleDeviceAction}
        actionLoading={actionLoading}
        mqttConnected={!!account?.realtime?.connected}
        detailLoading={detailLoading}
      />

      {/* ── 连接账号弹窗 ── */}
      <Modal
        title="连接打印机账号"
        open={loginOpen}
        onCancel={() => { setLoginOpen(false); resetLoginState(); }}
        footer={null}
        width={520}
        destroyOnClose
      >
        <Tabs defaultActiveKey="code" items={[
          {
            key: 'code',
            label: <span><MobileOutlined /> 验证码登录</span>,
            children: (
              <Form form={codeForm} layout="vertical" initialValues={{ region: 1 }}>
                <Alert
                  type={isPhoneCodeLogin ? 'warning' : 'info'}
                  showIcon
                  style={{ marginBottom: 16 }}
                  message={isPhoneCodeLogin ? '手机号验证码可能会触发拓竹人机验证' : '邮箱验证码可直接在这里完成登录'}
                  description={
                    isPhoneCodeLogin
                      ? '如果发送验证码时提示需要人机验证，这是拓竹当前的限制。可继续使用“浏览器登录”完成手机验证码登录，或改用“直接粘贴 Token”。'
                      : '输入账号后发送验证码，再填写收到的验证码即可直接连接并同步设备。'
                  }
                />
                <Form.Item
                  name="account"
                  label="手机号或邮箱"
                  rules={[{ required: true, message: '请输入手机号或邮箱' }]}
                >
                  <Input placeholder="13800138000 或 name@example.com" prefix={<UserOutlined />} autoFocus />
                </Form.Item>
                <Row gutter={8}>
                  <Col span={16}>
                    <Form.Item
                      name="code"
                      label="验证码"
                      rules={[{ required: true, message: '请输入验证码' }]}
                    >
                      <Input placeholder="请输入收到的验证码" />
                    </Form.Item>
                  </Col>
                  <Col span={8}>
                    <Button
                      block
                      style={{ marginTop: 30 }}
                      onClick={handleSendCode}
                      loading={sendingCode}
                      disabled={codeCooldown > 0}
                    >
                      {codeCooldown > 0 ? `${codeCooldown}s` : '发送验证码'}
                    </Button>
                  </Col>
                </Row>
                <Form.Item name="region" label="服务区域" initialValue={1}>
                  <Select options={[
                    { value: 1, label: '中国大陆（bambulab.cn）' },
                    { value: 0, label: '海外（bambulab.com）' },
                  ]} />
                </Form.Item>
                <Button type="primary" loading={loginLoading} onClick={handleCodeConnect} block>
                  登录并同步设备
                </Button>
              </Form>
            ),
          },
          {
            key: 'browser',
            label: <span><GlobalOutlined /> 浏览器登录</span>,
            children: (
              <div>
                <Steps
                  size="small"
                  current={loginStep}
                  style={{ marginBottom: 20 }}
                  items={[
                    { title: '打开登录页' },
                    { title: '完成登录' },
                    { title: '复制 Token' },
                  ]}
                />

                {loginStep === 0 && (
                  <div style={{ textAlign: 'center', padding: '8px 0 16px' }}>
                    <Paragraph type="secondary" style={{ marginBottom: 20 }}>
                      点击下方按钮，在新窗口中用手机验证码正常登录拓竹账号
                    </Paragraph>
                    <Button
                      type="primary"
                      size="large"
                      icon={<GlobalOutlined />}
                      onClick={openLoginWindow}
                    >
                      打开拓竹登录页
                    </Button>
                  </div>
                )}

                {loginStep === 1 && (
                  <div>
                    <Alert
                      type="info"
                      showIcon
                      message="请在弹出的窗口中完成登录"
                      description="支持手机验证码、密码等所有登录方式，登录成功后回到这里"
                      style={{ marginBottom: 16 }}
                    />
                    <div style={{ background: '#f5f5f5', borderRadius: 8, padding: 16, marginBottom: 16 }}>
                      <Text strong style={{ display: 'block', marginBottom: 8 }}>登录完成后，按以下步骤获取 Token：</Text>
                      <ol style={{ margin: 0, paddingLeft: 20, lineHeight: '28px', fontSize: 13 }}>
                        <li>在登录页按 <Tag>F12</Tag> 打开开发者工具</li>
                        <li>点击顶部 <Tag>Application</Tag>（应用程序）标签</li>
                        <li>左侧展开 <Tag>Cookies</Tag> → 点击 <Tag>https://bambulab.cn</Tag></li>
                        <li>在右侧找到 <Text code>token</Text> 行，双击 Value 列全选并复制</li>
                      </ol>
                    </div>
                    <Button onClick={() => setLoginStep(2)} type="link" style={{ padding: 0 }}>
                      已复制 Token，下一步 →
                    </Button>
                  </div>
                )}

                {loginStep === 2 && (
                  <div>
                    <Alert type="success" showIcon message="登录成功！请粘贴复制的 Token" style={{ marginBottom: 16 }} />
                    <Form form={tokenForm} layout="vertical">
                      <Form.Item name="token" label="粘贴 Token" rules={[{ required: true, message: '请粘贴 Token' }]}>
                        <Input.TextArea
                          rows={3}
                          placeholder="eyJ..."
                          style={{ fontFamily: 'monospace', fontSize: 11 }}
                          autoFocus
                        />
                      </Form.Item>
                      <Form.Item name="region" label="服务区域" initialValue={1}>
                        <Select style={{ width: 200 }} options={[
                          { value: 1, label: '中国大陆（bambulab.cn）' },
                          { value: 0, label: '海外（bambulab.com）' },
                        ]} />
                      </Form.Item>
                    </Form>
                    <Space>
                      <Button onClick={() => setLoginStep(1)}>← 上一步</Button>
                      <Button type="primary" loading={loginLoading} onClick={handleTokenConnect} icon={<CheckOutlined />}>
                        连接并同步设备
                      </Button>
                    </Space>
                  </div>
                )}
              </div>
            ),
          },
          {
            key: 'token',
            label: <span><KeyOutlined /> 直接粘贴 Token</span>,
            children: (
              <Form form={tokenForm} layout="vertical">
                <Alert
                  type="info" showIcon style={{ marginBottom: 16 }}
                  message="已有 Token？直接粘贴"
                  description="Token 通常以 eyJ 开头，有效期数周至数月"
                />
                <Form.Item name="token" label="Token" rules={[{ required: true, message: '请粘贴 Token' }]}>
                  <Input.TextArea rows={4} placeholder="eyJ..." style={{ fontFamily: 'monospace', fontSize: 11 }} />
                </Form.Item>
                <Form.Item name="label" label="备注名称（选填）">
                  <Input placeholder="我的拓竹账号" prefix={<UserOutlined />} />
                </Form.Item>
                <Form.Item name="region" label="服务区域" initialValue={1}>
                  <Select options={[
                    { value: 1, label: '中国大陆（bambulab.cn）' },
                    { value: 0, label: '海外（bambulab.com）' },
                  ]} style={{ width: 220 }} />
                </Form.Item>
                <Button type="primary" loading={loginLoading} onClick={handleTokenConnect} block>
                  连接并同步设备
                </Button>
              </Form>
            ),
          },
        ]} />
      </Modal>

      {/* ── 手动添加/编辑设备 ── */}
      <Modal
        title={editRecord ? '编辑设备' : '手动添加设备'}
        open={machineFormOpen}
        onCancel={() => setMachineFormOpen(false)}
        onOk={handleMachineSubmit}
        destroyOnClose width={560}
      >
        <Form form={machineForm} layout="vertical" style={{ marginTop: 8 }}>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="code" label="设备编号" rules={[{ required: true }]}><Input placeholder="FDM-001" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="name" label="设备名称" rules={[{ required: true }]}><Input placeholder="FDM打印机1号" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="type" label="设备类型">
                <Select options={machineTypes.map(t => ({ value: t, label: t }))} allowClear />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="brand" label="品牌"><Input placeholder="Bambu Lab" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="model" label="型号"><Input placeholder="X1 Carbon" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="build_volume" label="打印体积"><Input placeholder="256x256x256mm" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="location" label="位置"><Input placeholder="车间A区" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="ip_address" label="IP 地址（选填）">
                <Input placeholder="192.168.1.101" style={{ fontFamily: 'monospace' }} />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item name="supported_materials" label="支持材料"><Input placeholder="PLA, ABS, PETG..." /></Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item name="notes" label="备注"><Input.TextArea rows={2} /></Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>
    </div>
  );
}
