import { useCallback, useEffect, useRef, useState } from 'react';
import { devicesApi } from '../api';

const BOARD_REFRESH_MS = 20000;
const PAUSED_ALERT_REPEAT_MS = 10 * 60 * 1000;
const ALERT_VOICE_MODE_STORAGE_KEY = 'devices_monitor_alert_voice_mode';

type AlertVoiceMode = 'off' | 'paused' | 'paused_error';

function loadAlertVoiceMode(): AlertVoiceMode {
  if (typeof window === 'undefined') return 'paused';
  const raw = window.localStorage.getItem(ALERT_VOICE_MODE_STORAGE_KEY);
  if (raw === 'off' || raw === 'paused' || raw === 'paused_error') return raw;
  return 'paused';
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

function buildAlertNamesSummary(names: string[]) {
  if (names.length <= 3) return names.join('、');
  return `${names.slice(0, 3).join('、')} 等 ${names.length} 台`;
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

function getRoundedPausedReminderMinutes(pausedSinceAtMs: number, nowMs: number) {
  const elapsedMs = Math.max(nowMs - pausedSinceAtMs, PAUSED_ALERT_REPEAT_MS);
  return Math.max(Math.floor(elapsedMs / PAUSED_ALERT_REPEAT_MS) * 10, 10);
}

function buildPausedReminderSummary(items: Array<{ name: string; minutes: number }>) {
  if (items.length === 0) return '';
  const labels = items.map(item => `${item.name}（${fmtMinutesSpan(item.minutes)}）`);
  if (labels.length <= 3) return labels.join('、');
  return `${labels.slice(0, 3).join('、')} 等 ${items.length} 台`;
}

export default function GlobalDeviceAlerts() {
  const previousMonitorStatusRef = useRef<Map<string, string> | null>(null);
  const pausedAlertAtRef = useRef<Map<string, number>>(new Map());
  const pausedSinceAtRef = useRef<Map<string, number>>(new Map());
  const [machines, setMachines] = useState<any[]>([]);
  const [alertVoiceMode, setAlertVoiceMode] = useState<AlertVoiceMode>(() => loadAlertVoiceMode());
  const supportsSpeechAlert = typeof window !== 'undefined'
    && 'speechSynthesis' in window
    && 'SpeechSynthesisUtterance' in window;

  const fetchBoard = useCallback(async () => {
    try {
      const r: any = await devicesApi.monitorBoard({ attention_limit: 1 });
      setMachines(Array.isArray(r?.data?.machines) ? r.data.machines : []);
      setAlertVoiceMode(loadAlertVoiceMode());
    } catch {
      // Keep this silent so global polling does not disturb page interactions.
    }
  }, []);

  useEffect(() => {
    const syncVoiceMode = () => {
      setAlertVoiceMode(loadAlertVoiceMode());
    };

    window.addEventListener('storage', syncVoiceMode);
    window.addEventListener('device-alert-voice-mode-change', syncVoiceMode as EventListener);

    return () => {
      window.removeEventListener('storage', syncVoiceMode);
      window.removeEventListener('device-alert-voice-mode-change', syncVoiceMode as EventListener);
    };
  }, []);

  useEffect(() => {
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
    fetchBoard();
  }, [fetchBoard]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      fetchBoard();
    }, BOARD_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [fetchBoard]);

  const speakAlert = useCallback((text: string) => {
    if (!supportsSpeechAlert || !text) return;
    const synth = window.speechSynthesis;
    const utterance = new window.SpeechSynthesisUtterance(text);
    const voices = synth.getVoices?.() || [];
    const preferredVoice = voices.find(voice => /zh|cn/i.test(String(voice?.lang || '')))
      || voices.find(voice => /中文|Chinese/i.test(String(voice?.name || '')));

    utterance.lang = 'zh-CN';
    utterance.rate = 1.02;
    utterance.pitch = 1;
    utterance.volume = 1;

    if (preferredVoice) {
      utterance.voice = preferredVoice;
    }

    synth.cancel();
    synth.speak(utterance);
  }, [supportsSpeechAlert]);

  useEffect(() => {
    if (!Array.isArray(machines) || machines.length === 0) {
      previousMonitorStatusRef.current = new Map();
      pausedAlertAtRef.current = new Map();
      pausedSinceAtRef.current = new Map();
      return;
    }

    const nowMs = Date.now();
    const canSpeak = alertVoiceMode !== 'off';
    const previousStatusMap = previousMonitorStatusRef.current;
    const currentStatusMap = new Map<string, string>();
    const nextPausedAlertAtMap = new Map<string, number>();
    const nextPausedSinceAtMap = new Map<string, number>();
    const newPausedNames: string[] = [];
    const reminderPausedItems: Array<{ name: string; minutes: number }> = [];
    const newErrorNames: string[] = [];

    machines.forEach(machine => {
      const machineId = String(machine?.id || machine?.beehive_device_id || machine?.code || machine?.name || '');
      if (!machineId) return;

      const status = machine?.monitor_status || getDisplayStatus(machine);
      currentStatusMap.set(machineId, status);

      const previousStatus = previousStatusMap?.get(machineId);
      const machineName = String(machine?.name || machine?.code || machineId);
      const lastPausedAlertAt = pausedAlertAtRef.current.get(machineId);
      const lastPausedSinceAt = pausedSinceAtRef.current.get(machineId);

      if (status === 'paused' && previousStatus !== 'paused') {
        nextPausedSinceAtMap.set(machineId, nowMs);
        if (canSpeak) {
          newPausedNames.push(machineName);
          nextPausedAlertAtMap.set(machineId, nowMs);
        }
      } else if (status === 'paused') {
        const pausedSinceAt = lastPausedSinceAt ?? nowMs;
        nextPausedSinceAtMap.set(machineId, pausedSinceAt);
        if (lastPausedAlertAt == null) {
          if (canSpeak) {
            newPausedNames.push(machineName);
            nextPausedAlertAtMap.set(machineId, nowMs);
          }
        } else if (nowMs - lastPausedAlertAt >= PAUSED_ALERT_REPEAT_MS) {
          if (canSpeak) {
            reminderPausedItems.push({
              name: machineName,
              minutes: getRoundedPausedReminderMinutes(pausedSinceAt, nowMs),
            });
            nextPausedAlertAtMap.set(machineId, nowMs);
          } else {
            nextPausedAlertAtMap.set(machineId, lastPausedAlertAt);
          }
        } else if (lastPausedAlertAt != null) {
          nextPausedAlertAtMap.set(machineId, lastPausedAlertAt);
        }
      }

      if (alertVoiceMode === 'paused_error' && status === 'error' && previousStatus !== 'error') {
        newErrorNames.push(machineName);
      }
    });

    if (canSpeak) {
      const messages: string[] = [];

      if (newPausedNames.length > 0) {
        messages.push(`请注意，发现 ${newPausedNames.length} 台已暂停设备：${buildAlertNamesSummary(newPausedNames)}。`);
      }

      if (reminderPausedItems.length > 0) {
        messages.push(`请注意，以下暂停设备仍未恢复：${buildPausedReminderSummary(reminderPausedItems)}。`);
      }

      if (newErrorNames.length > 0) {
        messages.push(`请注意，发现 ${newErrorNames.length} 台故障设备：${buildAlertNamesSummary(newErrorNames)}。`);
      }

      if (messages.length > 0) {
        speakAlert(messages.join(' '));
      }
    }

    previousMonitorStatusRef.current = currentStatusMap;
    pausedAlertAtRef.current = nextPausedAlertAtMap;
    pausedSinceAtRef.current = nextPausedSinceAtMap;
  }, [alertVoiceMode, machines, speakAlert]);

  return null;
}
