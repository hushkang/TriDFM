import React, { useState, useEffect } from 'react';
import { Table, Button, Space, Tag, Input, Select, Card, Typography, Modal, Form, message, Row, Col, Popconfirm } from 'antd';
import { PlusOutlined, SearchOutlined, EditOutlined } from '@ant-design/icons';
import { userApi } from '../../api';
import dayjs from 'dayjs';

const { Title } = Typography;

const roleOptions = [
  { value: 'admin', label: '管理员', color: 'red' },
  { value: 'manager', label: '经理', color: 'orange' },
  { value: 'salesperson', label: '销售', color: 'blue' },
  { value: 'operator', label: '操作员', color: 'default' },
];

export default function Users() {
  const [list, setList] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [formVisible, setFormVisible] = useState(false);
  const [editRecord, setEditRecord] = useState<any>(null);
  const [filters, setFilters] = useState<any>({});
  const [form] = Form.useForm();

  const currentUser = JSON.parse(localStorage.getItem('user') || '{}');

  const fetchList = async () => {
    setLoading(true);
    const res: any = await userApi.list(filters);
    setList(res.data);
    setLoading(false);
  };

  useEffect(() => { fetchList(); }, [filters]);

  const openCreate = () => { setEditRecord(null); form.resetFields(); setFormVisible(true); };
  const openEdit = (r: any) => { setEditRecord(r); form.setFieldsValue(r); setFormVisible(true); };

  const handleSubmit = async () => {
    const values = await form.validateFields();
    if (editRecord) {
      await userApi.update(editRecord.id, values);
      message.success('更新成功');
    } else {
      await userApi.create(values);
      message.success('创建成功');
    }
    setFormVisible(false);
    fetchList();
  };

  const handleDisable = async (id: string) => {
    await userApi.delete(id);
    message.success('已停用');
    fetchList();
  };

  const columns = [
    { title: '用户名', dataIndex: 'username', width: 120 },
    { title: '姓名', dataIndex: 'name', width: 100 },
    { title: '角色', dataIndex: 'role', width: 90, render: (v: string) => { const r = roleOptions.find(o => o.value === v); return <Tag color={r?.color}>{r?.label}</Tag>; } },
    { title: '邮箱', dataIndex: 'email', width: 180, render: (v: any) => v || '-' },
    { title: '手机', dataIndex: 'phone', width: 130, render: (v: any) => v || '-' },
    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => <Tag color={v === 'active' ? 'success' : 'default'}>{v === 'active' ? '正常' : '停用'}</Tag> },
    { title: '创建时间', dataIndex: 'created_at', width: 120, render: (v: string) => dayjs(v).format('YYYY-MM-DD') },
    {
      title: '操作', width: 110,
      render: (_: any, r: any) => (
        <Space size={4}>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)}>编辑</Button>
          {r.id !== currentUser.id && (
            <Popconfirm title="确认停用该用户？" onConfirm={() => handleDisable(r.id)}>
              <Button size="small" danger disabled={r.status !== 'active'}>停用</Button>
            </Popconfirm>
          )}
        </Space>
      )
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
        <Title level={4} style={{ margin: 0 }}>用户管理</Title>
        {currentUser.role === 'admin' && <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建用户</Button>}
      </div>

      <Card style={{ marginBottom: 16 }} size="small">
        <Row gutter={[12, 8]}>
          <Col flex="200px">
            <Input placeholder="搜索姓名/用户名" prefix={<SearchOutlined />} allowClear
              onChange={e => setFilters((f: any) => ({ ...f, keyword: e.target.value || undefined }))} />
          </Col>
          <Col flex="120px">
            <Select placeholder="角色" style={{ width: '100%' }} allowClear options={roleOptions}
              onChange={v => setFilters((f: any) => ({ ...f, role: v }))} />
          </Col>
        </Row>
      </Card>

      <Card>
        <Table dataSource={list} columns={columns} rowKey="id" loading={loading} size="small" pagination={false} />
      </Card>

      <Modal title={editRecord ? '编辑用户' : '新建用户'} open={formVisible} onCancel={() => setFormVisible(false)} onOk={handleSubmit} destroyOnClose>
        <Form form={form} layout="vertical">
          {!editRecord && (
            <>
              <Form.Item name="username" label="用户名" rules={[{ required: true }]}><Input /></Form.Item>
              <Form.Item name="password" label="初始密码" rules={[{ required: true, min: 6 }]}><Input.Password /></Form.Item>
            </>
          )}
          <Form.Item name="name" label="姓名" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="role" label="角色" initialValue="operator">
            <Select options={roleOptions} />
          </Form.Item>
          <Form.Item name="email" label="邮箱"><Input /></Form.Item>
          <Form.Item name="phone" label="手机号"><Input /></Form.Item>
          {editRecord && (
            <Form.Item name="status" label="状态">
              <Select options={[{ value: 'active', label: '正常' }, { value: 'inactive', label: '停用' }]} />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </div>
  );
}
