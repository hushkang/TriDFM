import React, { useState, useEffect, useCallback } from 'react';
import {
  Table, Button, Space, Tag, Input, Select, Card, Typography, Upload,
  message, Row, Col, Popconfirm, Tooltip, Modal, Descriptions, Form,
  Progress, Drawer, Tabs, Divider, Badge, InputNumber,
} from 'antd';
import {
  UploadOutlined, SearchOutlined, DeleteOutlined, DownloadOutlined,
  EyeOutlined, CloudOutlined, LinkOutlined, PlusOutlined, EditOutlined,
} from '@ant-design/icons';
import { modelApi, productApi, orderApi, cloudApi } from '../../api';
import dayjs from 'dayjs';
import type { UploadProps } from 'antd';
import ModelViewer3D from './ModelViewer3D';
import CloudFileBrowser from './CloudFileBrowser';

const { Title, Text, Paragraph } = Typography;
const { Dragger } = Upload;

const MODEL_TYPES = [
  { value: 'standard', label: '标准产品', color: 'blue' },
  { value: 'custom',   label: '客户定制', color: 'purple' },
  { value: 'sample',   label: '打样',     color: 'orange' },
  { value: 'repair',   label: '修复件',   color: 'red' },
];

const STATUS_OPTIONS = [
  { value: 'pending',  label: '待审核', color: 'gold' },
  { value: 'approved', label: '已审核', color: 'success' },
  { value: 'rejected', label: '已拒绝', color: 'error' },
  { value: 'archived', label: '已归档', color: 'default' },
];

const FILE_TYPE_COLORS: Record<string, string> = {
  '3mf': 'geekblue', stl: 'blue', obj: 'cyan',
  step: 'purple', stp: 'purple', iges: 'magenta', igs: 'magenta',
  dxf: 'orange', dwg: 'orange', pdf: 'red',
  png: 'green', jpg: 'green', jpeg: 'green',
};

const PREVIEWABLE = new Set(['3mf', 'stl', 'obj']);

