import React, { useEffect, useState } from 'react';
import { Row, Col, Card, Statistic, Table, Tag, Typography, Spin, Alert, List, Badge } from 'antd';
import {
  WarningOutlined, ShoppingCartOutlined, AppstoreOutlined,
  ExperimentOutlined, InboxOutlined, GoldOutlined,
} from '@ant-design/icons';
import { inventoryApi } from '../../api';
import dayjs from 'dayjs';

const { Text, Title } = Typography;

const TYPE_CONFIG: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  product:    { label: '成品',   color: '#1890ff', icon: <AppstoreOutlined /> },
  consumable: { label: '耗材',   color: '#52c41a', icon: <ExperimentOutlined /> },
  component:  { label: '配件',   color: '#722ed1', icon: <GoldOutlined /> },
  material:   { label: '物料',   color: '#fa8c16', icon: <InboxOutlined /> },
};

const TXN_TYPE_MAP: Record<string, { label: string; color: string }> = {
  in:     { label: '入库', color: 'success' },
  out:    { label: '出库', color: 'error' },
  adjust: { label: '调整', color: 'warning' },
  return: { label: '退货', color: 'processing' },
};

interface Props {
  onLowStock?: (count: number) => void;
}

export default function InventoryOverview({ onLowStock }: Props) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    inventoryApi.stats().then((res: any) => {
      setData(res.data);
      onLowStock?.(res.data.lowStock?.length || 0);
      setLoading(false);
    });
  }, []);

  if (loading) return <div style={{ textAlign: 'center', padding: 60 }}><Spin size="large" /></div>;
  if (!data) return null;

  const { byType, lowStock, recentTxns, pendingPO } = data;
  const getTypeStats = (type: string) => byType.find((t: any) => t.type === type) || { cnt: 0, value: 0 };

  return (
    <div>
      {lowStock.length > 0 && (
        <Alert
          type="warning"
          showIcon
          icon={<WarningOutlined />}
          message={`库存预警：有 ${lowStock.length} 种物品库存低于安全值`}
          style={{ marginBottom: 16 }}
        />
      )}

      {/* 四类库存卡片 */}
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        {(['product', 'consumable', 'component', 'material'] as const).map(type => {
          const cfg = TYPE_CONFIG[type];
          const stats = getTypeStats(type);
          return (
            <Col xs={12} lg={6} key={type}>
              <Card size="small" style={{ borderTop: `3px solid ${cfg.color}` }}>
                <Statistic
                  title={<span style={{ color: cfg.color }}>{cfg.icon} {cfg.label}库存</span>}
                  value={stats.cnt}
                  suffix="种"
                />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  库存价值 ¥{(stats.value || 0).toFixed(2)}
                </Text>
              </Card>
            </Col>
          );
        })}
      </Row>

      <Row gutter={[16, 16]}>
        {/* 低库存预警 */}
        <Col xs={24} lg={12}>
          <Card
            title={
              <span>
                <WarningOutlined style={{ color: '#faad14', marginRight: 6 }} />
                库存预警
                <Badge count={lowStock.length} style={{ marginLeft: 8 }} />
              </span>
            }
            size="small"
            extra={pendingPO > 0 && <Tag color="orange">{pendingPO} 张待处理采购单</Tag>}
          >
            {lowStock.length === 0 ? (
              <Text type="secondary">暂无预警</Text>
            ) : (
              <Table
                dataSource={lowStock}
                rowKey="id"
                size="small"
                pagination={false}
                columns={[
                  {
                    title: '物品',
                    dataIndex: 'name',
                    render: (v: string, r: any) => (
                      <span>
                        <Tag color={TYPE_CONFIG[r.type]?.color} style={{ fontSize: 10 }}>
                          {TYPE_CONFIG[r.type]?.label}
                        </Tag>
                        {v}
                      </span>
                    ),
                  },
                  {
                    title: '当前/最低',
                    width: 110,
                    render: (_: any, r: any) => (
                      <span>
                        <Text type="danger" strong>{r.quantity}</Text>
                        <Text type="secondary"> / {r.min_quantity} {r.unit}</Text>
                      </span>
                    ),
                  },
                ]}
              />
            )}
          </Card>
        </Col>

        {/* 最近流水 */}
        <Col xs={24} lg={12}>
          <Card title="最近出入库" size="small">
            <List
              dataSource={recentTxns}
              size="small"
              renderItem={(t: any) => {
                const txnCfg = TXN_TYPE_MAP[t.type] || { label: t.type, color: 'default' };
                const qty = Number(t.quantity);
                return (
                  <List.Item style={{ padding: '4px 0' }}>
                    <div style={{ flex: 1 }}>
                      <Tag color={txnCfg.color} style={{ fontSize: 11 }}>{txnCfg.label}</Tag>
                      <Text style={{ fontSize: 13 }}>{t.item_name}</Text>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <Text strong style={{ color: qty > 0 ? '#52c41a' : '#ff4d4f' }}>
                        {qty > 0 ? '+' : ''}{qty} {t.unit}
                      </Text>
                      <br />
                      <Text type="secondary" style={{ fontSize: 11 }}>
                        {dayjs(t.created_at).format('MM-DD HH:mm')}
                      </Text>
                    </div>
                  </List.Item>
                );
              }}
            />
          </Card>
        </Col>
      </Row>
    </div>
  );
}
