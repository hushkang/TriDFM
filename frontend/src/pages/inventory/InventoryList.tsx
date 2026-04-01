import React, { useState, useEffect, useCallback } from 'react';
import {
  Table, Button, Space, Tag, Input, Select, Card, Modal, Form,
  InputNumber, message, Row, Col, Popconfirm, Tooltip, Drawer,
  Descriptions, Divider, Badge, Typography, Tabs,
} from 'antd';
import {
  PlusOutlined, SearchOutlined, EditOutlined, DeleteOutlined,
  ArrowUpOutlined, ArrowDownOutlined, ApartmentOutlined, EyeOutlined,
} from '@ant-design/icons';
import { inventoryApi, productApi } from '../../api';
import dayjs from 'dayjs';
import BomManager from './BomManager';

const { Text } = Typography;

// ── 类型配置 ─────────────────────────────────────
type ItemType = 'product' | 'consumable' | 'component' | 'material';

const TYPE_CONFIGS: Record<ItemType, {
  label: string;
  categoryPlaceholder: string;
  extraFields: string[];      // 在表单中额外展示的字段
}> = {
  product: {
    label: '成品',
    categoryPlaceholder: '如：工业零件、手办模型...',
    extraFields: ['product_id'],
  },
  consumable: {
    label: '耗材',
    categoryPlaceholder: '如：FDM耗材、SLA耗材...',
    extraFields: ['material', 'color', 'weight_per_unit'],
  },
  component: {
    label: '配件',
    categoryPlaceholder: '如：紧固件、电子元件...',
    extraFields: ['spec', 'brand', 'supplier'],
  },
  material: {
    label: '物料',
    categoryPlaceholder: '如：快递包装、防护材料...',
    extraFields: ['spec'],
  },
};

const STOCK_COLOR = (qty: number, min: number) => {
  if (min > 0 && qty <= 0) return '#ff4d4f';
  if (min > 0 && qty <= min) return '#faad14';
  return '#52c41a';
};

const TXN_TYPE_OPTIONS = [
  { value: 'in',     label: '入库' },
  { value: 'out',    label: '出库' },
  { value: 'adjust', label: '盘点调整' },
  { value: 'return', label: '退货入库' },
];

interface Props {
  type: ItemType;
}

