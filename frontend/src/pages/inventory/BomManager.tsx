import React, { useState, useEffect } from 'react';
import {
  Drawer, Table, Button, InputNumber, Select, Space, Popconfirm,
  message, Typography, Tag, Form, Row, Col, Divider, Empty, Input, Card,
} from 'antd';
import { PlusOutlined, DeleteOutlined, ApartmentOutlined } from '@ant-design/icons';
import { inventoryApi, productApi } from '../../api';

const { Text, Title } = Typography;

interface Props {
  open: boolean;
  component: any;    // 当前配件
  onClose: () => void;
}

export default function BomManager({ open, component, onClose }: Props) {
  // BomManager 视角：显示"哪些产品用到了该配件"
  // 并提供 BOM 管理入口：从 product 维度管理 BOM

  const [products, setProducts]   = useState<any[]>([]);
  const [allItems, setAllItems]   = useState<any[]>([]);
  const [bomByProduct, setBomByProduct] = useState<Record<string, any[]>>({});
  const [expandedProduct, setExpandedProduct] = useState<string | null>(null);
  const [addForm] = Form.useForm();
  const [adding, setAdding] = useState<string | null>(null); // product_id being added

  useEffect(() => {
    if (!open) return;
    productApi.list({ pageSize: 500 }).then((r: any) => setProducts(r.data.list));
    inventoryApi.items({ type: 'component', pageSize: 500 }).then((r: any) => setAllItems(r.data.list));
  }, [open]);

  const loadBom = async (productId: string) => {
    const res: any = await inventoryApi.getBom(productId);
    setBomByProduct(prev => ({ ...prev, [productId]: res.data }));
  };

  const handleExpand = (productId: string) => {
    if (expandedProduct === productId) {
      setExpandedProduct(null);
    } else {
      setExpandedProduct(productId);
      loadBom(productId);
    }
  };

  const handleAddBom = async (productId: string) => {
    const values = await addForm.validateFields();
    await inventoryApi.addBom({ product_id: productId, ...values });
    message.success('已添加');
    addForm.resetFields();
    setAdding(null);
    loadBom(productId);
  };

  const handleDeleteBom = async (bomId: string, productId: string) => {
    await inventoryApi.deleteBom(bomId);
    message.success('已移除');
    loadBom(productId);
  };

  const bomColumns = [
    {
      title: '配件名称', dataIndex: 'component_name',
      render: (v: string, r: any) => (
        <span>
          <Text code style={{ fontSize: 11 }}>{r.component_code}</Text>
          <Text style={{ marginLeft: 6 }}>{v}</Text>
        </span>
      ),
    },
    { title: '规格', dataIndex: 'spec', render: (v: any) => v || '-' },
    {
      title: '每件用量',
      render: (_: any, r: any) => (
        <Text strong>{r.quantity_per_unit} {r.unit}</Text>
      ),
    },
    {
      title: '当前库存',
      render: (_: any, r: any) => (
        <Text style={{ color: r.stock_qty <= 0 ? '#ff4d4f' : '#52c41a' }}>
          {r.stock_qty} {r.unit}
        </Text>
      ),
    },
    {
      title: '操作', width: 60,
      render: (_: any, r: any) => (
        <Popconfirm title="确认移除？" onConfirm={() => handleDeleteBom(r.id, r.product_id)}>
          <Button size="small" danger icon={<DeleteOutlined />} />
        </Popconfirm>
      ),
    },
  ];

  return (
    <Drawer
      title={
        <span>
          <ApartmentOutlined style={{ marginRight: 8, color: '#722ed1' }} />
          产品BOM管理
        </span>
      }
      open={open}
      onClose={onClose}
      width={680}
    >
      <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
        为每个产品配置所需配件清单（BOM），系统可据此推算配件缺口。
      </Text>

      {products.length === 0 ? (
        <Empty description="暂无产品" />
      ) : (
        products.map(product => {
          const isExpanded = expandedProduct === product.id;
          const bom = bomByProduct[product.id] || [];
          return (
            <Card
              key={product.id}
              size="small"
              style={{ marginBottom: 8, borderColor: isExpanded ? '#1890ff' : undefined }}
              title={
                <Button
                  type="link"
                  style={{ padding: 0, fontWeight: 600 }}
                  onClick={() => handleExpand(product.id)}
                >
                  {product.name}
                  {product.category_name && <Tag style={{ marginLeft: 8, fontSize: 11 }}>{product.category_name}</Tag>}
                </Button>
              }
              extra={
                isExpanded && (
                  <Button
                    size="small"
                    type="primary"
                    icon={<PlusOutlined />}
                    onClick={() => setAdding(adding === product.id ? null : product.id)}
                  >
                    添加配件
                  </Button>
                )
              }
            >
              {isExpanded && (
                <>
                  {/* 添加配件行内表单 */}
                  {adding === product.id && (
                    <div style={{ background: '#f6ffed', border: '1px solid #b7eb8f', borderRadius: 6, padding: 12, marginBottom: 12 }}>
                      <Form form={addForm} layout="inline">
                        <Form.Item name="component_id" rules={[{ required: true, message: '请选择配件' }]}>
                          <Select
                            showSearch
                            placeholder="选择配件"
                            style={{ width: 200 }}
                            filterOption={(i, o) => (o?.label as string)?.toLowerCase().includes(i.toLowerCase())}
                            options={allItems.map(c => ({ value: c.id, label: `${c.code} ${c.name}` }))}
                          />
                        </Form.Item>
                        <Form.Item name="quantity_per_unit" initialValue={1} rules={[{ required: true }]}>
                          <InputNumber min={0.001} precision={3} placeholder="用量" style={{ width: 100 }} />
                        </Form.Item>
                        <Form.Item name="notes">
                          <Input placeholder="备注（可选）" style={{ width: 120 }} />
                        </Form.Item>
                        <Space>
                          <Button type="primary" size="small" onClick={() => handleAddBom(product.id)}>确认</Button>
                          <Button size="small" onClick={() => { setAdding(null); addForm.resetFields(); }}>取消</Button>
                        </Space>
                      </Form>
                    </div>
                  )}

                  {bom.length === 0 ? (
                    <Text type="secondary">暂未配置配件清单</Text>
                  ) : (
                    <Table
                      dataSource={bom}
                      columns={bomColumns}
                      rowKey="id"
                      size="small"
                      pagination={false}
                    />
                  )}
                </>
              )}
            </Card>
          );
        })
      )}
    </Drawer>
  );
}

