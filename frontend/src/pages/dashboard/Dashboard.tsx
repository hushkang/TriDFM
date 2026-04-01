import React, { useEffect, useState } from 'react';
import { Row, Col, Card, Statistic, Table, Tag, Typography, Spin, Badge, List, Timeline } from 'antd';
import {
  ShoppingOutlined, DollarOutlined, TeamOutlined, PrinterOutlined,
  ClockCircleOutlined, ExclamationCircleOutlined, RiseOutlined
} from '@ant-design/icons';
import { dashboardApi } from '../../api';
import dayjs from 'dayjs';

const { Title, Text } = Typography;

const statusColorMap: Record<string, string> = {
  pending: 'gold', confirmed: 'blue', processing: 'processing', shipped: 'cyan',
  completed: 'success', cancelled: 'default',
};
const statusTextMap: Record<string, string> = {
  pending: '待确认', confirmed: '已确认', processing: '生产中', shipped: '已发货',
  completed: '已完成', cancelled: '已取消',
};
const planStatusMap: Record<string, string> = {
  pending: '待排产', preparing: '准备中', printing: '打印中', completed: '已完成',
};

export default function Dashboard() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    dashboardApi.getSummary().then((res: any) => {
      setData(res.data);
      setLoading(false);
    });
  }, []);

  if (loading) return <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 100 }}><Spin size="large" /></div>;
  if (!data) return null;

  const { orders, production, customers, recentOrders, activePlans, orderTrend } = data;

  const getOrderStatusCnt = (status: string) => orders.stats.find((s: any) => s.status === status)?.cnt || 0;
  const getPlanStatusCnt = (status: string) => production.stats.find((s: any) => s.status === status)?.cnt || 0;

  return (
    <div>
      <Title level={4} style={{ marginBottom: 20 }}>工作台</Title>

      {/* 关键指标 */}
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="本月订单"
              value={orders.monthOrders}
              prefix={<ShoppingOutlined style={{ color: '#1890ff' }} />}
              suffix="单"
            />
            <Text type="secondary" style={{ fontSize: 12 }}>今日新增 {orders.todayOrders} 单</Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="本月营收"
              value={orders.monthRevenue}
              prefix={<DollarOutlined style={{ color: '#52c41a' }} />}
              precision={2}
              suffix="元"
            />
            <Text type="secondary" style={{ fontSize: 12 }}>待收款 ¥{orders.unpaidAmount?.toFixed(2)}</Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="在线设备"
              value={production.printingMachines}
              prefix={<PrinterOutlined style={{ color: '#faad14' }} />}
              suffix={`/ ${production.totalMachines}`}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>空闲 {production.idleMachines} 台</Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="活跃客户"
              value={customers.totalCustomers}
              prefix={<TeamOutlined style={{ color: '#722ed1' }} />}
              suffix="人"
            />
            <Text type="secondary" style={{ fontSize: 12 }}>本月新增 {customers.newCustomersThisMonth} 人</Text>
          </Card>
        </Col>
      </Row>

      {/* 待处理提醒 */}
      {(orders.pendingOrders > 0 || orders.overdueOrders > 0) && (
        <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
          {orders.pendingOrders > 0 && (
            <Col>
              <Card size="small" style={{ background: '#fffbe6', borderColor: '#ffe58f' }}>
                <ClockCircleOutlined style={{ color: '#faad14', marginRight: 8 }} />
                <Text>有 <strong>{orders.pendingOrders}</strong> 个订单待确认</Text>
              </Card>
            </Col>
          )}
          {orders.overdueOrders > 0 && (
            <Col>
              <Card size="small" style={{ background: '#fff2f0', borderColor: '#ffccc7' }}>
                <ExclamationCircleOutlined style={{ color: '#ff4d4f', marginRight: 8 }} />
                <Text>有 <strong>{orders.overdueOrders}</strong> 个订单已超期</Text>
              </Card>
            </Col>
          )}
        </Row>
      )}

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        {/* 订单状态 */}
        <Col xs={24} lg={8}>
          <Card title="订单状态" size="small">
            {['pending', 'confirmed', 'processing', 'shipped'].map(s => (
              <div key={s} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f0f0f0' }}>
                <Badge status={s === 'processing' ? 'processing' : 'default'} text={statusTextMap[s]} />
                <Text strong>{getOrderStatusCnt(s)}</Text>
              </div>
            ))}
          </Card>
        </Col>

        {/* 生产状态 */}
        <Col xs={24} lg={8}>
          <Card title="生产状态" size="small">
            {['pending', 'preparing', 'printing', 'completed'].map(s => (
              <div key={s} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f0f0f0' }}>
                <Text>{planStatusMap[s]}</Text>
                <Text strong>{getPlanStatusCnt(s)}</Text>
              </div>
            ))}
          </Card>
        </Col>

        {/* 正在打印 */}
        <Col xs={24} lg={8}>
          <Card title="正在打印" size="small">
            {activePlans.length === 0 ? (
              <Text type="secondary">暂无打印任务</Text>
            ) : (
              <List
                size="small"
                dataSource={activePlans}
                renderItem={(plan: any) => (
                  <List.Item style={{ padding: '4px 0' }}>
                    <div>
                      <Text strong>{plan.machine_code}</Text>
                      <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>{plan.order_no}</Text>
                    </div>
                    <Tag color="processing">打印中</Tag>
                  </List.Item>
                )}
              />
            )}
          </Card>
        </Col>
      </Row>

      {/* 最新订单 */}
      <Card title="最新订单" style={{ marginTop: 16 }} size="small">
        <Table
          dataSource={recentOrders}
          rowKey="id"
          size="small"
          pagination={false}
          columns={[
            { title: '订单号', dataIndex: 'order_no', render: (v) => <Text code>{v}</Text> },
            { title: '客户', dataIndex: 'customer_name' },
            { title: '类型', dataIndex: 'type', render: (v) => <Tag>{v === 'online' ? '线上' : v === 'offline' ? '线下' : v === 'ecommerce' ? '电商' : '外贸'}</Tag> },
            { title: '状态', dataIndex: 'status', render: (v) => <Tag color={statusColorMap[v]}>{statusTextMap[v]}</Tag> },
            { title: '金额', dataIndex: 'total', render: (v) => `¥${v?.toFixed(2)}` },
            { title: '下单时间', dataIndex: 'created_at', render: (v) => dayjs(v).format('MM-DD HH:mm') },
          ]}
        />
      </Card>
    </div>
  );
}