export default function InventoryList({ type }: Props) {
  const cfg = TYPE_CONFIGS[type];

  const [list, setList]         = useState<any[]>([]);
  const [total, setTotal]       = useState(0);
  const [loading, setLoading]   = useState(false);
  const [page, setPage]         = useState(1);
  const [keyword, setKeyword]   = useState('');
  const [category, setCategory] = useState<string | undefined>();
  const [lowOnly, setLowOnly]   = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [products, setProducts] = useState<any[]>([]);

  // 弹窗状态
  const [itemModal, setItemModal]     = useState(false);
  const [stockModal, setStockModal]   = useState(false);
  const [detailDrawer, setDetailDrawer] = useState(false);
  const [bomDrawer, setBomDrawer]     = useState(false);
  const [editRecord, setEditRecord]   = useState<any>(null);
  const [activeRecord, setActiveRecord] = useState<any>(null);

  const [form]      = Form.useForm();
  const [stockForm] = Form.useForm();

  // ── 数据加载 ─────────────────────────────────
  const fetchList = useCallback(async () => {
    setLoading(true);
    const params: any = { type, page, pageSize: 50 };
    if (keyword)  params.keyword  = keyword;
    if (category) params.category = category;
    if (lowOnly)  params.low_stock = '1';
    const res: any = await inventoryApi.items(params);
    setList(res.data.list);
    setTotal(res.data.total);
    setLoading(false);
  }, [type, page, keyword, category, lowOnly]);

  useEffect(() => { fetchList(); }, [fetchList]);

  useEffect(() => {
    inventoryApi.categories(type).then((r: any) => setCategories(r.data));
    if (type === 'product') {
      productApi.list({ pageSize: 500 }).then((r: any) => setProducts(r.data.list));
    }
  }, [type]);

  // ── 物品 CRUD ────────────────────────────────
  const openCreate = () => {
    setEditRecord(null);
    form.resetFields();
    form.setFieldsValue({ type });
    setItemModal(true);
  };

  const openEdit = (r: any) => {
    setEditRecord(r);
    form.setFieldsValue(r);
    setItemModal(true);
  };

  const handleItemSubmit = async () => {
    const values = await form.validateFields();
    if (editRecord) {
      await inventoryApi.updateItem(editRecord.id, values);
      message.success('更新成功');
    } else {
      await inventoryApi.createItem({ ...values, type });
      message.success('创建成功');
    }
    setItemModal(false);
    fetchList();
  };

  const handleDelete = async (id: string) => {
    await inventoryApi.deleteItem(id);
    message.success('删除成功');
    fetchList();
  };

  // ── 出入库 ───────────────────────────────────
  const openStock = (r: any, defaultType = 'in') => {
    setActiveRecord(r);
    stockForm.resetFields();
    stockForm.setFieldsValue({ type: defaultType });
    setStockModal(true);
  };

  const handleStockSubmit = async () => {
    const values = await stockForm.validateFields();
    await inventoryApi.stock(activeRecord.id, values);
    message.success('操作成功');
    setStockModal(false);
    fetchList();
  };

  // ── 详情 ─────────────────────────────────────
  const openDetail = async (r: any) => {
    const res: any = await inventoryApi.getItem(r.id);
    setActiveRecord(res.data);
    setDetailDrawer(true);
  };

  // ── 表格列 ───────────────────────────────────
  const columns: any[] = [
    {
      title: '编号', dataIndex: 'code', width: 110,
      render: (v: string) => <Text code style={{ fontSize: 11 }}>{v}</Text>,
    },
    {
      title: '名称', dataIndex: 'name', ellipsis: true,
      render: (v: string, r: any) => (
        <span>
          {r.min_quantity > 0 && r.quantity <= r.min_quantity && (
            <Badge status="warning" style={{ marginRight: 4 }} />
          )}
          {v}
        </span>
      ),
    },
    { title: '分类', dataIndex: 'category', width: 110, render: (v: any) => v ? <Tag>{v}</Tag> : '-' },
    // 耗材专属
    ...(type === 'consumable' ? [
      { title: '材料', dataIndex: 'material', width: 80, render: (v: any) => v ? <Tag color="blue">{v}</Tag> : '-' },
      { title: '颜色', dataIndex: 'color', width: 70 },
    ] : []),
    // 配件/物料
    ...(type !== 'product' && type !== 'consumable' ? [
      { title: '规格', dataIndex: 'spec', width: 120, ellipsis: true, render: (v: any) => v || '-' },
    ] : []),
    { title: '品牌', dataIndex: 'brand', width: 90, render: (v: any) => v || '-' },
    {
      title: '库存', width: 110,
      render: (_: any, r: any) => (
        <span style={{ color: STOCK_COLOR(r.quantity, r.min_quantity) }}>
          <strong>{r.quantity}</strong>
          <Text type="secondary"> {r.unit}</Text>
        </span>
      ),
    },
    {
      title: '安全库存', width: 90,
      render: (_: any, r: any) => r.min_quantity > 0 ? <Text type="secondary">{r.min_quantity}</Text> : '-',
    },
    {
      title: '成本价', dataIndex: 'cost_price', width: 80,
      render: (v: number) => v ? `¥${v}` : '-',
    },
    { title: '存放位置', dataIndex: 'location', width: 100, ellipsis: true, render: (v: any) => v || '-' },
    {
      title: '操作', width: type === 'component' ? 175 : 155, fixed: 'right' as const,
      render: (_: any, r: any) => (
        <Space size={3}>
          <Tooltip title="入库">
            <Button size="small" icon={<ArrowUpOutlined />} style={{ color: '#52c41a', borderColor: '#52c41a' }}
              onClick={() => openStock(r, 'in')} />
          </Tooltip>
          <Tooltip title="出库">
            <Button size="small" icon={<ArrowDownOutlined />} style={{ color: '#ff4d4f', borderColor: '#ff4d4f' }}
              onClick={() => openStock(r, 'out')} />
          </Tooltip>
          <Tooltip title="详情">
            <Button size="small" icon={<EyeOutlined />} onClick={() => openDetail(r)} />
          </Tooltip>
          {type === 'component' && (
            <Tooltip title="产品BOM">
              <Button size="small" icon={<ApartmentOutlined />}
                onClick={() => { setActiveRecord(r); setBomDrawer(true); }} />
            </Tooltip>
          )}
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)} />
          <Popconfirm title="库存为零才能删除，确认删除？" onConfirm={() => handleDelete(r.id)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {/* 筛选栏 */}
      <Card size="small" style={{ marginBottom: 12 }}>
        <Row gutter={[12, 8]} align="middle">
          <Col flex="220px">
            <Input placeholder={`搜索${cfg.label}名称/编号`} prefix={<SearchOutlined />} allowClear
              onChange={e => { setKeyword(e.target.value); setPage(1); }} />
          </Col>
          <Col flex="160px">
            <Select placeholder="分类筛选" style={{ width: '100%' }} allowClear
              options={categories.map(c => ({ value: c, label: c }))}
              onChange={v => { setCategory(v); setPage(1); }} />
          </Col>
          <Col>
            <Button
              type={lowOnly ? 'primary' : 'default'}
              danger={lowOnly}
              icon={<Badge status="warning" />}
              onClick={() => { setLowOnly(v => !v); setPage(1); }}
            >
              仅看预警
            </Button>
          </Col>
          <Col flex="auto" style={{ textAlign: 'right' }}>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              新增{cfg.label}
            </Button>
          </Col>
        </Row>
      </Card>

      <Table
        dataSource={list}
        columns={columns}
        rowKey="id"
        loading={loading}
        size="small"
        scroll={{ x: 1050 }}
        rowClassName={(r) =>
          r.min_quantity > 0 && r.quantity <= r.min_quantity ? 'ant-table-row-warning' : ''
        }
        pagination={{
          current: page, pageSize: 50, total,
          showTotal: t => `共 ${t} 条`,
          onChange: setPage,
        }}
      />

      {/* ── 新建/编辑表单 ─── */}
      <Modal
        title={editRecord ? `编辑${cfg.label}` : `新增${cfg.label}`}
        open={itemModal}
        onCancel={() => setItemModal(false)}
        onOk={handleItemSubmit}
        width={640}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="name" label="名称" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="category" label="分类">
                <Input placeholder={cfg.categoryPlaceholder} />
              </Form.Item>
            </Col>

            {/* 成品：关联产品 */}
            {type === 'product' && (
              <Col span={12}>
                <Form.Item name="product_id" label="关联产品">
                  <Select showSearch allowClear placeholder="选择产品"
                    options={products.map(p => ({ value: p.id, label: p.name }))} />
                </Form.Item>
              </Col>
            )}

            {/* 耗材专属 */}
            {type === 'consumable' && (<>
              <Col span={8}>
                <Form.Item name="material" label="材料">
                  <Select allowClear showSearch
                    options={['PLA','ABS','PETG','TPU','Resin','Nylon','Carbon Fiber'].map(m => ({ value: m, label: m }))} />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="color" label="颜色">
                  <Input placeholder="白色/黑色/透明..." />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="weight_per_unit" label="净重(g/卷)">
                  <InputNumber min={0} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            </>)}

            <Col span={12}>
              <Form.Item name="unit" label="单位" initialValue="pcs">
                <Input placeholder="pcs / 卷 / 瓶 / 个 / 包..." />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="spec" label="规格/型号">
                <Input />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="brand" label="品牌">
                <Input />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="supplier" label="供应商">
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="cost_price" label="成本价(¥)" initialValue={0}>
                <InputNumber min={0} precision={2} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="min_quantity" label="安全库存" initialValue={0}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="max_quantity" label="最高库存" initialValue={0}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            {!editRecord && (
              <Col span={8}>
                <Form.Item name="quantity" label="初始库存" initialValue={0}>
                  <InputNumber min={0} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            )}
            <Col span={editRecord ? 12 : 8}>
              <Form.Item name="location" label="存放位置">
                <Input placeholder="A区货架 / 仓库..." />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item name="notes" label="备注">
                <Input.TextArea rows={2} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* ── 出入库操作弹窗 ─── */}
      <Modal
        title={`出入库操作 — ${activeRecord?.name}`}
        open={stockModal}
        onCancel={() => setStockModal(false)}
        onOk={handleStockSubmit}
        destroyOnClose
      >
        {activeRecord && (
          <div style={{ marginBottom: 16 }}>
            <Tag>当前库存：<strong>{activeRecord.quantity} {activeRecord.unit}</strong></Tag>
            {activeRecord.min_quantity > 0 && (
              <Tag color="warning">安全库存：{activeRecord.min_quantity}</Tag>
            )}
          </div>
        )}
        <Form form={stockForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="type" label="操作类型" rules={[{ required: true }]}>
                <Select options={TXN_TYPE_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                noStyle
                shouldUpdate={(prev, cur) => prev.type !== cur.type}
              >
                {({ getFieldValue }) => {
                  const t = getFieldValue('type');
                  return (
                    <Form.Item name="quantity" label={t === 'adjust' ? '盘点后实际数量' : '数量'} rules={[{ required: true }]}>
                      <InputNumber min={t === 'adjust' ? 0 : 1} style={{ width: '100%' }} />
                    </Form.Item>
                  );
                }}
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="ref_type" label="来源类型" initialValue="manual">
                <Select options={[
                  { value: 'manual',     label: '手动录入' },
                  { value: 'purchase',   label: '采购入库' },
                  { value: 'production', label: '生产消耗' },
                  { value: 'order',      label: '订单出库' },
                ]} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="unit_cost" label="单价(¥)">
                <InputNumber min={0} precision={2} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item name="notes" label="备注">
                <Input.TextArea rows={2} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* ── 物品详情抽屉 ─── */}
      <Drawer
        title={`${activeRecord?.name} — 详情`}
        open={detailDrawer}
        onClose={() => setDetailDrawer(false)}
        width={560}
      >
        {activeRecord && (
          <>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="编号"><Text code>{activeRecord.code}</Text></Descriptions.Item>
              <Descriptions.Item label="分类">{activeRecord.category || '-'}</Descriptions.Item>
              <Descriptions.Item label="当前库存">
                <Text strong style={{ color: STOCK_COLOR(activeRecord.quantity, activeRecord.min_quantity), fontSize: 16 }}>
                  {activeRecord.quantity} {activeRecord.unit}
                </Text>
              </Descriptions.Item>
              <Descriptions.Item label="安全/最高">{activeRecord.min_quantity} / {activeRecord.max_quantity || '—'}</Descriptions.Item>
              {activeRecord.material && <Descriptions.Item label="材料">{activeRecord.material}</Descriptions.Item>}
              {activeRecord.color    && <Descriptions.Item label="颜色">{activeRecord.color}</Descriptions.Item>}
              {activeRecord.spec     && <Descriptions.Item label="规格" span={2}>{activeRecord.spec}</Descriptions.Item>}
              <Descriptions.Item label="品牌">{activeRecord.brand || '-'}</Descriptions.Item>
              <Descriptions.Item label="供应商">{activeRecord.supplier || '-'}</Descriptions.Item>
              <Descriptions.Item label="成本价">¥{activeRecord.cost_price || 0}</Descriptions.Item>
              <Descriptions.Item label="位置">{activeRecord.location || '-'}</Descriptions.Item>
              {activeRecord.notes && <Descriptions.Item label="备注" span={2}>{activeRecord.notes}</Descriptions.Item>}
            </Descriptions>

            <Divider>近期流水</Divider>
            <Table
              dataSource={activeRecord.transactions || []}
              rowKey="id"
              size="small"
              pagination={false}
              columns={[
                {
                  title: '类型', dataIndex: 'type', width: 70,
                  render: (v: string) => {
                    const map: Record<string, string> = { in: 'success', out: 'error', adjust: 'warning', return: 'processing' };
                    const labels: Record<string, string> = { in: '入库', out: '出库', adjust: '调整', return: '退货' };
                    return <Tag color={map[v]}>{labels[v] || v}</Tag>;
                  }
                },
                {
                  title: '数量', dataIndex: 'quantity', width: 80,
                  render: (v: number) => <Text style={{ color: v >= 0 ? '#52c41a' : '#ff4d4f' }}>{v >= 0 ? '+' : ''}{v}</Text>,
                },
                { title: '操作前', dataIndex: 'before_qty', width: 70 },
                { title: '操作后', dataIndex: 'after_qty', width: 70 },
                { title: '来源', dataIndex: 'ref_type', width: 80, render: (v: any) => v || '-' },
                { title: '时间', dataIndex: 'created_at', width: 110, render: (v: string) => dayjs(v).format('MM-DD HH:mm') },
              ]}
            />
          </>
        )}
      </Drawer>

      {/* ── 配件 BOM 抽屉（仅 component 类型） ─── */}
      {type === 'component' && (
        <BomManager
          open={bomDrawer}
          component={activeRecord}
          onClose={() => setBomDrawer(false)}
        />
      )}
    </div>
  );
}
