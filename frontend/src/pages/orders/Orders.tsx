import React, { useState, useEffect } from 'react';
import {
  Table, Button, Space, Tag, Input, Select, DatePicker, Card, Typography,
  Modal, Popconfirm, message, Row, Col, Tooltip, Alert, Form, Divider,
} from 'antd';
import {
  PlusOutlined, SearchOutlined, DeleteOutlined, EyeOutlined,
  ReloadOutlined, ImportOutlined, SyncOutlined, CheckCircleOutlined,
  SettingOutlined, SaveOutlined,
} from '@ant-design/icons';
import { orderApi, import1688Api } from '../../api';
import { Order } from '../../types';
import dayjs from 'dayjs';
import OrderForm from './OrderForm';
import OrderDetail from './OrderDetail';

const { Title, Text } = Typography;
const { RangePicker } = DatePicker;

const statusOptions = [
  { value: 'pending',    label: '待确认', color: 'gold' },
  { value: 'confirmed',  label: '已确认', color: 'blue' },
  { value: 'processing', label: '生产中', color: 'processing' },
  { value: 'shipped',    label: '已发货', color: 'cyan' },
  { value: 'completed',  label: '已完成', color: 'success' },
  { value: 'cancelled',  label: '已取消', color: 'default' },
];

const typeOptions = [
  { value: 'online',    label: '线上' },
  { value: 'offline',   label: '线下工业' },
  { value: 'ecommerce', label: '电商' },
  { value: 'overseas',  label: '外贸' },
];

const priorityOptions = [
  { value: 'low',    label: '低',   color: 'default' },
  { value: 'normal', label: '普通', color: 'blue' },
  { value: 'high',   label: '高',   color: 'orange' },
  { value: 'urgent', label: '紧急', color: 'red' },
];

const paymentOptions = [
  { value: 'unpaid',  label: '未付款',   color: 'red' },
  { value: 'partial', label: '部分付款', color: 'orange' },
  { value: 'paid',    label: '已付款',   color: 'green' },
];

const statusColorMap: Record<string, string> = {
  pending: 'gold', confirmed: 'blue', processing: 'processing',
  shipped: 'cyan', completed: 'success', cancelled: 'default',
};
const statusLabelMap: Record<string, string> = {
  pending: '待确认', confirmed: '已确认', processing: '生产中',
  shipped: '已发货', completed: '已完成', cancelled: '已取消',
};

