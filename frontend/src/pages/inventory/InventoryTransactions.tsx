import React, { useState, useEffect } from 'react';
import { Table, Card, Tag, Select, DatePicker, Input, Row, Col, Typography, Button } from 'antd';
import { SearchOutlined, ReloadOutlined } from '@ant-design/icons';
import { inventoryApi } from '../../api';
import dayjs from 'dayjs';

const { Text } = Typography;
const { RangePicker } = DatePicker;

const TYPE_MAP: Record<string, { label: string; color: string }> = {
  in:     { label: '入库', color: 'success' },
  out:    { label: '出库', color: 'error' },
  adjust: { label: '盘点调整', color: 'warning' },
  return: { label: '退货', color: 'processing' },
};

const ITEM_TYPE_MAP: Record<string, string> = {
  product:    '成品',
  consumable: '耗材',
  component:  '配件',
  material:   '物料',
};

const REF_TYPE_MAP: Record<string, string> = {
  purchase:   '采购',
  production: '生产消耗',
  order:      '订单出库',
  manual:     '手动',
};

export default function InventoryTransactions() {
  const [list, setList]       = useState<any[]>([]);
  const [total, setTotal]     = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage]       = useState(1);
  const [filters, setFilters] = useState<any>({});

  const fetchList = async (extra = {}) => {
    setLoading(true);
    const res: any = await inventoryApi.transactions({ page, pageSize: 50, ...filters, ...extra });
    setList(res.data.list);
    setTotal(res.data.total);
    setLoading(false);
  };

  useEffect(() => { fetchList(); }, [page, filters]);

  const columns = [
    {
      title: '时间', dataIndex: 'created_at', width: 130,
      render: (v: string) => dayjs(v).format('MM-DD HH:mm'),
    },
    {
      title: '类型', dataIndex: 'type', width: 90,
      render: (v: string) => {
        const m = TYPE_MAP[v] || { label: v, color: 'default' };
        return <Tag color={m.color}>{m.label}</Tag>;
      },
    },
    {
      title: '物品', width: 80,
      render: (_: any, r: any) => (
        <Tag style={{ fontSize: 10 }}>{ITEM_TYPE_MAP[r.item_type] || r.item_type}</Tag>
      ),
    },
    {
      title: '物品名称', dataIndex: 'item_name', ellipsis: true,
      render: (v: string, r: any) => (
        <span>
          <Text code style={{ fontSize: 11 }}>{r.item_code}</Text>
          <Text style={{ marginLeft: 4 }}>{v}</Text>
        </span>
      ),
    },
    {
      title: '数量变化', dataIndex: 'quantity', width: 90,
      render: (v: number, r: any) => (
        <Text strong style={{ color: v >= 0 ? '#52c41a' : '#ff4d4f' }}>
          {v >= 0 ? '+' : ''}{v} {r.unit}
        </Text>
      ),
    },
    {
      title: '操作前→后', width: 110,
      render: (_: any, r: any) => (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {r.before_qty} → {r.after_qty}
        </Text>
      ),
    },
    {
      title: '来源', dataIndex: 'ref_type', width: 90,
      render: (v: string, r: any) => (
        <span>
          <Text style={{ fontSize: 12 }}>{REF_TYPE_MAP[v] || v || '-'}</Text>
          {r.ref_no && <Text type="secondary" style={{ fontSize: 11 }}> {r.ref_no}</Text>}
        </span>
      ),
    },
    {
      title: '金额', width: 80,
      render: (_: any, r: any) => r.total_cost ? `¥${Number(r.total_cost).toFixed(2)}` : '-',
    },
    { title: '操作人', dataIndex: 'operator_name', width: 80, render: (v: any) => v || '-' },
    { title: '备注', dataIndex: 'notes', ellipsis: true, render: (v: any) => v || '-' },
  ];

  return (
    <div>
      <Card size="small" style={{ marginBottom: 12 }}>
        <Row gutter={[12, 8]}>
          <Col flex="160px">
            <Select placeholder="操作类型" style={{ width: '100%' }} allowClear
              options={Object.entries(TYPE_MAP).map(([k, v]) => ({ value: k, label: v.label }))}
              onChange={v => setFilters((f: any) => ({ ...f, type: v }))}
            />
          </Col>
          <Col flex="120px">
            <Select placeholder="来源" style={{ width: '100%' }} allowClear
              options={Object.entries(REF_TYPE_MAP).map(([k, v]) => ({ value: k, label: v }))}
              onChange={v => setFilters((f: any) => ({ ...f, ref_type: v }))}
            />
          </Col>
          <Col flex="240px">
            <RangePicker style={{ width: '100%' }}
              onChange={dates => setFilters((f: any) => ({
                ...f,
                date_from: dates?.[0]?.format('YYYY-MM-DD'),
                date_to:   dates?.[1]?.format('YYYY-MM-DD'),
              }))}
            />
          </Col>
          <Col>
            <Button icon={<ReloadOutlined />} onClick={() => fetchList()}>刷新</Button>
          </Col>
        </Row>
      </Card>

      <Table
        dataSource={list}
        columns={columns}
        rowKey="id"
        loading={loading}
        size="small"
        scroll={{ x: 1000 }}
        pagination={{
          current: page, pageSize: 50, total,
          showTotal: t => `共 ${t} 条`,
          onChange: setPage,
        }}
      />
    </div>
  );
}
