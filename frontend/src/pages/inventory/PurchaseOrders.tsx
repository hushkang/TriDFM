import React, { useState, useEffect } from 'react';
import {
  Table, Button, Space, Tag, Card, Modal, Form, Input, InputNumber,
  Select, DatePicker, message, Row, Col, Popconfirm, Drawer,
  Descriptions, Typography, Divider, InputRef,
} from 'antd';
import { PlusOutlined, CheckCircleOutlined, EyeOutlined, DeleteOutlined } from '@ant-design/icons';
import { inventoryApi } from '../../api';
import dayjs from 'dayjs';

const { Text } = Typography;

const STATUS_MAP: Record<string, { label: string; color: string }> = {
  draft:     { label: '草稿',   color: 'default' },
  submitted: { label: '已提交', color: 'blue' },
  partial:   { label: '部分到货', color: 'orange' },
  received:  { label: '已到货', color: 'success' },
  cancelled: { label: '已取消', color: 'default' },
};

export default function PurchaseOrders() {
  const [list, setList]         = useState<any[]>([]);
  const [total, setTotal]       = useState(0);
  const [loading, setLoading]   = useState(false);
  const [page, setPage]         = useState(1);
  const [filters, setFilters]   = useState<any>({});

  const [createModal, setCreateModal] = useState(false);
  const [detailDrawer, setDetailDrawer] = useState(false);
  const [receiveModal, setReceiveModal] = useState(false);
  const [activePO, setActivePO] = useState<any>(null);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, number>>({});

  const [allItems, setAllItems] = useState<any[]>([]);
  const [poItems, setPoItems]   = useState<any[]>([]);  // 当前采购单明细（创建时临时）
  const [form] = Form.useForm();

  const fetchList = async () => {
    setLoading(true);
    const res: any = await inventoryApi.purchases({ page, pageSize: 20, ...filters });
    setList(res.data.list);
    setTotal(res.data.total);
    setLoading(false);
  };

  useEffect(() => { fetchList(); }, [page, filters]);
  useEffect(() => {
    inventoryApi.items({ pageSize: 500 }).then((r: any) => setAllItems(r.data.list));
  }, []);

  // ── 创建采购单 ───────────────────────────────
  const openCreate = () => {
    setPoItems([{ _key: Date.now(), item_id: '', quantity: 1, unit_cost: 0 }]);
    form.resetFields();
    setCreateModal(true);
  };

  const addPoItem = () => {
    setPoItems(prev => [...prev, { _key: Date.now(), item_id: '', quantity: 1, unit_cost: 0 }]);
  };

  const updatePoItem = (key: number, field: string, value: any) => {
    setPoItems(prev => prev.map(item => {
      if (item._key !== key) return item;
      const next = { ...item, [field]: value };
      if (field === 'item_id') {
        const inv = allItems.find(i => i.id === value);
        if (inv) next.unit_cost = inv.cost_price || 0;
      }
      return next;
    }));
  };

  const handleCreate = async () => {
    const values = await form.validateFields();
    if (poItems.some(i => !i.item_id)) return message.error('请选择所有采购物品');
    await inventoryApi.createPurchase({
      ...values,
      expected_date: values.expected_date?.format('YYYY-MM-DD'),
      items: poItems.map(({ _key, ...rest }) => rest),
    });
    message.success('采购单创建成功');
    setCreateModal(false);
    fetchList();
  };

  // ── 查看详情 ─────────────────────────────────
  const openDetail = async (row: any) => {
    const res: any = await inventoryApi.getPurchase(row.id);
    setActivePO(res.data);
    setDetailDrawer(true);
  };

  // ── 确认到货 ─────────────────────────────────
  const openReceive = async (row: any) => {
    const res: any = await inventoryApi.getPurchase(row.id);
    setActivePO(res.data);
    // 预填待到数量
    const defaults: Record<string, number> = {};
    res.data.items?.forEach((i: any) => {
      defaults[i.id] = Math.max(0, Number(i.quantity) - Number(i.received_qty));
    });
    setReceiveQtys(defaults);
    setReceiveModal(true);
  };

  const handleReceive = async () => {
    const items = activePO.items
      .filter((i: any) => receiveQtys[i.id] > 0)
      .map((i: any) => ({
        item_id:      i.item_id,
        po_item_id:   i.id,
        received_qty: receiveQtys[i.id],
      }));
    if (!items.length) return message.warning('请填写到货数量');
    await inventoryApi.receivePurchase(activePO.id, { items });
    message.success('入库成功');
    setReceiveModal(false);
    fetchList();
  };

  // ── 表格 ─────────────────────────────────────
  const columns = [
    {
      title: '采购单号', dataIndex: 'po_no', width: 150,
      render: (v: string) => <Text code style={{ fontSize: 12 }}>{v}</Text>,
    },
    { title: '供应商', dataIndex: 'supplier', width: 130, render: (v: any) => v || '-' },
    {
      title: '状态', dataIndex: 'status', width: 90,
      render: (v: string) => {
        const m = STATUS_MAP[v] || { label: v, color: 'default' };
        return <Tag color={m.color}>{m.label}</Tag>;
      },
    },
    {
      title: '总金额', dataIndex: 'total_amount', width: 100,
      render: (v: number) => `¥${Number(v || 0).toFixed(2)}`,
    },
    { title: '期望到货', dataIndex: 'expected_date', width: 100, render: (v: any) => v || '-' },
    { title: '实际到货', dataIndex: 'actual_date', width: 100, render: (v: any) => v || '-' },
    {
      title: '创建时间', dataIndex: 'created_at', width: 120,
      render: (v: string) => dayjs(v).format('MM-DD HH:mm'),
    },
    {
      title: '操作', width: 130, fixed: 'right' as const,
      render: (_: any, r: any) => (
        <Space size={4}>
          <Button size="small" icon={<EyeOutlined />} onClick={() => openDetail(r)}>详情</Button>
          {['draft','submitted','partial'].includes(r.status) && (
            <Button size="small" type="primary" icon={<CheckCircleOutlined />} onClick={() => openReceive(r)}>
              到货
            </Button>
          )}
        </Space>
      ),
    },
  ];

  const ITEM_TYPE_COLORS: Record<string, string> = {
    product: 'blue', consumable: 'green', component: 'purple', material: 'orange',
  };
  const ITEM_TYPE_LABELS: Record<string, string> = {
    product: '成品', consumable: '耗材', component: '配件', material: '物料',
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
        <Row gutter={[12, 8]}>
          <Col>
            <Select placeholder="状态" allowClear style={{ width: 120 }}
              options={Object.entries(STATUS_MAP).map(([k, v]) => ({ value: k, label: v.label }))}
              onChange={v => setFilters((f: any) => ({ ...f, status: v }))}
            />
          </Col>
          <Col>
            <Input placeholder="搜索单号/供应商" allowClear style={{ width: 180 }}
              onChange={e => setFilters((f: any) => ({ ...f, keyword: e.target.value || undefined }))}
            />
          </Col>
        </Row>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建采购单</Button>
      </div>

      <Table
        dataSource={list}
        columns={columns}
        rowKey="id"
        loading={loading}
        size="small"
        scroll={{ x: 900 }}
        pagination={{ current: page, pageSize: 20, total, showTotal: t => `共 ${t} 条`, onChange: setPage }}
      />

      {/* ── 新建采购单 ─── */}
      <Modal
        title="新建采购单"
        open={createModal}
        onCancel={() => setCreateModal(false)}
        onOk={handleCreate}
        width={800}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col span={8}>
              <Form.Item name="supplier" label="供应商">
                <Input placeholder="供应商名称" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="expected_date" label="期望到货日">
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item name="notes" label="备注">
                <Input.TextArea rows={2} />
              </Form.Item>
            </Col>
          </Row>
        </Form>

        <Divider>采购明细</Divider>
        <Table
          dataSource={poItems}
          rowKey="_key"
          size="small"
          pagination={false}
          columns={[
            {
              title: '采购物品 *', dataIndex: 'item_id', width: 240,
              render: (_: any, r: any) => (
                <Select showSearch placeholder="选择物品" style={{ width: '100%' }}
                  filterOption={(i, o) => (o?.label as string)?.toLowerCase().includes(i.toLowerCase())}
                  value={r.item_id || undefined}
                  options={allItems.map(i => ({
                    value: i.id,
                    label: `[${ITEM_TYPE_LABELS[i.type]}] ${i.name}`,
                  }))}
                  onChange={v => updatePoItem(r._key, 'item_id', v)}
                />
              ),
            },
            {
              title: '数量 *', dataIndex: 'quantity', width: 90,
              render: (_: any, r: any) => (
                <InputNumber min={1} value={r.quantity} style={{ width: '100%' }}
                  onChange={v => updatePoItem(r._key, 'quantity', v)} />
              ),
            },
            {
              title: '单价(¥)', dataIndex: 'unit_cost', width: 100,
              render: (_: any, r: any) => (
                <InputNumber min={0} precision={2} value={r.unit_cost} style={{ width: '100%' }}
                  onChange={v => updatePoItem(r._key, 'unit_cost', v)} />
              ),
            },
            {
              title: '小计', width: 80,
              render: (_: any, r: any) => `¥${((r.quantity || 0) * (r.unit_cost || 0)).toFixed(2)}`,
            },
            {
              title: '', width: 40,
              render: (_: any, r: any) => (
                <Button size="small" danger icon={<DeleteOutlined />}
                  disabled={poItems.length === 1}
                  onClick={() => setPoItems(prev => prev.filter(i => i._key !== r._key))} />
              ),
            },
          ]}
          footer={() => (
            <Button icon={<PlusOutlined />} size="small" onClick={addPoItem}>添加物品</Button>
          )}
        />
        <div style={{ textAlign: 'right', marginTop: 8 }}>
          <Text strong>
            合计：¥{poItems.reduce((s, i) => s + (i.quantity || 0) * (i.unit_cost || 0), 0).toFixed(2)}
          </Text>
        </div>
      </Modal>

      {/* ── 采购单详情 ─── */}
      <Drawer
        title={`采购单详情 — ${activePO?.po_no}`}
        open={detailDrawer}
        onClose={() => setDetailDrawer(false)}
        width={620}
      >
        {activePO && (
          <>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="单号"><Text code>{activePO.po_no}</Text></Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={STATUS_MAP[activePO.status]?.color}>{STATUS_MAP[activePO.status]?.label}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="供应商">{activePO.supplier || '-'}</Descriptions.Item>
              <Descriptions.Item label="总金额">¥{Number(activePO.total_amount || 0).toFixed(2)}</Descriptions.Item>
              <Descriptions.Item label="期望到货">{activePO.expected_date || '-'}</Descriptions.Item>
              <Descriptions.Item label="实际到货">{activePO.actual_date || '-'}</Descriptions.Item>
              <Descriptions.Item label="备注" span={2}>{activePO.notes || '-'}</Descriptions.Item>
            </Descriptions>
            <Divider>采购明细</Divider>
            <Table
              dataSource={activePO.items}
              rowKey="id"
              size="small"
              pagination={false}
              columns={[
                {
                  title: '物品', dataIndex: 'item_name',
                  render: (v: string, r: any) => (
                    <span>
                      <Tag color={ITEM_TYPE_COLORS[r.item_type]} style={{ fontSize: 10 }}>
                        {ITEM_TYPE_LABELS[r.item_type]}
                      </Tag>
                      {v}
                    </span>
                  ),
                },
                { title: '计划数', dataIndex: 'quantity', width: 70, render: (v: any, r: any) => `${v} ${r.unit}` },
                { title: '已到', dataIndex: 'received_qty', width: 70, render: (v: any, r: any) => `${v} ${r.unit}` },
                { title: '单价', dataIndex: 'unit_cost', width: 70, render: (v: number) => `¥${v}` },
                { title: '小计', dataIndex: 'total_cost', width: 80, render: (v: number) => `¥${Number(v).toFixed(2)}` },
              ]}
            />
          </>
        )}
      </Drawer>

      {/* ── 确认到货 ─── */}
      <Modal
        title={`确认到货 — ${activePO?.po_no}`}
        open={receiveModal}
        onCancel={() => setReceiveModal(false)}
        onOk={handleReceive}
        okText="确认入库"
        width={620}
        destroyOnClose
      >
        <Table
          dataSource={activePO?.items || []}
          rowKey="id"
          size="small"
          pagination={false}
          columns={[
            {
              title: '物品', dataIndex: 'item_name',
              render: (v: string, r: any) => <span><Tag style={{ fontSize: 10 }}>{ITEM_TYPE_LABELS[r.item_type]}</Tag>{v}</span>,
            },
            { title: '应到', dataIndex: 'quantity', width: 70, render: (v: any, r: any) => `${v} ${r.unit}` },
            { title: '已到', dataIndex: 'received_qty', width: 70, render: (v: any, r: any) => `${v} ${r.unit}` },
            {
              title: '本次到货 *', width: 120,
              render: (_: any, r: any) => (
                <InputNumber
                  min={0}
                  max={Number(r.quantity) - Number(r.received_qty)}
                  value={receiveQtys[r.id] ?? 0}
                  style={{ width: '100%' }}
                  onChange={v => setReceiveQtys(prev => ({ ...prev, [r.id]: Number(v) || 0 }))}
                />
              ),
            },
          ]}
        />
      </Modal>
    </div>
  );
}
