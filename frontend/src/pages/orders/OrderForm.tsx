import React, { useState, useEffect } from 'react';
import { Modal, Form, Input, Select, DatePicker, InputNumber, Button, Table, Space, message, Divider, Row, Col, Typography } from 'antd';
import { PlusOutlined, DeleteOutlined } from '@ant-design/icons';
import { orderApi, customerApi, productApi } from '../../api';
import { v4 as uuidv4 } from 'uuid';

const { Text } = Typography;

interface Props {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export default function OrderForm({ visible, onClose, onSuccess }: Props) {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([{ _id: uuidv4(), product_name: '', quantity: 1, unit_price: 0, total_price: 0 }]);

  useEffect(() => {
    customerApi.list({ pageSize: 200 }).then((res: any) => setCustomers(res.data.list));
    productApi.list({ pageSize: 500 }).then((res: any) => setProducts(res.data.list));
  }, []);

  const updateItem = (idx: number, field: string, value: any) => {
    setItems(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], [field]: value };
      if (field === 'quantity' || field === 'unit_price') {
        next[idx].total_price = (next[idx].quantity || 0) * (next[idx].unit_price || 0);
      }
      if (field === 'product_id') {
        const product = products.find(p => p.id === value);
        if (product) {
          next[idx].product_name = product.name;
          next[idx].unit_price = product.unit_price;
          next[idx].material = product.material;
          next[idx].color = product.color;
          next[idx].total_price = (next[idx].quantity || 0) * product.unit_price;
        }
      }
      return next;
    });
  };

  const subtotal = items.reduce((s, i) => s + (i.total_price || 0), 0);
  const discount = form.getFieldValue('discount') || 0;
  const shippingFee = form.getFieldValue('shipping_fee') || 0;

  const handleSubmit = async () => {
    const values = await form.validateFields();
    if (items.some(i => !i.product_name)) return message.error('请填写所有明细的产品名称');
    setLoading(true);
    try {
      await orderApi.create({
        ...values,
        delivery_date: values.delivery_date?.format('YYYY-MM-DD'),
        items: items.map(({ _id, ...rest }) => rest),
      });
      message.success('订单创建成功');
      onSuccess();
    } finally {
      setLoading(false);
    }
  };

  const itemColumns = [
    {
      title: '产品', dataIndex: 'product_id', width: 160,
      render: (_: any, __: any, idx: number) => (
        <Select showSearch placeholder="选择产品" style={{ width: '100%' }} allowClear
          filterOption={(input, opt) => (opt?.label as string)?.toLowerCase().includes(input.toLowerCase())}
          options={products.map(p => ({ value: p.id, label: p.name }))}
          onChange={v => updateItem(idx, 'product_id', v)} />
      )
    },
    {
      title: '名称*', dataIndex: 'product_name', width: 140,
      render: (_: any, row: any, idx: number) => (
        <Input value={row.product_name} onChange={e => updateItem(idx, 'product_name', e.target.value)} placeholder="产品名称" />
      )
    },
    {
      title: '材料', dataIndex: 'material', width: 100,
      render: (_: any, row: any, idx: number) => (
        <Input value={row.material} onChange={e => updateItem(idx, 'material', e.target.value)} placeholder="PLA/ABS..." />
      )
    },
    {
      title: '颜色', dataIndex: 'color', width: 80,
      render: (_: any, row: any, idx: number) => (
        <Input value={row.color} onChange={e => updateItem(idx, 'color', e.target.value)} placeholder="颜色" />
      )
    },
    {
      title: '数量', dataIndex: 'quantity', width: 80,
      render: (_: any, row: any, idx: number) => (
        <InputNumber min={1} value={row.quantity} onChange={v => updateItem(idx, 'quantity', v)} style={{ width: '100%' }} />
      )
    },
    {
      title: '单价(¥)', dataIndex: 'unit_price', width: 100,
      render: (_: any, row: any, idx: number) => (
        <InputNumber min={0} precision={2} value={row.unit_price} onChange={v => updateItem(idx, 'unit_price', v)} style={{ width: '100%' }} />
      )
    },
    {
      title: '小计', dataIndex: 'total_price', width: 90,
      render: (_: any, row: any) => <Text strong>¥{(row.total_price || 0).toFixed(2)}</Text>
    },
    {
      title: '操作', width: 50,
      render: (_: any, __: any, idx: number) => (
        <Button size="small" danger icon={<DeleteOutlined />} onClick={() => setItems(items.filter((_, i) => i !== idx))} disabled={items.length === 1} />
      )
    },
  ];

  return (
    <Modal title="新建订单" open={visible} onCancel={onClose} footer={null} width={1000} destroyOnClose>
      <Form form={form} layout="vertical" initialValues={{ type: 'offline', priority: 'normal', currency: 'CNY', exchange_rate: 1 }}>
        <Row gutter={16}>
          <Col span={8}>
            <Form.Item name="customer_id" label="客户" rules={[{ required: true, message: '请选择客户' }]}>
              <Select showSearch placeholder="搜索选择客户" filterOption={(i, o) => (o?.label as string)?.toLowerCase().includes(i.toLowerCase())}
                options={customers.map(c => ({ value: c.id, label: c.company ? `${c.name} / ${c.company}` : c.name }))} />
            </Form.Item>
          </Col>
          <Col span={5}>
            <Form.Item name="type" label="订单类型">
              <Select options={[{ value: 'online', label: '线上' }, { value: 'offline', label: '线下工业' }, { value: 'ecommerce', label: '电商' }, { value: 'overseas', label: '外贸' }]} />
            </Form.Item>
          </Col>
          <Col span={5}>
            <Form.Item name="priority" label="优先级">
              <Select options={[{ value: 'low', label: '低' }, { value: 'normal', label: '普通' }, { value: 'high', label: '高' }, { value: 'urgent', label: '紧急' }]} />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="delivery_date" label="交期">
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={16}>
          <Col span={6}>
            <Form.Item name="currency" label="货币">
              <Select options={[{ value: 'CNY', label: '人民币 CNY' }, { value: 'USD', label: '美元 USD' }, { value: 'EUR', label: '欧元 EUR' }]} />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="payment_method" label="付款方式">
              <Input placeholder="银行转账/PayPal/支付宝..." />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="shipping_address" label="收货地址">
              <Input placeholder="收货地址" />
            </Form.Item>
          </Col>
        </Row>

        <Divider>订单明细</Divider>
        <Table dataSource={items} columns={itemColumns} rowKey="_id" pagination={false} size="small" scroll={{ x: 750 }} />
        <Button icon={<PlusOutlined />} onClick={() => setItems([...items, { _id: uuidv4(), product_name: '', quantity: 1, unit_price: 0, total_price: 0 }])} style={{ marginTop: 8 }}>添加明细</Button>

        <Divider />
        <Row gutter={16} justify="end">
          <Col span={8}>
            <Form.Item name="discount" label="优惠金额">
              <InputNumber min={0} precision={2} style={{ width: '100%' }} prefix="¥" onChange={() => form.validateFields()} />
            </Form.Item>
            <Form.Item name="shipping_fee" label="运费">
              <InputNumber min={0} precision={2} style={{ width: '100%' }} prefix="¥" onChange={() => form.validateFields()} />
            </Form.Item>
            <div style={{ textAlign: 'right' }}>
              <Text>小计: ¥{subtotal.toFixed(2)}</Text><br />
              <Text strong style={{ fontSize: 16 }}>合计: ¥{(subtotal - discount + shippingFee).toFixed(2)}</Text>
            </div>
          </Col>
          <Col span={16}>
            <Form.Item name="notes" label="备注">
              <Input.TextArea rows={4} />
            </Form.Item>
          </Col>
        </Row>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={loading} onClick={handleSubmit}>提交订单</Button>
        </div>
      </Form>
    </Modal>
  );
}
