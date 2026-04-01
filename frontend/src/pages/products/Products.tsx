import React, { useState, useEffect } from 'react';
import { Table, Button, Space, Tag, Input, Select, Card, Typography, Modal, Form, InputNumber, message, Row, Col, Popconfirm, Tree } from 'antd';
import { PlusOutlined, SearchOutlined, EditOutlined, DeleteOutlined, AppstoreOutlined } from '@ant-design/icons';
import { productApi } from '../../api';

const { Title, Text } = Typography;

const materialOptions = ['PLA', 'ABS', 'PETG', 'TPU', 'Resin', 'Nylon', 'Carbon Fiber', 'Metal', 'Other'];
const surfaceOptions = ['原色', '打磨', '喷漆', '电镀', '染色', '其他'];

export default function Products() {
  const [list, setList] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<any>({});
  const [categories, setCategories] = useState<any[]>([]);
  const [formVisible, setFormVisible] = useState(false);
  const [catFormVisible, setCatFormVisible] = useState(false);
  const [editRecord, setEditRecord] = useState<any>(null);
  const [editCat, setEditCat] = useState<any>(null);
  const [form] = Form.useForm();
  const [catForm] = Form.useForm();

  const fetchCategories = async () => {
    const res: any = await productApi.categories();
    setCategories(res.data);
  };

  const fetchList = async () => {
    setLoading(true);
    const res: any = await productApi.list({ page, pageSize: 20, ...filters });
    setList(res.data.list);
    setTotal(res.data.total);
    setLoading(false);
  };

  useEffect(() => { fetchCategories(); }, []);
  useEffect(() => { fetchList(); }, [page, filters]);

  const openCreate = () => { setEditRecord(null); form.resetFields(); setFormVisible(true); };
  const openEdit = (r: any) => { setEditRecord(r); form.setFieldsValue(r); setFormVisible(true); };

  const handleSubmit = async () => {
    const values = await form.validateFields();
    if (editRecord) {
      await productApi.update(editRecord.id, values);
      message.success('更新成功');
    } else {
      await productApi.create(values);
      message.success('创建成功');
    }
    setFormVisible(false);
    fetchList();
  };

  const handleDelete = async (id: string) => {
    await productApi.delete(id);
    message.success('删除成功');
    fetchList();
  };

  const handleCatSubmit = async () => {
    const values = await catForm.validateFields();
    if (editCat) {
      await productApi.updateCategory(editCat.id, values);
    } else {
      await productApi.createCategory(values);
    }
    message.success('操作成功');
    setCatFormVisible(false);
    catForm.resetFields();
    fetchCategories();
  };

  const catOptions = categories.map(c => ({ value: c.id, label: c.name }));
  const treeData = categories.filter(c => !c.parent_id).map(c => ({
    key: c.id, title: c.name,
    children: categories.filter(sub => sub.parent_id === c.id).map(s => ({ key: s.id, title: s.name }))
  }));

  const columns = [
    { title: '产品编号', dataIndex: 'code', width: 110, render: (v: string) => <Text code style={{ fontSize: 12 }}>{v}</Text> },
    { title: '名称', dataIndex: 'name', width: 160 },
    { title: '分类', dataIndex: 'category_name', width: 100, render: (v: any) => v ? <Tag>{v}</Tag> : '-' },
    { title: '材料', dataIndex: 'material', width: 90, render: (v: any) => v ? <Tag color="blue">{v}</Tag> : '-' },
    { title: '颜色', dataIndex: 'color', width: 80, render: (v: any) => v || '-' },
    { title: '单位', dataIndex: 'unit', width: 60 },
    { title: '售价', dataIndex: 'unit_price', width: 90, render: (v: number) => <Text strong>¥{v?.toFixed(2)}</Text> },
    { title: '成本', dataIndex: 'cost_price', width: 90, render: (v: number) => v ? `¥${v.toFixed(2)}` : '-' },
    { title: '打印时长', dataIndex: 'print_time', width: 90, render: (v: any) => v ? `${v}h` : '-' },
    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => <Tag color={v === 'active' ? 'success' : 'default'}>{v === 'active' ? '在售' : '停售'}</Tag> },
    {
      title: '操作', width: 90, fixed: 'right' as const,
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
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
        <Title level={4} style={{ margin: 0 }}>产品管理</Title>
        <Space>
          <Button icon={<AppstoreOutlined />} onClick={() => { setEditCat(null); catForm.resetFields(); setCatFormVisible(true); }}>管理分类</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建产品</Button>
        </Space>
      </div>

      <Card style={{ marginBottom: 16 }} size="small">
        <Row gutter={[12, 8]}>
          <Col flex="200px">
            <Input placeholder="搜索产品名称/编号" prefix={<SearchOutlined />} allowClear
              onChange={e => setFilters((f: any) => ({ ...f, keyword: e.target.value || undefined }))} />
          </Col>
          <Col flex="120px">
            <Select placeholder="分类" style={{ width: '100%' }} allowClear options={catOptions}
              onChange={v => setFilters((f: any) => ({ ...f, category_id: v }))} />
          </Col>
          <Col flex="120px">
            <Select placeholder="材料" style={{ width: '100%' }} allowClear
              options={materialOptions.map(m => ({ value: m, label: m }))}
              onChange={v => setFilters((f: any) => ({ ...f, material: v }))} />
          </Col>
          <Col flex="100px">
            <Select placeholder="状态" style={{ width: '100%' }} allowClear
              options={[{ value: 'active', label: '在售' }, { value: 'inactive', label: '停售' }]}
              onChange={v => setFilters((f: any) => ({ ...f, status: v }))} />
          </Col>
        </Row>
      </Card>

      <Card>
        <Table dataSource={list} columns={columns} rowKey="id" loading={loading} size="small" scroll={{ x: 1000 }}
          pagination={{ current: page, pageSize: 20, total, showTotal: t => `共 ${t} 条`, onChange: setPage }} />
      </Card>

      {/* 产品表单 */}
      <Modal title={editRecord ? '编辑产品' : '新建产品'} open={formVisible} onCancel={() => setFormVisible(false)} onOk={handleSubmit} width={700} destroyOnClose>
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="name" label="产品名称" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="category_id" label="产品分类"><Select allowClear options={catOptions} /></Form.Item></Col>
            <Col span={12}><Form.Item name="material" label="材料"><Select options={materialOptions.map(m => ({ value: m, label: m }))} allowClear showSearch /></Form.Item></Col>
            <Col span={12}><Form.Item name="color" label="颜色"><Input placeholder="白色/黑色/定制..." /></Form.Item></Col>
            <Col span={12}><Form.Item name="surface" label="表面处理"><Select options={surfaceOptions.map(s => ({ value: s, label: s }))} allowClear /></Form.Item></Col>
            <Col span={12}><Form.Item name="unit" label="单位" initialValue="pcs"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="unit_price" label="销售价格(¥)" rules={[{ required: true }]}><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="cost_price" label="成本价格(¥)"><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="weight" label="重量(g)"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="print_time" label="打印时长(h)"><InputNumber min={0} precision={1} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="dimensions" label="尺寸"><Input placeholder="LxWxH mm" /></Form.Item></Col>
            <Col span={12}><Form.Item name="status" label="状态" initialValue="active"><Select options={[{ value: 'active', label: '在售' }, { value: 'inactive', label: '停售' }]} /></Form.Item></Col>
            <Col span={24}><Form.Item name="description" label="产品描述"><Input.TextArea rows={3} /></Form.Item></Col>
          </Row>
        </Form>
      </Modal>

      {/* 分类管理 */}
      <Modal title="产品分类管理" open={catFormVisible} onCancel={() => setCatFormVisible(false)} footer={null} width={500}>
        <div style={{ marginBottom: 16 }}>
          {treeData.length > 0 && <Tree treeData={treeData} defaultExpandAll
            titleRender={(node: any) => (
              <span>
                {node.title}
                <Button size="small" type="link" onClick={(e) => { e.stopPropagation(); setEditCat({ id: node.key, name: node.title }); catForm.setFieldsValue({ name: node.title }); }}>编辑</Button>
                <Button size="small" type="link" danger onClick={async (e) => { e.stopPropagation(); await productApi.deleteCategory(node.key); fetchCategories(); }}>删除</Button>
              </span>
            )}
          />}
        </div>
        <Form form={catForm} layout="inline" onFinish={handleCatSubmit}>
          <Form.Item name="name" rules={[{ required: true, message: '请输入分类名称' }]}><Input placeholder="分类名称" /></Form.Item>
          <Form.Item name="parent_id"><Select allowClear placeholder="父分类(可选)" options={catOptions} style={{ width: 160 }} /></Form.Item>
          <Button type="primary" htmlType="submit">{editCat ? '更新' : '添加'}</Button>
          {editCat && <Button onClick={() => { setEditCat(null); catForm.resetFields(); }}>取消</Button>}
        </Form>
      </Modal>
    </div>
  );
}
