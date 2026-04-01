import React, { useState, useEffect } from 'react';
import { Table, Button, Space, Tag, Select, Card, Modal, Form, InputNumber, Input, DatePicker, message, Row, Col, Popconfirm, Badge } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined } from '@ant-design/icons';
import { productionApi, orderApi, userApi } from '../../api';
import dayjs from 'dayjs';

const statusMap: Record<string, { label: string; color: string }> = {
  pending: { label: '待排产', color: 'default' },
  preparing: { label: '准备中', color: 'blue' },
  printing: { label: '打印中', color: 'processing' },
  post_process: { label: '后处理', color: 'purple' },
  completed: { label: '已完成', color: 'success' },
  paused: { label: '已暂停', color: 'warning' },
  failed: { label: '失败', color: 'error' },
};

export default function ProductionPlans() {
  const [list, setList] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<any>({});
  const [formVisible, setFormVisible] = useState(false);
  const [editRecord, setEditRecord] = useState<any>(null);
  const [machines, setMachines] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [operators, setOperators] = useState<any[]>([]);
  const [form] = Form.useForm();

  const fetchData = async () => {
    setLoading(true);
    const res: any = await productionApi.plans({ page, pageSize: 50, ...filters });
    setList(res.data.list);
    setTotal(res.data.total);
    setLoading(false);
  };

  useEffect(() => {
    fetchData();
    productionApi.machines().then((res: any) => setMachines(res.data));
    orderApi.list({ pageSize: 200, status: 'confirmed' }).then((res: any) => setOrders(res.data.list));
    userApi.list().then((res: any) => setOperators(res.data));
  }, []);

  useEffect(() => { fetchData(); }, [page, filters]);

  const openCreate = () => { setEditRecord(null); form.resetFields(); setFormVisible(true); };
  const openEdit = (r: any) => {
    setEditRecord(r);
    form.setFieldsValue({
      ...r,
      planned_start: r.planned_start ? dayjs(r.planned_start) : undefined,
      planned_end: r.planned_end ? dayjs(r.planned_end) : undefined,
    });
    setFormVisible(true);
  };

  const handleSubmit = async () => {
    const values = await form.validateFields();
    const data = {
      ...values,
      planned_start: values.planned_start?.format('YYYY-MM-DD HH:mm:ss'),
      planned_end: values.planned_end?.format('YYYY-MM-DD HH:mm:ss'),
    };
    if (editRecord) {
      await productionApi.updatePlan(editRecord.id, data);
      message.success('更新成功');
    } else {
      await productionApi.createPlan(data);
      message.success('创建成功');
    }
    setFormVisible(false);
    fetchData();
  };

  const handleDelete = async (id: string) => {
    await productionApi.deletePlan(id);
    message.success('删除成功');
    fetchData();
  };

  const handleStatusChange = async (id: string, status: string) => {
    await productionApi.updatePlan(id, { status });
    fetchData();
  };

  const columns = [
    { title: '计划号', dataIndex: 'plan_no', width: 140, render: (v: string) => <span style={{ fontSize: 12, fontFamily: 'monospace' }}>{v}</span> },
    { title: '订单号', dataIndex: 'order_no', width: 140, render: (v: string) => <span style={{ fontSize: 12, fontFamily: 'monospace' }}>{v || '-'}</span> },
    { title: '客户', dataIndex: 'customer_name', width: 110, ellipsis: true },
    { title: '设备', dataIndex: 'machine_name', width: 120, render: (v: string, r: any) => v ? <Tag>{r.machine_code} {v}</Tag> : '-' },
    { title: '材料', dataIndex: 'material', width: 80, render: (v: any) => v ? <Tag color="blue">{v}</Tag> : '-' },
    { title: '数量', dataIndex: 'quantity', width: 60 },
    { title: '优先级', dataIndex: 'priority', width: 70, render: (v: number) => <Tag color={v >= 8 ? 'red' : v >= 5 ? 'orange' : 'default'}>{v}</Tag> },
    { title: '计划开始', dataIndex: 'planned_start', width: 120, render: (v: any) => v ? dayjs(v).format('MM-DD HH:mm') : '-' },
    { title: '计划结束', dataIndex: 'planned_end', width: 120, render: (v: any) => v ? dayjs(v).format('MM-DD HH:mm') : '-' },
    { title: '状态', dataIndex: 'status', width: 110,
      render: (v: string, r: any) => (
        <Select size="small" value={v} style={{ width: 100 }}
          options={Object.entries(statusMap).map(([k, o]) => ({ value: k, label: o.label }))}
          onChange={val => handleStatusChange(r.id, val)} />
      )
    },
    { title: '操作员', dataIndex: 'operator_name', width: 90, render: (v: any) => v || '-' },
    {
      title: '操作', width: 80, fixed: 'right' as const,
      render: (_: any, r: any) => (
        <Space size={4}>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)} />
          <Popconfirm title="确认删除？" onConfirm={() => handleDelete(r.id)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      )
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
        <Row gutter={[12, 8]}>
          <Col>
            <Select placeholder="设备" allowClear style={{ width: 140 }}
              options={machines.map(m => ({ value: m.id, label: `${m.code} ${m.name}` }))}
              onChange={v => setFilters((f: any) => ({ ...f, machine_id: v }))} />
          </Col>
          <Col>
            <Select placeholder="状态" allowClear style={{ width: 110 }}
              options={Object.entries(statusMap).map(([k, o]) => ({ value: k, label: o.label }))}
              onChange={v => setFilters((f: any) => ({ ...f, status: v }))} />
          </Col>
        </Row>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建排产</Button>
      </div>

      <Table dataSource={list} columns={columns} rowKey="id" loading={loading} size="small" scroll={{ x: 1100 }}
        pagination={{ current: page, pageSize: 50, total, showTotal: t => `共 ${t} 条`, onChange: setPage }} />

      <Modal title={editRecord ? '编辑排产计划' : '新建排产计划'} open={formVisible} onCancel={() => setFormVisible(false)} onOk={handleSubmit} width={700} destroyOnClose>
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="order_id" label="关联订单" rules={[{ required: true }]}>
                <Select showSearch placeholder="选择订单" filterOption={(i, o) => (o?.label as string)?.includes(i)}
                  options={orders.map(o => ({ value: o.id, label: `${o.order_no} - ${o.customer_name}` }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="machine_id" label="打印设备">
                <Select allowClear options={machines.map(m => ({ value: m.id, label: `${m.code} ${m.name} [${m.status}]` }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="operator_id" label="操作员">
                <Select allowClear options={operators.map(u => ({ value: u.id, label: u.name }))} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="quantity" label="打印数量" rules={[{ required: true }]} initialValue={1}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="priority" label="优先级(1-10)" initialValue={5}>
                <InputNumber min={1} max={10} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="material" label="材料"><Input placeholder="PLA/ABS/Resin..." /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="color" label="颜色"><Input /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="planned_start" label="计划开始时间">
                <DatePicker showTime format="YYYY-MM-DD HH:mm" style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="planned_end" label="计划完成时间">
                <DatePicker showTime format="YYYY-MM-DD HH:mm" style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item name="notes" label="备注"><Input.TextArea rows={2} /></Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>
    </div>
  );
}
