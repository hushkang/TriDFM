import React, { useState, useEffect } from 'react';
import { Card, Row, Col, Tag, Badge, Button, Modal, Form, Input, Select, Popconfirm, message, Table, Space, Typography } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined, PrinterOutlined } from '@ant-design/icons';
import { productionApi } from '../../api';

const { Text } = Typography;

const statusMap: Record<string, { label: string; color: 'success' | 'processing' | 'warning' | 'error' | 'default' }> = {
  idle: { label: '空闲', color: 'success' },
  printing: { label: '打印中', color: 'processing' },
  maintenance: { label: '维护中', color: 'warning' },
  offline: { label: '离线', color: 'error' },
};

const machineTypes = ['FDM', 'SLA', 'SLS', 'SLM', 'DLP', 'MJF', 'Polyjet'];

export default function Machines() {
  const [machines, setMachines] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [formVisible, setFormVisible] = useState(false);
  const [editRecord, setEditRecord] = useState<any>(null);
  const [form] = Form.useForm();
  const [viewMode, setViewMode] = useState<'card' | 'table'>('card');

  const fetchMachines = async () => {
    setLoading(true);
    const res: any = await productionApi.machines();
    setMachines(res.data);
    setLoading(false);
  };

  useEffect(() => { fetchMachines(); }, []);

  const openCreate = () => { setEditRecord(null); form.resetFields(); setFormVisible(true); };
  const openEdit = (r: any) => { setEditRecord(r); form.setFieldsValue(r); setFormVisible(true); };

  const handleSubmit = async () => {
    const values = await form.validateFields();
    if (editRecord) {
      await productionApi.updateMachine(editRecord.id, values);
      message.success('更新成功');
    } else {
      await productionApi.createMachine(values);
      message.success('创建成功');
    }
    setFormVisible(false);
    fetchMachines();
  };

  const handleDelete = async (id: string) => {
    await productionApi.deleteMachine(id);
    message.success('删除成功');
    fetchMachines();
  };

  const handleStatusChange = async (id: string, status: string) => {
    await productionApi.updateMachine(id, { status });
    fetchMachines();
  };

  const columns = [
    { title: '编号', dataIndex: 'code', width: 100 },
    { title: '名称', dataIndex: 'name', width: 150 },
    { title: '类型', dataIndex: 'type', width: 70, render: (v: any) => v ? <Tag>{v}</Tag> : '-' },
    { title: '品牌/型号', width: 140, render: (_: any, r: any) => r.brand ? `${r.brand} ${r.model || ''}` : '-' },
    { title: '打印体积', dataIndex: 'build_volume', width: 130, render: (v: any) => v || '-' },
    { title: '状态', dataIndex: 'status', width: 120,
      render: (v: string, r: any) => (
        <Select size="small" value={v} style={{ width: 100 }}
          options={Object.entries(statusMap).map(([k, s]) => ({ value: k, label: s.label }))}
          onChange={val => handleStatusChange(r.id, val)} />
      )
    },
    { title: '当前任务', dataIndex: 'current_plan', width: 140,
      render: (v: any) => v ? <Tag color="processing">{v.order_no}</Tag> : <Text type="secondary">-</Text>
    },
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
        <Space>
          <Button size="small" onClick={() => setViewMode('card')} type={viewMode === 'card' ? 'primary' : 'default'}>卡片</Button>
          <Button size="small" onClick={() => setViewMode('table')} type={viewMode === 'table' ? 'primary' : 'default'}>列表</Button>
        </Space>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>添加设备</Button>
      </div>

      {viewMode === 'card' ? (
        <Row gutter={[16, 16]}>
          {machines.map(m => {
            const s = statusMap[m.status] || statusMap.offline;
            return (
              <Col key={m.id} xs={24} sm={12} lg={8} xl={6}>
                <Card
                  size="small"
                  title={
                    <Space>
                      <PrinterOutlined />
                      <span>{m.code}</span>
                      <Badge status={s.color} text={s.label} />
                    </Space>
                  }
                  extra={
                    <Space size={4}>
                      <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(m)} />
                      <Popconfirm title="确认删除？" onConfirm={() => handleDelete(m.id)}>
                        <Button size="small" danger icon={<DeleteOutlined />} />
                      </Popconfirm>
                    </Space>
                  }
                  hoverable
                >
                  <p><Text type="secondary">名称：</Text>{m.name}</p>
                  <p><Text type="secondary">类型：</Text>{m.type || '-'} {m.brand ? `/ ${m.brand} ${m.model || ''}` : ''}</p>
                  <p><Text type="secondary">体积：</Text>{m.build_volume || '-'}</p>
                  {m.current_plan && (
                    <p><Text type="secondary">任务：</Text><Tag color="processing">{m.current_plan.order_no}</Tag></p>
                  )}
                  <Select size="small" value={m.status} style={{ width: '100%', marginTop: 8 }}
                    options={Object.entries(statusMap).map(([k, s]) => ({ value: k, label: s.label }))}
                    onChange={val => handleStatusChange(m.id, val)} />
                </Card>
              </Col>
            );
          })}
        </Row>
      ) : (
        <Table dataSource={machines} columns={columns} rowKey="id" loading={loading} size="small" scroll={{ x: 900 }} pagination={false} />
      )}

      <Modal title={editRecord ? '编辑设备' : '添加设备'} open={formVisible} onCancel={() => setFormVisible(false)} onOk={handleSubmit} destroyOnClose>
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="code" label="设备编号" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="name" label="设备名称" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="type" label="设备类型"><Select options={machineTypes.map(t => ({ value: t, label: t }))} allowClear /></Form.Item></Col>
            <Col span={12}><Form.Item name="brand" label="品牌"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="model" label="型号"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="build_volume" label="打印体积"><Input placeholder="如: 256x256x256mm" /></Form.Item></Col>
            <Col span={12}><Form.Item name="location" label="位置"><Input placeholder="车间A区..." /></Form.Item></Col>
            <Col span={12}><Form.Item name="status" label="当前状态" initialValue="idle"><Select options={Object.entries(statusMap).map(([k, s]) => ({ value: k, label: s.label }))} /></Form.Item></Col>
            <Col span={24}><Form.Item name="supported_materials" label="支持材料"><Input placeholder="PLA, ABS, PETG..." /></Form.Item></Col>
            <Col span={24}><Form.Item name="notes" label="备注"><Input.TextArea rows={2} /></Form.Item></Col>
          </Row>
        </Form>
      </Modal>
    </div>
  );
}