function fmtSize(bytes: number) {
  if (!bytes) return '-';
  if (bytes > 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  if (bytes > 1024)         return (bytes / 1024).toFixed(0) + ' KB';
  return bytes + ' B';
}

// ── 产品关联编辑组件 ─────────────────────────────────────
function ProductLinker({ modelId, links, products, orders, onChange }: {
  modelId: string; links: any[]; products: any[]; orders: any[]; onChange: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [form] = Form.useForm();

  const handleAdd = async () => {
    const values = await form.validateFields();
    if (!values.product_id && !values.product_name && !values.order_id) {
      return message.warning('请至少选择产品、填写名称或关联订单');
    }
    await modelApi.addProduct(modelId, values);
    message.success('关联成功');
    form.resetFields();
    setAdding(false);
    onChange();
  };

  const handleRemove = async (linkId: string) => {
    await modelApi.removeProduct(modelId, linkId);
    message.success('已解除');
    onChange();
  };

  return (
    <div>
      {links.map(link => {
        const typeLabel = MODEL_TYPES.find(t => t.value === link.relation_type);
        return (
          <Tag
            key={link.id}
            color={link.product_id ? 'blue' : link.order_id ? 'purple' : 'default'}
            closable
            onClose={() => handleRemove(link.id)}
            style={{ marginBottom: 6, fontSize: 13, padding: '2px 8px' }}
          >
            <LinkOutlined style={{ marginRight: 4 }} />
            {link.std_product_name || link.product_name || (link.order_no ? `订单 ${link.order_no}` : '未知')}
            {typeLabel && <span style={{ marginLeft: 4, opacity: 0.7 }}>({typeLabel.label})</span>}
          </Tag>
        );
      })}

      {adding ? (
        <Card size="small" style={{ marginTop: 8, background: '#f6ffed', border: '1px dashed #52c41a' }}>
          <Form form={form} layout="vertical" size="small">
            <Row gutter={8}>
              <Col span={10}>
                <Form.Item name="product_id" label="关联标准产品">
                  <Select showSearch allowClear placeholder="选择产品"
                    filterOption={(i, o) => (o?.label as string)?.toLowerCase().includes(i.toLowerCase())}
                    options={products.map(p => ({ value: p.id, label: p.name }))} />
                </Form.Item>
              </Col>
              <Col span={7}>
                <Form.Item name="product_name" label="或：自定义名称">
                  <Input placeholder="临时/定制产品名" />
                </Form.Item>
              </Col>
              <Col span={7}>
                <Form.Item name="order_id" label="关联订单">
                  <Select showSearch allowClear placeholder="选择订单"
                    filterOption={(i, o) => (o?.label as string)?.includes(i)}
                    options={orders.map(o => ({ value: o.id, label: o.order_no }))} />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item name="relation_type" label="关联类型" initialValue="primary">
              <Select options={[
                { value: 'primary',   label: '主文件' },
                { value: 'variant',   label: '变体' },
                { value: 'reference', label: '参考' },
              ]} style={{ width: 120 }} />
            </Form.Item>
            <Space>
              <Button size="small" type="primary" onClick={handleAdd}>确认</Button>
              <Button size="small" onClick={() => { setAdding(false); form.resetFields(); }}>取消</Button>
            </Space>
          </Form>
        </Card>
      ) : (
        <Button size="small" icon={<PlusOutlined />} type="dashed" onClick={() => setAdding(true)} style={{ marginTop: 4 }}>
          添加关联
        </Button>
      )}
    </div>
  );
}

// ── 主组件 ───────────────────────────────────────────────
export default function Models() {
  const [list, setList]       = useState<any[]>([]);
  const [total, setTotal]     = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage]       = useState(1);
  const [filters, setFilters] = useState<any>({});

  const [uploadModal, setUploadModal]   = useState(false);
  const [cloudModal, setCloudModal]     = useState(false);
  const [detailDrawer, setDetailDrawer] = useState(false);
  const [viewerModal, setViewerModal]   = useState(false);

  const [activeRecord, setActiveRecord] = useState<any>(null);
  const [viewerUrl, setViewerUrl]       = useState('');
  const [viewerType, setViewerType]     = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploading, setUploading]       = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [uploadForm]  = Form.useForm();
  const [editForm]    = Form.useForm();
  const [editModal, setEditModal] = useState(false);

  // 关联数据
  const [products, setProducts] = useState<any[]>([]);
  const [orders, setOrders]     = useState<any[]>([]);
  // 产品链接临时态（上传时）
  const [uploadLinks, setUploadLinks]   = useState<any[]>([]);

  useEffect(() => {
    productApi.list({ pageSize: 500 }).then((r: any) => setProducts(r.data.list));
    orderApi.list({ pageSize: 200 }).then((r: any) => setOrders(r.data.list));
  }, []);

  const fetchList = useCallback(async () => {
    setLoading(true);
    const res: any = await modelApi.list({ page, pageSize: 20, ...filters });
    setList(res.data.list);
    setTotal(res.data.total);
    setLoading(false);
  }, [page, filters]);

  useEffect(() => { fetchList(); }, [fetchList]);

  // ── 打开 3D 预览 ──────────────────────────────────────
  const open3DViewer = async (record: any) => {
    try {
      const res: any = await modelApi.viewUrl(record.id);
      setViewerUrl(res.data.url);
      setViewerType(record.file_type);
      setActiveRecord(record);
      setViewerModal(true);
    } catch {
      message.error('无法获取文件地址');
    }
  };

  // ── 查看详情 ──────────────────────────────────────────
  const openDetail = async (record: any) => {
    const res: any = await modelApi.get(record.id);
    setActiveRecord(res.data);
    setDetailDrawer(true);
  };

  const refreshDetail = async () => {
    if (!activeRecord) return;
    const res: any = await modelApi.get(activeRecord.id);
    setActiveRecord(res.data);
    fetchList();
  };

  // ── 本地上传 ──────────────────────────────────────────
  const handleUpload = async () => {
    if (!pendingFiles.length) return message.warning('请选择文件');
    const values = uploadForm.getFieldsValue();
    const formData = new FormData();
    pendingFiles.forEach(f => formData.append('files', f));
    formData.append('model_type', values.model_type || 'standard');
    if (values.notes) formData.append('notes', values.notes);
    if (values.tags)  formData.append('tags', values.tags);
    if (uploadLinks.length) formData.append('products', JSON.stringify(uploadLinks));

    setUploading(true);
    setUploadProgress(0);
    try {
      await modelApi.upload(formData, pct => setUploadProgress(pct));
      message.success(`上传完成`);
      setUploadModal(false);
      setPendingFiles([]);
      setUploadLinks([]);
      uploadForm.resetFields();
      fetchList();
    } finally {
      setUploading(false);
    }
  };

  // ── 云端导入 ─────────────────────────────────────────
  const handleCloudImport = async (files: any[]) => {
    let ok = 0;
    for (const f of files) {
      await cloudApi.importFile(f);
      ok++;
    }
    message.success(`成功导入 ${ok} 个文件`);
    setCloudModal(false);
    fetchList();
  };

  // ── 删除 ─────────────────────────────────────────────
  const handleDelete = async (id: string) => {
    await modelApi.delete(id);
    message.success('删除成功');
    fetchList();
  };

  // ── 状态更新 ─────────────────────────────────────────
  const handleStatusChange = async (id: string, status: string) => {
    await modelApi.update(id, { status });
    fetchList();
  };

  // ── 编辑信息 ─────────────────────────────────────────
  const openEdit = (record: any) => {
    setActiveRecord(record);
    editForm.setFieldsValue({
      name: record.name, version: record.version, model_type: record.model_type,
      status: record.status, tags: record.tags, notes: record.notes,
    });
    setEditModal(true);
  };

  const handleEdit = async () => {
    const values = await editForm.validateFields();
    await modelApi.update(activeRecord.id, values);
    message.success('更新成功');
    setEditModal(false);
    fetchList();
  };

  // ── 上传文件选择时临时关联产品 ───────────────────────
  const addUploadLink = () => setUploadLinks(prev => [...prev, { _id: Date.now(), product_id: null, product_name: '', order_id: null, relation_type: 'primary' }]);
  const removeUploadLink = (id: number) => setUploadLinks(prev => prev.filter(l => l._id !== id));
  const updateUploadLink = (id: number, field: string, value: any) => {
    setUploadLinks(prev => prev.map(l => l._id === id ? { ...l, [field]: value } : l));
  };

  const draggerProps: UploadProps = {
    multiple: true,
    beforeUpload: (_, fileList) => {
      setPendingFiles(prev => {
        const next = [...prev];
        fileList.forEach(f => { if (!next.find(p => p.name === f.name)) next.push(f as any); });
        return next;
      });
      return false;
    },
    fileList: pendingFiles.map(f => ({ uid: f.name, name: f.name, status: 'done' as const, size: f.size })),
    onRemove: file => setPendingFiles(prev => prev.filter(f => f.name !== file.name)),
  };

  // ── 表格列 ───────────────────────────────────────────
  const columns = [
    {
      title: '文件',
      dataIndex: 'original_name',
      ellipsis: true,
      width: 240,
      render: (v: string, r: any) => (
        <Space size={4}>
          <Tag
            color={FILE_TYPE_COLORS[r.file_type] || 'default'}
            style={{ fontSize: 10, marginRight: 0 }}
          >
            {r.file_type?.toUpperCase()}
          </Tag>
          {PREVIEWABLE.has(r.file_type) && (
            <Tooltip title="3D预览">
              <EyeOutlined
                style={{ color: '#1890ff', cursor: 'pointer' }}
                onClick={() => open3DViewer(r)}
              />
            </Tooltip>
          )}
          <Tooltip title={v}>
            <Text ellipsis style={{ maxWidth: 160 }}>{v}</Text>
          </Tooltip>
          {r.source === 'cloud' && <Tooltip title="云端文件"><CloudOutlined style={{ color: '#52c41a' }} /></Tooltip>}
        </Space>
      ),
    },
    {
      title: '关联',
      dataIndex: 'products',
      width: 180,
      render: (products: any[], r: any) => {
        if (!products?.length) {
          const mt = MODEL_TYPES.find(t => t.value === r.model_type);
          return <Tag color={mt?.color}>{mt?.label || r.model_type}</Tag>;
        }
        return (
          <Space size={4} wrap>
            {products.slice(0, 2).map((p: any) => (
              <Tag key={p.id} color={p.product_id ? 'blue' : p.order_id ? 'purple' : 'default'} style={{ fontSize: 11 }}>
                <LinkOutlined /> {p.display_name}
              </Tag>
            ))}
            {products.length > 2 && <Tag>+{products.length - 2}</Tag>}
          </Space>
        );
      },
    },
    { title: '版本', dataIndex: 'version', width: 65 },
    {
      title: '大小', dataIndex: 'file_size', width: 80,
      render: (v: number) => fmtSize(v),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 110,
      render: (v: string, r: any) => (
        <Select
          size="small" value={v} style={{ width: 100 }}
          options={STATUS_OPTIONS}
          onChange={val => handleStatusChange(r.id, val)}
        />
      ),
    },
    { title: '上传人', dataIndex: 'uploader_name', width: 80 },
    {
      title: '上传时间', dataIndex: 'created_at', width: 110,
      render: (v: string) => dayjs(v).format('MM-DD HH:mm'),
    },
    {
      title: '操作', width: 160, fixed: 'right' as const,
      render: (_: any, r: any) => (
        <Space size={3}>
          {PREVIEWABLE.has(r.file_type) && (
            <Tooltip title="3D预览">
              <Button size="small" icon={<EyeOutlined />} onClick={() => open3DViewer(r)} />
            </Tooltip>
          )}
          <Tooltip title="详情/关联">
            <Button size="small" icon={<LinkOutlined />} onClick={() => openDetail(r)} />
          </Tooltip>
          <Tooltip title="编辑">
            <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)} />
          </Tooltip>
          <Tooltip title="下载">
            <Button size="small" icon={<DownloadOutlined />}
              onClick={() => window.open(modelApi.downloadUrl(r.id), '_blank')} />
          </Tooltip>
          <Popconfirm title="确认删除？" onConfirm={() => handleDelete(r.id)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
        <Title level={4} style={{ margin: 0 }}>模型图纸管理</Title>
        <Space>
          <Button icon={<CloudOutlined />} onClick={() => setCloudModal(true)}>从私有云导入</Button>
          <Button type="primary" icon={<UploadOutlined />} onClick={() => setUploadModal(true)}>上传文件</Button>
        </Space>
      </div>

      {/* 筛选栏 */}
      <Card size="small" style={{ marginBottom: 12 }}>
        <Row gutter={[12, 8]}>
          <Col flex="220px">
            <Input placeholder="搜索文件名/标签" prefix={<SearchOutlined />} allowClear
              onChange={e => setFilters((f: any) => ({ ...f, keyword: e.target.value || undefined }))} />
          </Col>
          <Col flex="120px">
            <Select placeholder="模型类型" style={{ width: '100%' }} allowClear
              options={MODEL_TYPES} onChange={v => setFilters((f: any) => ({ ...f, model_type: v }))} />
          </Col>
          <Col flex="120px">
            <Select placeholder="状态" style={{ width: '100%' }} allowClear
              options={STATUS_OPTIONS} onChange={v => setFilters((f: any) => ({ ...f, status: v }))} />
          </Col>
          <Col flex="120px">
            <Select placeholder="文件格式" style={{ width: '100%' }} allowClear
              options={['3mf','stl','obj','step','pdf','dxf','dwg','png'].map(t => ({ value: t, label: t.toUpperCase() }))}
              onChange={v => setFilters((f: any) => ({ ...f, file_type: v }))} />
          </Col>
          <Col flex="110px">
            <Select placeholder="来源" style={{ width: '100%' }} allowClear
              options={[{ value: 'local', label: '本地' }, { value: 'cloud', label: '私有云' }]}
              onChange={v => setFilters((f: any) => ({ ...f, source: v }))} />
          </Col>
        </Row>
      </Card>

      <Card>
        <Table
          dataSource={list}
          columns={columns}
          rowKey="id"
          loading={loading}
          size="small"
          scroll={{ x: 1100 }}
          pagination={{ current: page, pageSize: 20, total, showTotal: t => `共 ${t} 条`, onChange: setPage }}
        />
      </Card>

      {/* ── 上传弹窗 ─── */}
      <Modal
        title="上传模型/图纸文件"
        open={uploadModal}
        onCancel={() => { setUploadModal(false); setPendingFiles([]); setUploadLinks([]); uploadForm.resetFields(); }}
        onOk={handleUpload}
        okText="开始上传"
        confirmLoading={uploading}
        width={700}
        destroyOnClose
      >
        <Form form={uploadForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="model_type" label="模型类型" initialValue="standard">
                <Select options={MODEL_TYPES} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="tags" label="标签（逗号分隔）">
                <Input placeholder="外壳,齿轮,v2..." />
              </Form.Item>
            </Col>
          </Row>

          {/* 产品/订单关联 */}
          <Form.Item label="关联产品/订单">
            <div style={{ background: '#fafafa', border: '1px solid #e8e8e8', borderRadius: 6, padding: 10 }}>
              {uploadLinks.map(link => (
                <Row key={link._id} gutter={8} style={{ marginBottom: 6 }} align="middle">
                  <Col span={9}>
                    <Select size="small" showSearch allowClear placeholder="标准产品（可选）"
                      style={{ width: '100%' }} value={link.product_id}
                      filterOption={(i, o) => (o?.label as string)?.toLowerCase().includes(i.toLowerCase())}
                      options={products.map(p => ({ value: p.id, label: p.name }))}
                      onChange={v => updateUploadLink(link._id, 'product_id', v)} />
                  </Col>
                  <Col span={7}>
                    <Input size="small" placeholder="自定义名称" value={link.product_name}
                      onChange={e => updateUploadLink(link._id, 'product_name', e.target.value)} />
                  </Col>
                  <Col span={6}>
                    <Select size="small" allowClear placeholder="关联订单" style={{ width: '100%' }}
                      value={link.order_id} showSearch
                      filterOption={(i, o) => (o?.label as string)?.includes(i)}
                      options={orders.map(o => ({ value: o.id, label: o.order_no }))}
                      onChange={v => updateUploadLink(link._id, 'order_id', v)} />
                  </Col>
                  <Col span={2}>
                    <Button size="small" danger type="text" onClick={() => removeUploadLink(link._id)}>✕</Button>
                  </Col>
                </Row>
              ))}
              <Button size="small" icon={<PlusOutlined />} type="dashed" onClick={addUploadLink}>
                添加关联
              </Button>
            </div>
          </Form.Item>

          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>

        <Dragger {...draggerProps} style={{ marginBottom: 8 }}>
          <p><UploadOutlined style={{ fontSize: 32, color: '#1890ff' }} /></p>
          <p style={{ fontWeight: 500 }}>点击或拖拽文件上传</p>
          <p style={{ color: '#999', fontSize: 12 }}>
            支持 3MF · STL · OBJ · STEP · IGES · DXF · DWG · PDF · PNG（最大 500MB）
          </p>
        </Dragger>

        {uploading && <Progress percent={uploadProgress} status="active" style={{ marginTop: 8 }} />}
      </Modal>

      {/* ── 云端文件浏览器 ─── */}
      <CloudFileBrowser
        open={cloudModal}
        onClose={() => setCloudModal(false)}
        onImport={handleCloudImport}
      />

      {/* ── 3D 预览弹窗 ─── */}
      <Modal
        title={<Space><EyeOutlined />{activeRecord?.original_name} — 3D 预览</Space>}
        open={viewerModal}
        onCancel={() => setViewerModal(false)}
        footer={[
          <Button key="dl" icon={<DownloadOutlined />}
            onClick={() => window.open(modelApi.downloadUrl(activeRecord?.id), '_blank')}>
            下载
          </Button>,
          <Button key="close" type="primary" onClick={() => setViewerModal(false)}>关闭</Button>,
        ]}
        width={920}
        destroyOnClose
      >
        {viewerUrl && (
          <ModelViewer3D
            url={viewerUrl}
            fileType={viewerType}
            fileName={activeRecord?.original_name}
            height={520}
          />
        )}
      </Modal>

      {/* ── 编辑弹窗 ─── */}
      <Modal title="编辑文件信息" open={editModal} onCancel={() => setEditModal(false)} onOk={handleEdit} destroyOnClose>
        <Form form={editForm} layout="vertical">
          <Form.Item name="name" label="文件名称"><Input /></Form.Item>
          <Row gutter={16}>
            <Col span={8}><Form.Item name="version" label="版本号"><Input placeholder="1.0" /></Form.Item></Col>
            <Col span={8}><Form.Item name="model_type" label="类型"><Select options={MODEL_TYPES} /></Form.Item></Col>
            <Col span={8}><Form.Item name="status" label="状态"><Select options={STATUS_OPTIONS} /></Form.Item></Col>
          </Row>
          <Form.Item name="tags" label="标签"><Input placeholder="多个标签用逗号分隔" /></Form.Item>
          <Form.Item name="notes" label="备注"><Input.TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>

      {/* ── 详情抽屉（含产品关联管理）─── */}
      <Drawer
        title={<Space><LinkOutlined />{activeRecord?.original_name} — 详情 & 关联</Space>}
        open={detailDrawer}
        onClose={() => setDetailDrawer(false)}
        width={640}
        extra={
          PREVIEWABLE.has(activeRecord?.file_type) && (
            <Button icon={<EyeOutlined />} onClick={() => { setDetailDrawer(false); open3DViewer(activeRecord); }}>
              3D 预览
            </Button>
          )
        }
      >
        {activeRecord && (
          <Tabs items={[
            {
              key: 'info',
              label: '基本信息',
              children: (
                <Descriptions bordered size="small" column={2}>
                  <Descriptions.Item label="文件名" span={2}>{activeRecord.original_name}</Descriptions.Item>
                  <Descriptions.Item label="格式">
                    <Tag color={FILE_TYPE_COLORS[activeRecord.file_type]}>{activeRecord.file_type?.toUpperCase()}</Tag>
                  </Descriptions.Item>
                  <Descriptions.Item label="大小">{fmtSize(activeRecord.file_size)}</Descriptions.Item>
                  <Descriptions.Item label="版本">{activeRecord.version}</Descriptions.Item>
                  <Descriptions.Item label="模型类型">
                    {(() => { const mt = MODEL_TYPES.find(t => t.value === activeRecord.model_type); return <Tag color={mt?.color}>{mt?.label}</Tag>; })()}
                  </Descriptions.Item>
                  <Descriptions.Item label="来源">
                    {activeRecord.source === 'cloud'
                      ? <Tag color="green"><CloudOutlined /> 私有云 {activeRecord.cloud_config_name}</Tag>
                      : <Tag>本地上传</Tag>}
                  </Descriptions.Item>
                  <Descriptions.Item label="状态">
                    {(() => { const s = STATUS_OPTIONS.find(o => o.value === activeRecord.status); return <Tag color={s?.color}>{s?.label}</Tag>; })()}
                  </Descriptions.Item>
                  {activeRecord.dimensions && (() => {
                    try {
                      const d = typeof activeRecord.dimensions === 'string' ? JSON.parse(activeRecord.dimensions) : activeRecord.dimensions;
                      return <Descriptions.Item label="尺寸" span={2}>{d.x} × {d.y} × {d.z} mm</Descriptions.Item>;
                    } catch { return null; }
                  })()}
                  <Descriptions.Item label="上传人">{activeRecord.uploader_name}</Descriptions.Item>
                  <Descriptions.Item label="上传时间">{dayjs(activeRecord.created_at).format('YYYY-MM-DD HH:mm')}</Descriptions.Item>
                  {activeRecord.tags && <Descriptions.Item label="标签" span={2}>{activeRecord.tags}</Descriptions.Item>}
                  {activeRecord.notes && <Descriptions.Item label="备注" span={2}>{activeRecord.notes}</Descriptions.Item>}
                </Descriptions>
              ),
            },
            {
              key: 'products',
              label: `产品/订单关联 (${activeRecord.products?.length || 0})`,
              children: (
                <div style={{ padding: '8px 0' }}>
                  <ProductLinker
                    modelId={activeRecord.id}
                    links={activeRecord.products || []}
                    products={products}
                    orders={orders}
                    onChange={refreshDetail}
                  />
                </div>
              ),
            },
            {
              key: 'versions',
              label: '版本历史',
              children: activeRecord.versions?.length ? (
                <Table
                  dataSource={activeRecord.versions}
                  rowKey="id"
                  size="small"
                  pagination={false}
                  columns={[
                    { title: '版本', dataIndex: 'version', width: 60 },
                    { title: '文件名', dataIndex: 'original_name', ellipsis: true },
                    { title: '大小', dataIndex: 'file_size', width: 80, render: (v: number) => fmtSize(v) },
                    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => { const s = STATUS_OPTIONS.find(o => o.value === v); return <Tag color={s?.color}>{s?.label}</Tag>; } },
                    { title: '时间', dataIndex: 'created_at', width: 110, render: (v: string) => dayjs(v).format('MM-DD HH:mm') },
                  ]}
                />
              ) : <Text type="secondary">暂无版本历史</Text>,
            },
          ]} />
        )}
      </Drawer>
    </div>
  );
}
