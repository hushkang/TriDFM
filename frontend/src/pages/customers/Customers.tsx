import React, { useState, useEffect } from 'react';
import { Table, Button, Space, Tag, Input, Select, Card, Typography, Modal, Form, message, Row, Col, Popconfirm, Drawer, Descriptions, Statistic } from 'antd';
import { PlusOutlined, SearchOutlined, EditOutlined, DeleteOutlined, EyeOutlined } from '@ant-design/icons';
import { customerApi } from '../../api';
import dayjs from 'dayjs';

const { Title, Text } = Typography;

const levelOptions = [
  { value: 'normal', label: '普通', color: 'default' },
  { value: 'vip', label: 'VIP', color: 'gold' },
  { value: 'key', label: '重点', color: 'red' },
];

const typeOptions = [
  { value: 'individual', label: '个人' },
  { value: 'company', label: '企业' },
];

const countryOptions = ['中国', '美国', '德国', '英国', '法国', '日本', '韩国', '澳大利亚', '加拿大', '其他'];

export default function Customers() {
  const [list, setList] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<any>({});
  const [formVisible, setFormVisible] = useState(false);
  const [editRecord, setEditRecord] = useState<any>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<any>(null);
  const [form] = Form.useForm();

  const fetchList = async () => {
    setLoading(true);
    const res: any = await customerApi.list({ page, pageSize: 20, ...filters });
    setList(res.data.list);
    setTotal(res.data.total);
    setLoading(false);
  };

  useEffect(() => { fetchList(); }, [page, filters]);

  const openCreate = () => { setEditRecord(null); form.resetFields(); setFormVisible(true); };
  const openEdit = (record: any) => { setEditRecord(record); form.setFieldsValue(record); setFormVisible(true); };

  const handleSubmit = async () => {
    const values = await form.validateFields();
    if (editRecord) {
      await customerApi.update(editRecord.id, values);
      message.success('更新成功');
    } else {
      await customerApi.create(values);
      message.success('创建成功');
    }
    setFormVisible(false);
    fetchList();
  };

  const handleDelete = async (id: string) => {
    await customerApi.delete(id);
    message.success('删除成功');
    fetchList();
  };

  const showDetail = async (id: string) => {
    setDetailId(id);
    const [detailRes, statsRes]: any = await Promise.all([customerApi.get(id), customerApi.stats(id)]);
    setDetailData({ ...detailRes.data, stats: statsRes.data });
  };

  const columns = [
    { title: '客户编号', dataIndex: 'code', width: 110, render: (v: string) => <Text code style={{ fontSize: 12 }}>{v}</Text> },
    { title: '客户名称', dataIndex: 'name', width: 120 },
    { title: '公司', dataIndex: 'company', width: 140, ellipsis: true, render: (v: any) => v || '-' },
    { title: '类型', dataIndex: 'type', width: 70, render: (v: string) => <Tag>{typeOptions.find(t => t.value === v)?.label}</Tag> },
    { title: '等级', dataIndex: 'level', width: 70, render: (v: string) => { const l = levelOptions.find(o => o.value === v); return <Tag color={l?.color}>{l?.label}</Tag>; } },
    { title: '国家/地区', dataIndex: 'country', width: 100, render: (v: any) => v || '-' },
    { title: '手机', dataIndex: 'phone', width: 130, render: (v: any) => v || '-' },
    { title: '邮箱', dataIndex: 'email', width: 160, ellipsis: true, render: (v: any) => v || '-' },
    { title: '来源', dataIndex: 'source', width: 90, render: (v: any) => v || '-' },
    { title: '创建时间', dataIndex: 'created_at', width: 100, render: (v: string) => dayjs(v).format('YYYY-MM-DD') },
    {
      title: '操作', width: 110, fixed: 'right' as const,
      render: (_: any, r: any) => (
        <Space size={4}>
          <Button size="small" icon={<EyeOutlined />} onClick={() => showDetail(r.id)} />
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
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
        <Title level={4} style={{ margin: 0 }}>客户管理</Title>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建客户</Button>
      </div>

      <Card style={{ marginBottom: 16 }} size="small">
        <Row gutter={[12, 8]}>
          <Col flex="220px">
            <Input placeholder="搜索姓名/编号/手机/邮箱" prefix={<SearchOutlined />} allowClear
              onChange={e => setFilters((f: any) => ({ ...f, keyword: e.target.value || undefined }))} />
          </Col>
          <Col flex="110px">
            <Select placeholder="类型" style={{ width: '100%' }} allowClear options={typeOptions}
              onChange={v => setFilters((f: any) => ({ ...f, type: v }))} />
          </Col>
          <Col flex="110px">
            <Select placeholder="等级" style={{ width: '100%' }} allowClear options={levelOptions}
              onChange={v => setFilters((f: any) => ({ ...f, level: v }))} />
          </Col>
        </Row>
      </Card>

      <Card>
        <Table dataSource={list} columns={columns} rowKey="id" loading={loading} size="small" scroll={{ x: 1100 }}
          pagination={{ current: page, pageSize: 20, total, showTotal: t => `共 ${t} 条`, onChange: setPage }} />
      </Card>

      {/* 新建/编辑表单 */}
      <Modal title={editRecord ? '编辑客户' : '新建客户'} open={formVisible} onCancel={() => setFormVisible(false)} onOk={handleSubmit} width={700} destroyOnClose>
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="name" label="客户姓名" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="type" label="客户类型" initialValue="individual"><Select options={typeOptions} /></Form.Item></Col>
            <Col span={12}><Form.Item name="company" label="公司名称"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="level" label="客户等级" initialValue="normal"><Select options={levelOptions} /></Form.Item></Col>
            <Col span={12}><Form.Item name="phone" label="手机号"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="email" label="邮箱"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="country" label="国家/地区"><Select showSearch options={countryOptions.map(c => ({ value: c, label: c }))} /></Form.Item></Col>
            <Col span={12}><Form.Item name="source" label="客户来源"><Input placeholder="阿里巴巴/展会/朋友介绍..." /></Form.Item></Col>
            <Col span={12}><Form.Item name="wechat" label="微信"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="whatsapp" label="WhatsApp"><Input /></Form.Item></Col>
            <Col span={24}><Form.Item name="address" label="地址"><Input /></Form.Item></Col>
            <Col span={24}><Form.Item name="notes" label="备注"><Input.TextArea rows={3} /></Form.Item></Col>
          </Row>
        </Form>
      </Modal>

      {/* 客户详情 */}
      <Drawer title="客户详情" open={!!detailId} onClose={() => { setDetailId(null); setDetailData(null); }} width={600}>
        {detailData && (
          <>
            <Row gutter={16} style={{ marginBottom: 24 }}>
              <Col span={8}><Statistic title="累计订单" value={detailData.stats?.totalOrders} suffix="单" /></Col>
              <Col span={8}><Statistic title="累计金额" value={detailData.stats?.totalAmount} precision={2} prefix="¥" /></Col>
              <Col span={8}><Statistic title="待收款" value={detailData.stats?.unpaidAmount} precision={2} prefix="¥" valueStyle={{ color: '#f5222d' }} /></Col>
            </Row>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="编号"><Text code>{detailData.code}</Text></Descriptions.Item>
              <Descriptions.Item label="姓名">{detailData.name}</Descriptions.Item>
              <Descriptions.Item label="公司">{detailData.company || '-'}</Descriptions.Item>
              <Descriptions.Item label="等级"><Tag color={levelOptions.find(l => l.value === detailData.level)?.color}>{levelOptions.find(l => l.value === detailData.level)?.label}</Tag></Descriptions.Item>
              <Descriptions.Item label="手机">{detailData.phone || '-'}</Descriptions.Item>
              <Descriptions.Item label="邮箱">{detailData.email || '-'}</Descriptions.Item>
              <Descriptions.Item label="国家">{detailData.country || '-'}</Descriptions.Item>
              <Descriptions.Item label="来源">{detailData.source || '-'}</Descriptions.Item>
              <Descriptions.Item label="微信">{detailData.wechat || '-'}</Descriptions.Item>
              <Descriptions.Item label="WhatsApp">{detailData.whatsapp || '-'}</Descriptions.Item>
              <Descriptions.Item label="地址" span={2}>{detailData.address || '-'}</Descriptions.Item>
              <Descriptions.Item label="备注" span={2}>{detailData.notes || '-'}</Descriptions.Item>
            </Descriptions>
          </>
        )}
      </Drawer>
    </div>
  );
}
