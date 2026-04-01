import React, { useState, useEffect, useRef } from 'react';
import { Card, DatePicker, Button, Tag, Typography, Tooltip, Space, Empty } from 'antd';
import { productionApi } from '../../api';
import dayjs from 'dayjs';

const { RangePicker } = DatePicker;
const { Text } = Typography;

const STATUS_COLORS: Record<string, string> = {
  pending: '#d9d9d9',
  preparing: '#91d5ff',
  printing: '#1890ff',
  post_process: '#722ed1',
  completed: '#52c41a',
  paused: '#faad14',
  failed: '#ff4d4f',
};

const STATUS_LABELS: Record<string, string> = {
  pending: '待排产', preparing: '准备中', printing: '打印中',
  post_process: '后处理', completed: '已完成', paused: '暂停', failed: '失败',
};

const ROW_HEIGHT = 44;
const HEADER_HEIGHT = 50;
const LEFT_WIDTH = 160;
const HOUR_WIDTH = 40;

export default function GanttChart() {
  const [ganttData, setGanttData] = useState<any>({ plans: [], machines: [] });
  const [dateRange, setDateRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs(), dayjs().add(6, 'day')]);
  const containerRef = useRef<HTMLDivElement>(null);

  const fetchGantt = async () => {
    const res: any = await productionApi.gantt({
      date_from: dateRange[0].format('YYYY-MM-DD'),
      date_to: dateRange[1].format('YYYY-MM-DD'),
    });
    setGanttData(res.data);
  };

  useEffect(() => { fetchGantt(); }, [dateRange[0].format('YYYY-MM-DD'), dateRange[1].format('YYYY-MM-DD')]);

  const startTime = dateRange[0].startOf('day');
  const endTime = dateRange[1].endOf('day');
  const totalHours = endTime.diff(startTime, 'hour');
  const totalWidth = totalHours * HOUR_WIDTH;

  // Generate hour columns
  const hours: dayjs.Dayjs[] = [];
  for (let i = 0; i < totalHours; i += 6) {
    hours.push(startTime.add(i, 'hour'));
  }

  const getBarStyle = (plan: any): React.CSSProperties | null => {
    if (!plan.planned_start || !plan.planned_end) return null;
    const start = dayjs(plan.planned_start);
    const end = dayjs(plan.planned_end);
    const left = start.diff(startTime, 'minute') / 60 * HOUR_WIDTH;
    const width = Math.max(end.diff(start, 'minute') / 60 * HOUR_WIDTH, 20);
    if (left + width < 0 || left > totalWidth) return null;
    return {
      position: 'absolute',
      left: Math.max(0, left),
      width: Math.min(width, totalWidth - Math.max(0, left)),
      top: 8,
      height: ROW_HEIGHT - 16,
      background: STATUS_COLORS[plan.status] || '#1890ff',
      borderRadius: 4,
      cursor: 'pointer',
      overflow: 'hidden',
      display: 'flex',
      alignItems: 'center',
      paddingLeft: 6,
      minWidth: 4,
    };
  };

  const machines = ganttData.machines;
  const plans = ganttData.plans;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <RangePicker
          value={dateRange}
          onChange={(dates) => dates && setDateRange(dates as [dayjs.Dayjs, dayjs.Dayjs])}
        />
        <Button onClick={fetchGantt}>刷新</Button>
        <Space>
          {Object.entries(STATUS_LABELS).map(([k, label]) => (
            <span key={k} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
              <span style={{ width: 12, height: 12, background: STATUS_COLORS[k], borderRadius: 2, display: 'inline-block' }} />
              {label}
            </span>
          ))}
        </Space>
      </div>

      <Card bodyStyle={{ padding: 0, overflow: 'auto' }}>
        <div style={{ display: 'flex', minWidth: LEFT_WIDTH + totalWidth }}>
          {/* 左侧设备列 */}
          <div style={{ width: LEFT_WIDTH, flexShrink: 0, borderRight: '1px solid #f0f0f0', zIndex: 2, background: '#fff' }}>
            <div style={{ height: HEADER_HEIGHT, borderBottom: '1px solid #f0f0f0', display: 'flex', alignItems: 'center', paddingLeft: 12, fontWeight: 600, color: '#666', fontSize: 13 }}>
              设备
            </div>
            {machines.map((m: any) => (
              <div key={m.id} style={{ height: ROW_HEIGHT, borderBottom: '1px solid #f9f9f9', display: 'flex', alignItems: 'center', paddingLeft: 12, gap: 6 }}>
                <Tag style={{ fontSize: 11, margin: 0 }}>{m.type || 'FDM'}</Tag>
                <Text style={{ fontSize: 13 }} ellipsis>{m.code}</Text>
              </div>
            ))}
          </div>

          {/* 右侧甘特区域 */}
          <div style={{ flex: 1, overflow: 'auto' }} ref={containerRef}>
            {/* 时间轴 */}
            <div style={{ height: HEADER_HEIGHT, borderBottom: '1px solid #f0f0f0', position: 'relative', display: 'flex' }}>
              {hours.map((h, i) => (
                <div key={i} style={{ width: HOUR_WIDTH * 6, borderRight: '1px solid #f0f0f0', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <Text style={{ fontSize: 11, color: '#999', paddingLeft: 4 }}>{h.format('MM-DD')}</Text>
                  <Text style={{ fontSize: 12, paddingLeft: 4 }}>{h.format('HH:mm')}</Text>
                </div>
              ))}
            </div>

            {/* 设备行 */}
            {machines.length === 0 ? (
              <Empty description="暂无设备数据" style={{ padding: 40 }} />
            ) : machines.map((m: any) => {
              const machinePlans = plans.filter((p: any) => p.machine_id === m.id);
              return (
                <div key={m.id} style={{ height: ROW_HEIGHT, borderBottom: '1px solid #f9f9f9', position: 'relative', background: '#fafafa' }}>
                  {/* 背景时间格 */}
                  {hours.map((h, i) => (
                    <div key={i} style={{ position: 'absolute', left: i * HOUR_WIDTH * 6, width: HOUR_WIDTH * 6, height: '100%', borderRight: '1px solid #f0f0f0' }} />
                  ))}
                  {/* 今天高亮 */}
                  {(() => {
                    const todayStart = dayjs().startOf('day').diff(startTime, 'minute') / 60 * HOUR_WIDTH;
                    const todayEnd = dayjs().endOf('day').diff(startTime, 'minute') / 60 * HOUR_WIDTH;
                    return todayStart < totalWidth && todayEnd > 0 ? (
                      <div style={{ position: 'absolute', left: Math.max(0, todayStart), width: todayEnd - Math.max(0, todayStart), height: '100%', background: 'rgba(24,144,255,0.05)' }} />
                    ) : null;
                  })()}
                  {/* 计划条 */}
                  {machinePlans.map((plan: any) => {
                    const style = getBarStyle(plan);
                    if (!style) return null;
                    return (
                      <Tooltip key={plan.id} title={
                        <div>
                          <div>{plan.plan_no}</div>
                          <div>订单: {plan.order_no}</div>
                          <div>客户: {plan.customer_name}</div>
                          <div>数量: {plan.quantity}</div>
                          <div>{STATUS_LABELS[plan.status]}</div>
                          <div>{dayjs(plan.planned_start).format('MM-DD HH:mm')} ~ {dayjs(plan.planned_end).format('MM-DD HH:mm')}</div>
                        </div>
                      }>
                        <div style={style}>
                          <Text style={{ fontSize: 11, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden' }}>
                            {plan.order_no} ×{plan.quantity}
                          </Text>
                        </div>
                      </Tooltip>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </Card>
    </div>
  );
}
