/**
 * 任务调度 —— 排产管理子页
 * 面向排产老大：创建任务、智能排产建议、机器分配、任务全局管理
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Table, Button, Space, Tag, Card, Typography, Modal, Form, Input,
  Select, InputNumber, DatePicker, Row, Col, Popconfirm, message,
  Checkbox, Statistic, Progress,
} from 'antd';
import {
  ThunderboltOutlined, PlusOutlined, DeleteOutlined, EditOutlined,
  PlayCircleOutlined, CheckOutlined, PauseOutlined, CloseOutlined,
} from '@ant-design/icons';
import { taskApi, productionApi, orderApi, modelApi } from '../../api';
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

export default function TaskScheduler() {
  const [list, setList]         = useState<any[]>([]);
  const [total, setTotal]       = useState(0);
  const [loading, setLoading]   = useState(false);
  const [page, setPage]         = useState(1);
  const [filters, setFilters]   = useState<any>({});
  const [stats, setStats]       = useState<any>({});

  const [createModal, setCreateModal]   = useState(false);
  const [editModal, setEditModal]       = useState(false);
  const [suggestModal, setSuggestModal] = useState(false);
  const [orderModal, setOrderModal]     = useState(false);
  const [activeRecord, setActiveRecord] = useState<any>(null);

  const [suggestions, setSuggestions]           = useState<any[]>([]);
  const [machineLoads, setMachineLoads]         = useState<any[]>([]);
  const [selectedSuggestions, setSelectedSuggestions] = useState<string[]>([]);
  const [suggestLoading, setSuggestLoading]     = useState(false);
  const [applyLoading, setApplyLoading]         = useState(false);

  const [createForm] = Form.useForm();
  const [editForm]   = Form.useForm();
  const [orderForm]  = Form.useForm();

  const [machines, setMachines] = useState<any[]>([]);
  const [orders, setOrders]     = useState<any[]>([]);
  const [models, setModels]     = useState<any[]>([]);

  useEffect(() => {
    productionApi.machines().then((r: any) => setMachines(r.data || []));
    orderApi.list({ pageSize: 200 }).then((r: any) => setOrders(r.data.list || []));
    modelApi.list({ pageSize: 500 }).then((r: any) => setModels(r.data.list || []));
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

  const refresh = () => { fetchList(); fetchStats(); };

  const handleStatusChange = async (id: string, status: string) => {
    await taskApi.update(id, { status });
    message.success('状态已更新'); refresh();
  };

  const handleDelete = async (id: string) => {
    await taskApi.delete(id); message.success('删除成功'); refresh();
  };

  const handleCreate = async () => {
    const v = await createForm.validateFields();
    if (v.due_date) v.due_date = v.due_date.format('YYYY-MM-DD');
    await taskApi.create(v);
    message.success('任务创建成功');
    setCreateModal(false); createForm.resetFields(); refresh();
  };

  const openEdit = (r: any) => {
    setActiveRecord(r);
    editForm.setFieldsValue({
      product_name: r.product_name, quantity: r.quantity, machine_id: r.machine_id,
      priority: r.priority, due_date: r.due_date ? dayjs(r.due_date) : undefined,
      estimated_minutes: r.estimated_minutes, color_config: r.color_config,
      notes: r.notes, model_file_id: r.model_file_id,
    });
    setEditModal(true);
  };

  const handleEdit = async () => {
    const v = await editForm.validateFields();
    if (v.due_date) v.due_date = v.due_date.format('YYYY-MM-DD');
    await taskApi.update(activeRecord.id, v);
    message.success('更新成功'); setEditModal(false); refresh();
  };

  const handleSuggest = async () => {
    setSuggestLoading(true);
    try {
      const r: any = await taskApi.suggest();
      setSuggestions(r.data.suggestions || []);
      setMachineLoads(r.data.machine_loads || []);
      setSelectedSuggestions((r.data.suggestions || []).map((s: any) => s.task_id));
      setSuggestModal(true);
    } finally { setSuggestLoading(false); }
  };

  const handleApply = async () => {
    const toApply = suggestions
      .filter(s => selectedSuggestions.includes(s.task_id))
      .map(s => ({ task_id: s.task_id, machine_id: s.suggested_machine_id }));
    if (!toApply.length) return message.warning('请选择要应用的建议');
    setApplyLoading(true);
    try {
      await taskApi.applySuggestions({ assignments: toApply });
      message.success(`已应用 ${toApply.length} 条建议`);
      setSuggestModal(false); refresh();
    } finally { setApplyLoading(false); }
  };

  const handleBatchFromOrder = async () => {
    const v = await orderForm.validateFields();
    const r: any = await taskApi.batchCreateFromOrder(v.order_id);
    message.success(r.message || '批量创建成功');
    setOrderModal(false); orderForm.resetFields(); refresh();
  };

  const today = dayjs().format('YYYY-MM-DD');

  const pendingCount  = stats.byStatus?.find((s: any) => s.status === 'pending')?.cnt || 0;
  const assignedCount = (stats.byStatus?.find((s: any) => s.status === 'assigned')?.cnt || 0)
                      + (stats.byStatus?.find((s: any) => s.status === 'printing')?.cnt || 0);
  const overdueCount  = stats.overdue || 0;

  // 机器利用率最高的百分比（用于 Progress）
  const maxLoad = Math.max(...(stats.machineUtilization || []).map((m: any) => m.load_minutes || 0), 1);

  const taskFormFields = (form: any) => (
    <>
      <Row gutter={16}>
        <Col span={16}>
          <Form.Item name="product_name" label="产品名称" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item name="quantity" label="数量" initialValue={1}>
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
        </Col>
      </Row>
      <Row gutter={16}>
        <Col span={12}>
          <Form.Item name="machine_id" label="分配机器">
            <Select placeholder="选择机器（可选）" allowClear showSearch
              filterOption={(i, o) => (o?.label as string)?.includes(i)}
              options={machines.map(m => ({ value: m.id, label: m.name }))} />
          </Form.Item>
        </Col>
        <Col span={12}>
          <Form.Item name="priority" label="优先级" initialValue={5}>
            <Select options={Object.entries(PRIORITY_CONFIG).map(([k, v]) => ({ value: Number(k), label: v.label }))} />
          </Form.Item>
        </Col>
      </Row>
      <Row gutter={16}>
        <Col span={12}>
          <Form.Item name="due_date" label="截止日期">
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
        </Col>
        <Col span={12}>
          <Form.Item name="estimated_minutes" label="预计时长（分钟）">
            <InputNumber min={1} style={{ width: '100%' }} placeholder="如 120 = 2小时" />
          </Form.Item>
        </Col>
      </Row>
      <Form.Item name="model_file_id" label="关联模型文件">
        <Select placeholder="搜索模型（可选）" allowClear showSearch
          filterOption={(i, o) => (o?.label as string)?.toLowerCase().includes(i.toLowerCase())}
          options={models.map(m => ({ value: m.id, label: m.original_name || m.name }))} />
      </Form.Item>
      <Form.Item name="color_config" label="颜色/耗材">
        <Input placeholder="如 PLA白色/PLA黑色" />
      </Form.Item>
      <Form.Item name="notes" label="备注">
        <Input.TextArea rows={2} />
      </Form.Item>
    </>
  );

  const columns = [
    {
      title: '状态', dataIndex: 'status', width: 95,
      render: (v: string) => { const c = STATUS_CONFIG[v] || { label: v, color: 'default' }; return <Tag color={c.color}>{c.label}</Tag>; },
    },
    { title: '产品', dataIndex: 'product_name', ellipsis: true, width: 160 },
    {
      title: '关联订单', dataIndex: 'order_no', width: 110,
      render: (v: string) => v ? <Tag color="purple">{v}</Tag> : <Text type="secondary">-</Text>,
    },
    {
      title: '机器', dataIndex: 'machine_name', width: 130,
      render: (v: string) => v || <Text type="secondary">未分配</Text>,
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
      title: '操作', width: 170, fixed: 'right' as const,
      render: (_: any, r: any) => (
        <Space size={3}>
          {(r.status === 'pending' || r.status === 'assigned') && (
            <Button size="small" type="primary" icon={<PlayCircleOutlined />} title="开始打印"
              onClick={() => handleStatusChange(r.id, 'printing')} />
          )}
          {r.status === 'printing' && <>
            <Button size="small" icon={<CheckOutlined />} style={{ color: '#52c41a', borderColor: '#52c41a' }} title="完成"
              onClick={() => handleStatusChange(r.id, 'done')} />
            <Button size="small" icon={<PauseOutlined />} title="暂停"
              onClick={() => handleStatusChange(r.id, 'paused')} />
            <Button size="small" danger icon={<CloseOutlined />} title="失败"
              onClick={() => handleStatusChange(r.id, 'failed')} />
          </>}
          {r.status === 'paused' && (
            <Button size="small" type="primary" icon={<PlayCircleOutlined />} title="继续"
              onClick={() => handleStatusChange(r.id, 'printing')} />
          )}
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)} />
          <Popconfirm title="确认删除？" onConfirm={() => handleDelete(r.id)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {/* 顶部：统计 + 机器负载 */}
      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={4}><Card size="small"><Statistic title="待排产" value={pendingCount} valueStyle={{ color: '#fa8c16' }} /></Card></Col>
        <Col span={4}><Card size="small"><Statistic title="进行中" value={assignedCount} valueStyle={{ color: '#1890ff' }} /></Card></Col>
        <Col span={4}><Card size="small"><Statistic title="今日完成" value={stats.todayDone || 0} valueStyle={{ color: '#52c41a' }} /></Card></Col>
        <Col span={4}><Card size="small"><Statistic title="逾期" value={overdueCount} valueStyle={{ color: overdueCount > 0 ? '#ff4d4f' : undefined }} /></Card></Col>
        <Col span={8}>
          <Card size="small" title="机器负载" styles={{ body: { padding: '8px 12px' } }}>
            {(stats.machineUtilization || []).slice(0, 4).map((m: any) => (
              <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                <Text style={{ width: 80, fontSize: 11, flexShrink: 0 }} ellipsis>{m.name}</Text>
                <Progress size="small" percent={Math.round((m.load_minutes / maxLoad) * 100)}
                  showInfo={false} style={{ flex: 1 }} strokeColor={m.active_tasks > 0 ? '#1890ff' : '#d9d9d9'} />
                <Text style={{ fontSize: 11, color: '#888', width: 36, flexShrink: 0 }}>{fmtMins(m.load_minutes)}</Text>
              </div>
            ))}
          </Card>
        </Col>
      </Row>

      {/* 操作栏 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
        <Space>
          <Select placeholder="状态筛选" allowClear style={{ width: 120 }}
            options={Object.entries(STATUS_CONFIG).map(([k, v]) => ({ value: k, label: v.label }))}
            onChange={v => setFilters((f: any) => ({ ...f, status: v }))} />
          <Select placeholder="机器" allowClear showSearch style={{ width: 160 }}
            filterOption={(i, o) => (o?.label as string)?.includes(i)}
            options={machines.map(m => ({ value: m.id, label: m.name }))}
            onChange={v => setFilters((f: any) => ({ ...f, machine_id: v }))} />
        </Space>
        <Space>
          <Button icon={<ThunderboltOutlined />} type="primary" ghost loading={suggestLoading} onClick={handleSuggest}>
            智能排产建议
          </Button>
          <Button onClick={() => setOrderModal(true)}>从订单创建</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateModal(true)}>新建任务</Button>
        </Space>
      </div>

      {/* 任务列表 */}
      <Table dataSource={list} columns={columns} rowKey="id" loading={loading} size="small"
        scroll={{ x: 1050 }}
        pagination={{ current: page, pageSize: 20, total, showTotal: t => `共 ${t} 条`, onChange: setPage }} />

      {/* 新建 */}
      <Modal title="新建任务" open={createModal} onCancel={() => { setCreateModal(false); createForm.resetFields(); }}
        onOk={handleCreate} okText="创建" width={640} destroyOnClose>
        <Form form={createForm} layout="vertical">{taskFormFields(createForm)}</Form>
      </Modal>

      {/* 编辑 */}
      <Modal title="编辑任务" open={editModal} onCancel={() => { setEditModal(false); editForm.resetFields(); }}
        onOk={handleEdit} okText="保存" width={640} destroyOnClose>
        <Form form={editForm} layout="vertical">{taskFormFields(editForm)}</Form>
      </Modal>

      {/* 从订单批量创建 */}
      <Modal title="从订单批量创建任务" open={orderModal}
        onCancel={() => { setOrderModal(false); orderForm.resetFields(); }}
        onOk={handleBatchFromOrder} okText="创建任务" destroyOnClose>
        <Form form={orderForm} layout="vertical">
          <Form.Item name="order_id" label="选择订单" rules={[{ required: true }]}>
            <Select placeholder="搜索订单号" showSearch
              filterOption={(i, o) => (o?.label as string)?.includes(i)}
              options={orders.map(o => ({ value: o.id, label: `${o.order_no} — ${o.customer_name || ''}` }))} />
          </Form.Item>
          <Text type="secondary">将为订单中的每个明细自动创建生产任务，截止日期取订单交货日期。</Text>
        </Form>
      </Modal>

      {/* 智能排产建议 */}
      <Modal
        title={<Space><ThunderboltOutlined style={{ color: '#fa8c16' }} />智能排产建议</Space>}
        open={suggestModal} onCancel={() => setSuggestModal(false)} width={820}
        footer={[
          <Button key="cancel" onClick={() => setSuggestModal(false)}>取消</Button>,
          <Button key="apply" type="primary" loading={applyLoading} onClick={handleApply}>
            应用选中建议（{selectedSuggestions.length}）
          </Button>,
        ]}
      >
        {suggestions.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px 0', color: '#999' }}>
            <ThunderboltOutlined style={{ fontSize: 36, marginBottom: 12, display: 'block' }} />
            <div>暂无待排产任务，所有任务已分配机器</div>
          </div>
        ) : (
          <>
            <Space style={{ marginBottom: 8 }}>
              <Button size="small" onClick={() => setSelectedSuggestions(suggestions.map(s => s.task_id))}>全选</Button>
              <Button size="small" onClick={() => setSelectedSuggestions([])}>全不选</Button>
            </Space>
            <Table
              dataSource={suggestions} rowKey="task_id" size="small" pagination={false}
              columns={[
                { title: '', width: 36, render: (_: any, r: any) => (
                  <Checkbox checked={selectedSuggestions.includes(r.task_id)}
                    onChange={e => setSelectedSuggestions(prev =>
                      e.target.checked ? [...prev, r.task_id] : prev.filter(id => id !== r.task_id))} />
                )},
                { title: '任务', dataIndex: 'task_name', ellipsis: true },
                { title: '建议机器', dataIndex: 'suggested_machine_name',
                  render: (v: string) => <Tag color="blue">{v}</Tag> },
                { title: '机器当前负载', render: (_: any, r: any) => {
                  const ml = machineLoads.find(m => m.machine_id === r.suggested_machine_id);
                  return fmtMins(ml?.current_minutes);
                }},
                { title: '原因', dataIndex: 'reason', ellipsis: true },
              ]}
            />
            <Row gutter={8} style={{ marginTop: 16 }}>
              {machineLoads.map(ml => (
                <Col key={ml.machine_id} span={6}>
                  <Card size="small" style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 4 }}>{ml.name}</div>
                    <div style={{ fontSize: 11, color: '#888' }}>当前 {fmtMins(ml.current_minutes)}</div>
                    <div style={{ fontSize: 11, color: '#1890ff' }}>排产后 {fmtMins(ml.suggested_minutes)}</div>
                  </Card>
                </Col>
              ))}
            </Row>
          </>
        )}
      </Modal>
    </div>
  );
}
