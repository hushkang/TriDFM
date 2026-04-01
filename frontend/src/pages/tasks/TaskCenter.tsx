/**
 * 任务中心 —— 操作员视角
 * 只看自己要做的事：查看任务、更新状态、查看关联图纸
 * 创建/分配/智能排产 → 排产管理 > 任务调度
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Table, Button, Space, Tag, Card, Typography, Select, DatePicker,
  Row, Col, Statistic, Tooltip, message, Modal,
} from 'antd';
import {
  PlayCircleOutlined, CheckOutlined, PauseOutlined, CloseOutlined,
  EyeOutlined, ReloadOutlined,
} from '@ant-design/icons';
import { taskApi, productionApi, modelApi } from '../../api';
import ModelViewer3D from '../models/ModelViewer3D';
import dayjs from 'dayjs';

const { Text } = Typography;

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  pending:  { label: '待处理', color: 'default' },
  assigned: { label: '已分配', color: 'blue' },
  printing: { label: '打印中', color: 'processing' },
  done:     { label: '已完成', color: 'success' },
  failed:   { label: '失败',   color: 'error' },
  paused:   { label: '已暂停', color: 'warning' },
};

const PRIORITY_CONFIG: Record<number, { label: string; color: string }> = {
  1: { label: 'P1 紧急', color: 'red' },
  3: { label: 'P3 高',   color: 'orange' },
  5: { label: 'P5 正常', color: 'blue' },
  8: { label: 'P8 低',   color: 'default' },
};

function fmtMins(mins: number | null | undefined) {
  if (!mins) return '-';
  const h = Math.floor(mins / 60), m = mins % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h${m}m`;
}

export default function TaskCenter() {
  const [list, setList]       = useState<any[]>([]);
  const [total, setTotal]     = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage]       = useState(1);
  const [filters, setFilters] = useState<any>({ status: 'assigned' }); // 默认只看已分配
  const [stats, setStats]     = useState<any>({});
  const [machines, setMachines] = useState<any[]>([]);

  // 图纸预览
  const [viewerOpen, setViewerOpen]   = useState(false);
  const [viewerUrl, setViewerUrl]     = useState('');
  const [viewerType, setViewerType]   = useState('');
  const [viewerName, setViewerName]   = useState('');

  useEffect(() => {
    productionApi.machines().then((r: any) => setMachines(r.data || []));
  }, []);

  const fetchStats = useCallback(async () => {
    try { const r: any = await taskApi.stats(); setStats(r.data || {}); } catch { /* ignore */ }
  }, []);

  const fetchList = useCallback(async () => {
    setLoading(true);
    try {
      const r: any = await taskApi.list({ page, pageSize: 20, ...filters });
      setList(r.data.list || []); setTotal(r.data.total || 0);
    } finally { setLoading(false); }
  }, [page, filters]);

  useEffect(() => { fetchList(); fetchStats(); }, [fetchList, fetchStats]);

  const handleStatusChange = async (id: string, status: string) => {
    try {
      await taskApi.update(id, { status });
      message.success('状态已更新');
      fetchList(); fetchStats();
    } catch { message.error('更新失败'); }
  };

  const openModelViewer = async (record: any) => {
    if (!record.model_file_id) return message.info('该任务未关联图纸');
    try {
      const r: any = await modelApi.viewUrl(record.model_file_id);
      setViewerUrl(r.data.url);
      setViewerType(record.model_name?.split('.').pop() || '3mf');
      setViewerName(record.model_name || '');
      setViewerOpen(true);
    } catch { message.error('无法加载图纸'); }
  };

  const today = dayjs().format('YYYY-MM-DD');

  const pendingCount  = stats.byStatus?.find((s: any) => s.status === 'pending')?.cnt || 0;
  const printingCount = stats.byStatus?.find((s: any) => s.status === 'printing')?.cnt || 0;
  const assignedCount = stats.byStatus?.find((s: any) => s.status === 'assigned')?.cnt || 0;
  const overdueCount  = stats.overdue || 0;

  const columns = [
    {
      title: '状态', dataIndex: 'status', width: 95,
      render: (v: string) => { const c = STATUS_CONFIG[v] || { label: v, color: 'default' }; return <Tag color={c.color}>{c.label}</Tag>; },
    },
    {
      title: '产品', dataIndex: 'product_name', ellipsis: true,
      render: (v: string, r: any) => (
        <div>
          <div>{v}</div>
          {r.color_config && <Text style={{ fontSize: 11, color: '#888' }}>{r.color_config}</Text>}
        </div>
      ),
    },
    {
      title: '数量', dataIndex: 'quantity', width: 60,
      render: (v: number) => <Text strong>{v}</Text>,
    },
    {
      title: '关联图纸', dataIndex: 'model_name', width: 140,
      render: (v: string, r: any) => r.model_file_id ? (
        <Button type="link" size="small" icon={<EyeOutlined />} style={{ padding: 0 }}
          onClick={() => openModelViewer(r)}>
          {v ? v.replace(/\.[^.]+$/, '') : '查看'}
        </Button>
      ) : <Text type="secondary">-</Text>,
    },
    {
      title: '机器', dataIndex: 'machine_name', width: 120,
      render: (v: string) => v ? <Tag color="geekblue">{v}</Tag> : <Text type="secondary">未分配</Text>,
    },
    {
      title: '优先级', dataIndex: 'priority', width: 90,
      render: (v: number) => { const c = PRIORITY_CONFIG[v] || { label: `P${v}`, color: 'default' }; return <Tag color={c.color}>{c.label}</Tag>; },
    },
    { title: '预计时长', dataIndex: 'estimated_minutes', width: 90, render: fmtMins },
    {
      title: '截止', dataIndex: 'due_date', width: 90,
      render: (v: string, r: any) => {
        if (!v) return <Text type="secondary">-</Text>;
        const overdue = v < today && r.status !== 'done' && r.status !== 'failed';
        return <Text style={overdue ? { color: '#ff4d4f', fontWeight: 600 } : {}}>{dayjs(v).format('MM-DD')}</Text>;
      },
    },
    {
      title: '操作', width: 140, fixed: 'right' as const,
      render: (_: any, r: any) => (
        <Space size={4}>
          {(r.status === 'pending' || r.status === 'assigned') && (
            <Tooltip title="开始打印">
              <Button size="small" type="primary" icon={<PlayCircleOutlined />}
                onClick={() => handleStatusChange(r.id, 'printing')} />
            </Tooltip>
          )}
          {r.status === 'printing' && <>
            <Tooltip title="标记完成">
              <Button size="small" icon={<CheckOutlined />}
                style={{ color: '#52c41a', borderColor: '#52c41a' }}
                onClick={() => handleStatusChange(r.id, 'done')} />
            </Tooltip>
            <Tooltip title="暂停">
              <Button size="small" icon={<PauseOutlined />}
                onClick={() => handleStatusChange(r.id, 'paused')} />
            </Tooltip>
            <Tooltip title="打印失败">
              <Button size="small" danger icon={<CloseOutlined />}
                onClick={() => handleStatusChange(r.id, 'failed')} />
            </Tooltip>
          </>}
          {r.status === 'paused' && (
            <Tooltip title="继续打印">
              <Button size="small" type="primary" icon={<PlayCircleOutlined />}
                onClick={() => handleStatusChange(r.id, 'printing')} />
            </Tooltip>
          )}
        </Space>
      ),
    },
  ];

  return (
    <div>
      {/* 统计栏 */}
      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={6}><Card size="small"><Statistic title="待处理" value={pendingCount} valueStyle={{ color: '#fa8c16' }} /></Card></Col>
        <Col span={6}><Card size="small"><Statistic title="已分配待开始" value={assignedCount} valueStyle={{ color: '#1890ff' }} /></Card></Col>
        <Col span={6}><Card size="small"><Statistic title="打印中" value={printingCount} valueStyle={{ color: '#13c2c2' }} /></Card></Col>
        <Col span={6}><Card size="small"><Statistic title="逾期" value={overdueCount} valueStyle={{ color: overdueCount > 0 ? '#ff4d4f' : undefined }} /></Card></Col>
      </Row>

      {/* 筛选栏 */}
      <Card size="small" style={{ marginBottom: 12 }}>
        <Row gutter={[12, 8]} align="middle">
          <Col flex="150px">
            <Select
              value={filters.status}
              style={{ width: '100%' }}
              allowClear
              placeholder="状态"
              options={[
                { value: 'assigned', label: '已分配' },
                { value: 'printing', label: '打印中' },
                { value: 'paused',   label: '已暂停' },
                { value: 'pending',  label: '待处理' },
                { value: 'done',     label: '已完成' },
                { value: 'failed',   label: '失败' },
              ]}
              onChange={v => { setPage(1); setFilters((f: any) => ({ ...f, status: v })); }}
            />
          </Col>
          <Col flex="180px">
            <Select
              placeholder="按机器筛选"
              style={{ width: '100%' }}
              allowClear
              showSearch
              filterOption={(i, o) => (o?.label as string)?.includes(i)}
              options={machines.map(m => ({ value: m.id, label: m.name }))}
              onChange={v => { setPage(1); setFilters((f: any) => ({ ...f, machine_id: v })); }}
            />
          </Col>
          <Col flex="130px">
            <DatePicker placeholder="截止日期从" style={{ width: '100%' }}
              onChange={v => setFilters((f: any) => ({ ...f, date_from: v ? v.format('YYYY-MM-DD') : undefined }))} />
          </Col>
          <Col flex="auto" />
          <Col>
            <Button icon={<ReloadOutlined />} onClick={() => { fetchList(); fetchStats(); }}>刷新</Button>
          </Col>
        </Row>
      </Card>

      <Card size="small">
        <div style={{ marginBottom: 8, color: '#888', fontSize: 12 }}>
          提示：新建任务 / 智能排产建议 请前往「排产管理 → 任务调度」
        </div>
        <Table
          dataSource={list} columns={columns} rowKey="id" loading={loading} size="small"
          scroll={{ x: 900 }}
          pagination={{ current: page, pageSize: 20, total, showTotal: t => `共 ${t} 条`, onChange: setPage }}
        />
      </Card>

      {/* 图纸预览弹窗 */}
      <Modal
        title={<Space><EyeOutlined />{viewerName} — 图纸预览</Space>}
        open={viewerOpen}
        onCancel={() => setViewerOpen(false)}
        footer={<Button onClick={() => setViewerOpen(false)}>关闭</Button>}
        width={900}
        destroyOnClose
      >
        {viewerUrl && (
          <ModelViewer3D url={viewerUrl} fileType={viewerType} fileName={viewerName} height={500} />
        )}
      </Modal>
    </div>
  );
}