export default function Orders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [filters, setFilters] = useState<any>({});
  const [createVisible, setCreateVisible] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  // 1688 import
  const [importVisible, setImportVisible] = useState(false);
  const [step, setStep] = useState<'config' | 'preview' | 'done'>('config');
  const [configSaving, setConfigSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [previewRows, setPreviewRows] = useState<any[]>([]);
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const [importResult, setImportResult] = useState<any>(null);
  const [cfgForm] = Form.useForm();
  const [hasConfig, setHasConfig] = useState(false);

  const fetchOrders = async (params = {}) => {
    setLoading(true);
    try {
      const res: any = await orderApi.list({ page, pageSize, ...filters, ...params });
      setOrders(res.data.list);
      setTotal(res.data.total);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchOrders(); }, [page, filters]);

  const loadConfig = async () => {
    try {
      const res: any = await import1688Api.getConfig();
      if (res.data) {
        cfgForm.setFieldsValue({ app_key: res.data.app_key, app_secret: '', access_token: '' });
        setHasConfig(true);
      }
    } catch {}
  };

  const openImport = async () => {
    setStep('config');
    setPreviewRows([]);
    setImportResult(null);
    setSelectedRowKeys([]);
    setImportVisible(true);
    await loadConfig();
  };

  const handleSaveConfig = async () => {
    const vals = await cfgForm.validateFields();
    setConfigSaving(true);
    try {
      await import1688Api.saveConfig(vals);
      message.success('配置已保存');
      setHasConfig(true);
    } catch (e: any) {
      message.error(e?.response?.data?.message || '保存失败');
    } finally {
      setConfigSaving(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res: any = await import1688Api.sync({ page_size: 50 });
      const rows: any[] = res.data.rows || [];
      setPreviewRows(rows);
      setSelectedRowKeys(rows.map((_, i) => i).filter(i => !rows[i]._exists));
      setStep('preview');
      if (!rows.length) message.warning('未获取到订单数据，请检查配置和权限');
    } catch (e: any) {
      message.error(e?.response?.data?.message || '同步失败，请检查 AppKey 和 AccessToken');
    } finally {
      setSyncing(false);
    }
  };

  const handleExecute = async () => {
    const rows = (selectedRowKeys as number[]).map(k => previewRows[k]);
    if (!rows.length) { message.warning('请选择要导入的订单行'); return; }
    setExecuting(true);
    try {
      const res: any = await import1688Api.execute({ rows, skip_existing: true });
      setImportResult(res.data);
      setStep('done');
      fetchOrders();
    } catch (e: any) {
      message.error(e?.response?.data?.message || '导入失败');
    } finally {
      setExecuting(false);
    }
  };

  const handleDelete = async (id: string) => {
    await orderApi.delete(id);
    message.success('删除成功');
    fetchOrders();
  };

  const handleStatusChange = async (id: string, status: string) => {
    await orderApi.update(id, { status });
    message.success('状态已更新');
    fetchOrders();
  };

  const previewColumns = [
    {
      title: '订单编号', dataIndex: 'order_no', width: 160,
      render: (v: string, r: any) => (
        <Space size={4}>
          <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{v}</span>
          {r._exists && <Tag color="orange" style={{ fontSize: 10, lineHeight: '16px' }}>已存在</Tag>}
        </Space>
      ),
    },
    {
      title: '状态', dataIndex: 'status', width: 80,
      render: (v: string) => <Tag color={statusColorMap[v]}>{statusLabelMap[v] || v}</Tag>,
    },
    { title: '买家', dataIndex: 'buyer_name', width: 110, ellipsis: true },
    { title: '公司', dataIndex: 'buyer_company', width: 110, ellipsis: true },
    {
      title: '商品', dataIndex: 'product_name', ellipsis: true,
      render: (v: string, r: any) => (
        <span>{v}{r.product_spec ? <Text type="secondary" style={{ fontSize: 11 }}> / {r.product_spec}</Text> : ''}</span>
      ),
    },
    { title: '数量', dataIndex: 'quantity', width: 55, align: 'right' as const },
    {
      title: '总价', dataIndex: 'total_price', width: 90, align: 'right' as const,
      render: (v: number) => v ? <Text strong>¥{v.toFixed(2)}</Text> : '-',
    },
    {
      title: '下单时间', dataIndex: 'created_at', width: 110,
      render: (v: string) => v ? dayjs(v).format('MM-DD HH:mm') : '-',
    },
  ];

  const columns = [
    { title: '订单号', dataIndex: 'order_no', width: 160, render: (v: string) => <Text code style={{ fontSize: 12 }}>{v}</Text> },
    { title: '类型', dataIndex: 'type', width: 80, render: (v: string) => <Tag>{typeOptions.find(t => t.value === v)?.label || v}</Tag> },
    {
      title: '客户', dataIndex: 'customer_name', width: 120, ellipsis: true,
      render: (v: string, r: any) => <span>{v || ''}{r.customer_company ? <Text type="secondary" style={{ fontSize: 12 }}> / {r.customer_company}</Text> : ''}</span>,
    },
    { title: '优先级', dataIndex: 'priority', width: 80, render: (v: string) => { const p = priorityOptions.find(o => o.value === v); return <Tag color={p?.color}>{p?.label}</Tag>; } },
    { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => { const s = statusOptions.find(o => o.value === v); return <Tag color={s?.color}>{s?.label}</Tag>; } },
    { title: '金额', dataIndex: 'total', width: 100, render: (v: number) => <Text strong>¥{v?.toFixed(2)}</Text> },
    { title: '付款', dataIndex: 'payment_status', width: 90, render: (v: string) => { const p = paymentOptions.find(o => o.value === v); return <Tag color={p?.color}>{p?.label}</Tag>; } },
    { title: '交期', dataIndex: 'delivery_date', width: 100, render: (v: string, r: Order) => {
      if (!v) return '-';
      const isOverdue = r.status !== 'completed' && r.status !== 'cancelled' && dayjs(v).isBefore(dayjs(), 'day');
      return <Text type={isOverdue ? 'danger' : undefined}>{v}</Text>;
    }},
    { title: '下单时间', dataIndex: 'created_at', width: 120, render: (v: string) => dayjs(v).format('MM-DD HH:mm') },
    {
      title: '操作', width: 130, fixed: 'right' as const,
      render: (_: any, record: Order) => (
        <Space size={4}>
          <Tooltip title="查看详情"><Button size="small" icon={<EyeOutlined />} onClick={() => setDetailId(record.id)} /></Tooltip>
          <Select
            size="small"
            value={record.status}
            style={{ width: 88 }}
            options={statusOptions}
            onChange={(v) => handleStatusChange(record.id, v)}
          />
          <Popconfirm title="确认删除？" onConfirm={() => handleDelete(record.id)} disabled={!['pending', 'cancelled'].includes(record.status)}>
            <Button size="small" danger icon={<DeleteOutlined />} disabled={!['pending', 'cancelled'].includes(record.status)} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
        <Title level={4} style={{ margin: 0 }}>订单管理</Title>
        <Space>
          <Button icon={<ImportOutlined />} onClick={openImport}>从 1688 同步订单</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateVisible(true)}>新建订单</Button>
        </Space>
      </div>

      <Card style={{ marginBottom: 16 }} size="small">
        <Row gutter={[12, 8]}>
          <Col flex="220px">
            <Input placeholder="搜索订单号/客户" prefix={<SearchOutlined />} allowClear
              onChange={e => setFilters((f: any) => ({ ...f, keyword: e.target.value || undefined }))} />
          </Col>
          <Col flex="120px">
            <Select placeholder="状态" style={{ width: '100%' }} allowClear
              options={statusOptions} onChange={v => setFilters((f: any) => ({ ...f, status: v }))} />
          </Col>
          <Col flex="120px">
            <Select placeholder="类型" style={{ width: '100%' }} allowClear
              options={typeOptions} onChange={v => setFilters((f: any) => ({ ...f, type: v }))} />
          </Col>
          <Col flex="120px">
            <Select placeholder="付款状态" style={{ width: '100%' }} allowClear
              options={paymentOptions} onChange={v => setFilters((f: any) => ({ ...f, payment_status: v }))} />
          </Col>
          <Col flex="220px">
            <RangePicker style={{ width: '100%' }}
              onChange={dates => setFilters((f: any) => ({
                ...f,
                date_from: dates?.[0]?.format('YYYY-MM-DD'),
                date_to:   dates?.[1]?.format('YYYY-MM-DD'),
              }))} />
          </Col>
          <Col>
            <Button icon={<ReloadOutlined />} onClick={() => fetchOrders()}>刷新</Button>
          </Col>
        </Row>
      </Card>

      <Card>
        <Table
          dataSource={orders}
          columns={columns}
          rowKey="id"
          loading={loading}
          size="small"
          scroll={{ x: 1200 }}
          pagination={{ current: page, pageSize, total, showTotal: t => `共 ${t} 条`, onChange: setPage }}
        />
      </Card>

      {createVisible && (
        <OrderForm
          visible={createVisible}
          onClose={() => setCreateVisible(false)}
          onSuccess={() => { setCreateVisible(false); fetchOrders(); }}
        />
      )}

      {detailId && (
        <OrderDetail
          orderId={detailId}
          onClose={() => setDetailId(null)}
          onRefresh={fetchOrders}
        />
      )}

      {/* 1688 同步弹窗 */}
      <Modal
        title="从 1688 同步订单"
        open={importVisible}
        onCancel={() => setImportVisible(false)}
        width={step === 'preview' ? 940 : 520}
        footer={null}
        destroyOnClose
      >
        {/* ── Step 1: 配置 ── */}
        {step === 'config' && (
          <div>
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 20 }}
              message="需要 1688 开放平台凭证"
              description={
                <div style={{ fontSize: 13 }}>
                  前往 <a href="https://open.1688.com" target="_blank" rel="noreferrer">open.1688.com</a> 创建应用，获取 AppKey 和 AppSecret。
                  AccessToken 通过 OAuth 授权后获得，用于访问您的店铺订单。
                </div>
              }
            />
            <Form form={cfgForm} layout="vertical">
              <Form.Item label="AppKey" name="app_key" rules={[{ required: true, message: '请输入 AppKey' }]}>
                <Input placeholder="应用 AppKey" />
              </Form.Item>
              <Form.Item
                label="AppSecret"
                name="app_secret"
                rules={[{ required: !hasConfig, message: '请输入 AppSecret' }]}
                help={hasConfig ? '已保存，留空则不修改' : undefined}
              >
                <Input.Password placeholder={hasConfig ? '已保存，留空则不修改' : '应用 AppSecret'} />
              </Form.Item>
              <Form.Item
                label="AccessToken"
                name="access_token"
                rules={[{ required: !hasConfig, message: '请输入 AccessToken' }]}
                help={hasConfig ? '已保存，留空则不修改' : 'OAuth 授权后获得的访问令牌'}
              >
                <Input.Password placeholder={hasConfig ? '已保存，留空则不修改' : '粘贴 AccessToken'} />
              </Form.Item>
            </Form>
            <Divider style={{ margin: '12px 0' }} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button onClick={() => setImportVisible(false)}>取消</Button>
              <Button icon={<SaveOutlined />} loading={configSaving} onClick={handleSaveConfig}>保存配置</Button>
              <Button
                type="primary"
                icon={<SyncOutlined />}
                loading={syncing}
                onClick={handleSync}
              >
                拉取订单
              </Button>
            </div>
          </div>
        )}

        {/* ── Step 2: 预览 ── */}
        {step === 'preview' && (
          <div>
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message={`获取到 ${previewRows.length} 行订单数据，已自动取消勾选重复订单，确认后导入`}
            />
            <Table
              dataSource={previewRows}
              columns={previewColumns}
              rowKey={(_, i) => i!}
              size="small"
              scroll={{ x: 780, y: 380 }}
              pagination={false}
              rowSelection={{
                selectedRowKeys,
                onChange: setSelectedRowKeys,
                getCheckboxProps: (r: any) => ({ disabled: r._exists }),
              }}
            />
            <Divider style={{ margin: '12px 0' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Space>
                <Text type="secondary">已选 {selectedRowKeys.length} / {previewRows.length} 行</Text>
                {previewRows.filter((r: any) => r._exists).length > 0 && (
                  <Text type="warning">（{previewRows.filter((r: any) => r._exists).length} 条已存在，已跳过）</Text>
                )}
              </Space>
              <Space>
                <Button icon={<SettingOutlined />} onClick={() => setStep('config')}>修改配置</Button>
                <Button icon={<SyncOutlined />} loading={syncing} onClick={handleSync}>重新同步</Button>
                <Button
                  type="primary"
                  icon={<CheckCircleOutlined />}
                  loading={executing}
                  disabled={!selectedRowKeys.length}
                  onClick={handleExecute}
                >
                  导入 {selectedRowKeys.length} 条
                </Button>
              </Space>
            </div>
          </div>
        )}

        {/* ── Step 3: 完成 ── */}
        {step === 'done' && importResult && (
          <div style={{ textAlign: 'center', padding: '24px 0' }}>
            <div style={{ fontSize: 48, marginBottom: 12 }}>✅</div>
            <Title level={4}>导入完成</Title>
            <div style={{ marginBottom: 20 }}>
              <Space size={24}>
                <div><Text type="secondary">新建订单</Text><br /><Title level={3} style={{ margin: 0, color: '#52c41a' }}>{importResult.created}</Title></div>
                <div><Text type="secondary">跳过重复</Text><br /><Title level={3} style={{ margin: 0, color: '#faad14' }}>{importResult.skipped}</Title></div>
                {importResult.errors?.length > 0 && (
                  <div><Text type="secondary">失败</Text><br /><Title level={3} style={{ margin: 0, color: '#ff4d4f' }}>{importResult.errors.length}</Title></div>
                )}
              </Space>
            </div>
            <Space>
              <Button onClick={() => { setStep('config'); setPreviewRows([]); setImportResult(null); }}>再次同步</Button>
              <Button type="primary" onClick={() => setImportVisible(false)}>完成</Button>
            </Space>
          </div>
        )}
      </Modal>
    </div>
  );
}
