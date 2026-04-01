import React, { useEffect, useState } from 'react';
import { Drawer, Descriptions, Tag, Table, Button, Select, Input, message, Divider, Typography, Space, Tabs } from 'antd';
import { orderApi } from '../../api';
import dayjs from 'dayjs';

const { Text } = Typography;

const statusOptions = [
  { value: 'pending', label: '待确认', color: 'gold' },
  { value: 'confirmed', label: '已确认', color: 'blue' },
  { value: 'processing', label: '生产中', color: 'processing' },
  { value: 'shipped', label: '已发货', color: 'cyan' },
  { value: 'completed', label: '已完成', color: 'success' },
  { value: 'cancelled', label: '已取消', color: 'default' },
];
const typeLabels: Record<string, string> = { online: '线上', offline: '线下工业', ecommerce: '电商', overseas: '外贸' };
const priorityLabels: Record<string, string> = { low: '低', normal: '普通', high: '高', urgent: '紧急' };
const priorityColors: Record<string, string> = { low: 'default', normal: 'blue', high: 'orange', urgent: 'red' };
const payColors: Record<string, string> = { unpaid: 'red', partial: 'orange', paid: 'green' };
const payLabels: Record<string, string> = { unpaid: '未付款', partial: '部分付款', paid: '已付款' };

interface Props {
  orderId: string;
  onClose: () => void;
  onRefresh: () => void;
}

export default function OrderDetail({ orderId, onClose, onRefresh }: Props) {
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [trackingNo, setTrackingNo] = useState('');
  const [saving, setSaving] = useState(false);

  const fetch = async () => {
    setLoading(true);
    const res: any = await orderApi.get(orderId);
    setOrder(res.data);
    setTrackingNo(res.data.tracking_no || '');
    setLoading(false);
  };

  useEffect(() => { fetch(); }, [orderId]);

  const handleUpdate = async (data: any) => {
    setSaving(true);
    await orderApi.update(orderId, data);
    message.success('更新成功');
    fetch();
    onRefresh();
    setSaving(false);
  };

  if (!order) return <Drawer open loading={loading} onClose={onClose} title="订单详情" width={820} />;

  const statusInfo = statusOptions.find(s => s.value === order.status);

  const itemColumns = [
    { title: '产品名称', dataIndex: 'product_name' },
    { title: '材料', dataIndex: 'material', render: (v: any) => v || '-' },
    { title: '颜色', dataIndex: 'color', render: (v: any) => v || '-' },
    { title: '数量', dataIndex: 'quantity' },
    { title: '单价', dataIndex: 'unit_price', render: (v: number) => `¥${v?.toFixed(2)}` },
    { title: '小计', dataIndex: 'total_price', render: (v: number) => <Text strong>¥{v?.toFixed(2)}</Text> },
    { title: '备注', dataIndex: 'notes', render: (v: any) => v || '-' },
  ];

  const planColumns = [
    { title: '计划号', dataIndex: 'plan_no', render: (v: string) => <Text code style={{ fontSize: 12 }}>{v}</Text> },
    { title: '设备', dataIndex: 'machine_name' },
    { title: '操作员', dataIndex: 'operator_name' },
    { title: '数量', dataIndex: 'quantity' },
    { title: '计划开始', dataIndex: 'planned_start', render: (v: any) => v ? dayjs(v).format('MM-DD HH:mm') : '-' },
    { title: '状态', dataIndex: 'status', render: (v: string) => <Tag color={v === 'completed' ? 'success' : v === 'printing' ? 'processing' : 'default'}>{v}</Tag> },
  ];

  return (
    <Drawer open onClose={onClose} title={`订单详情 - ${order.order_no}`} width={820} loading={loading}>
      <Tabs items={[
        {
          key: 'info', label: '基本信息',
          children: (
            <>
              <Descriptions bordered size="small" column={2}>
                <Descriptions.Item label="订单号"><Text code>{order.order_no}</Text></Descriptions.Item>
                <Descriptions.Item label="状态">
                  <Select value={order.status} size="small" style={{ width: 110 }}
                    options={statusOptions} onChange={v => handleUpdate({ status: v })} />
                </Descriptions.Item>
                <Descriptions.Item label="客户">{order.customer_name}{order.customer_company ? ` / ${order.customer_company}` : ''}</Descriptions.Item>
                <Descriptions.Item label="类型"><Tag>{typeLabels[order.type]}</Tag></Descriptions.Item>
                <Descriptions.Item label="优先级"><Tag color={priorityColors[order.priority]}>{priorityLabels[order.priority]}</Tag></Descriptions.Item>
                <Descriptions.Item label="交期">{order.delivery_date || '-'}</Descriptions.Item>
                <Descriptions.Item label="付款状态"><Tag color={payColors[order.payment_status]}>{payLabels[order.payment_status]}</Tag></Descriptions.Item>
                <Descriptions.Item label="付款方式">{order.payment_method || '-'}</Descriptions.Item>
                <Descriptions.Item label="小计">¥{order.subtotal?.toFixed(2)}</Descriptions.Item>
                <Descriptions.Item label="优惠">-¥{order.discount?.toFixed(2)}</Descriptions.Item>
                <Descriptions.Item label="运费">+¥{order.shipping_fee?.toFixed(2)}</Descriptions.Item>
                <Descriptions.Item label="合计"><Text strong style={{ color: '#f5222d', fontSize: 16 }}>¥{order.total?.toFixed(2)}</Text></Descriptions.Item>
                <Descriptions.Item label="收货地址" span={2}>{order.shipping_address || '-'}</Descriptions.Item>
                <Descriptions.Item label="备注" span={2}>{order.notes || '-'}</Descriptions.Item>
              </Descriptions>

              <Divider>快速操作</Divider>
              <Space>
                <div>
                  <Text type="secondary" style={{ marginRight: 8 }}>快递单号：</Text>
                  <Input.Search value={trackingNo} onChange={e => setTrackingNo(e.target.value)}
                    enterButton="保存" loading={saving}
                    onSearch={() => handleUpdate({ tracking_no: trackingNo })}
                    style={{ width: 280 }} placeholder="填入快递单号" />
                </div>
              </Space>
            </>
          )
        },
        {
          key: 'items', label: `订单明细 (${order.items?.length || 0})`,
          children: <Table dataSource={order.items} columns={itemColumns} rowKey="id" size="small" pagination={false} />
        },
        {
          key: 'plans', label: `生产计划 (${order.plans?.length || 0})`,
          children: <Table dataSource={order.plans} columns={planColumns} rowKey="id" size="small" pagination={false} />
        },
      ]} />
    </Drawer>
  );
}
