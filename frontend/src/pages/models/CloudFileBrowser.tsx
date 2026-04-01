/**
 * 私有云文件浏览器（WebDAV）
 * 支持极空间 / Synology / 其他 WebDAV 服务
 */
import React, { useState, useEffect } from 'react';
import {
  Modal, Table, Button, Tag, Space, Typography, Breadcrumb,
  Select, Tooltip, message, Spin, Form, Input, Alert, Divider,
} from 'antd';
import {
  FolderOutlined, FileOutlined, CloudServerOutlined,
  SettingOutlined, PlusOutlined, DeleteOutlined, CheckCircleOutlined,
  ImportOutlined,
} from '@ant-design/icons';
import { cloudApi } from '../../api';

const { Text } = Typography;

const FILE_ICONS: Record<string, string> = {
  '3mf': '🧊', stl: '🔷', obj: '📐', step: '⚙️', stp: '⚙️',
  pdf: '📄', dxf: '📏', dwg: '📏', png: '🖼️', jpg: '🖼️',
};

const SUPPORTED_EXTS = new Set(['3mf','stl','obj','step','stp','iges','igs','dxf','dwg','pdf','png','jpg','jpeg']);

interface Props {
  open: boolean;
  onClose: () => void;
  onImport: (files: any[]) => void;  // 回调：用户选中文件后导入
}

export default function CloudFileBrowser({ open, onClose, onImport }: Props) {
  const [configs, setConfigs]         = useState<any[]>([]);
  const [activeConfig, setActiveConfig] = useState<string | null>(null);
  const [currentPath, setCurrentPath] = useState('/');
  const [pathStack, setPathStack]     = useState<string[]>(['/']);
  const [items, setItems]             = useState<any[]>([]);
  const [loading, setLoading]         = useState(false);
  const [selected, setSelected]       = useState<any[]>([]);
  const [configModal, setConfigModal] = useState(false);
  const [testing, setTesting]         = useState(false);
  const [configForm] = Form.useForm();

  useEffect(() => {
    if (open) loadConfigs();
  }, [open]);

  const loadConfigs = async () => {
    const res: any = await cloudApi.configs();
    setConfigs(res.data);
    if (res.data.length && !activeConfig) setActiveConfig(res.data[0].id);
  };

  const browse = async (configId: string, dirPath: string) => {
    setLoading(true);
    setSelected([]);
    try {
      const res: any = await cloudApi.browse(configId, dirPath);
      setItems(res.data.items);
      setCurrentPath(dirPath);
    } catch (err: any) {
      message.error(err.response?.data?.message || '浏览失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (activeConfig) {
      const cfg = configs.find(c => c.id === activeConfig);
      const basePath = cfg?.base_path || '/';
      setPathStack([basePath]);
      setCurrentPath(basePath);
      browse(activeConfig, basePath);
    }
  }, [activeConfig]);

  const enterDir = (item: any) => {
    if (!activeConfig) return;
    const newPath = item.path;
    setPathStack(prev => [...prev, newPath]);
    browse(activeConfig, newPath);
  };

  const goUp = () => {
    if (pathStack.length <= 1 || !activeConfig) return;
    const newStack = pathStack.slice(0, -1);
    setPathStack(newStack);
    browse(activeConfig, newStack[newStack.length - 1]);
  };

  const goTo = (idx: number) => {
    if (!activeConfig) return;
    const newStack = pathStack.slice(0, idx + 1);
    setPathStack(newStack);
    browse(activeConfig, newStack[newStack.length - 1]);
  };

  const handleImport = () => {
    if (!selected.length) return message.warning('请先选择文件');
    const files = selected.map(item => ({
      config_id: activeConfig,
      cloud_path: item.path,
      name: item.name,
      file_type: item.ext,
      file_size: item.size,
    }));
    onImport(files);
    setSelected([]);
  };

  const handleSaveConfig = async () => {
    const values = await configForm.validateFields();
    await cloudApi.createConfig(values);
    message.success('云配置已保存');
    configForm.resetFields();
    setConfigModal(false);
    loadConfigs();
  };

  const handleTestConfig = async (id: string) => {
    setTesting(true);
    try {
      const res: any = await cloudApi.testConfig(id);
      message.success(res.message);
    } catch (err: any) {
      message.error(err.response?.data?.message || '连接失败');
    } finally {
      setTesting(false);
    }
  };

  const handleDeleteConfig = async (id: string) => {
    await cloudApi.deleteConfig(id);
    message.success('已删除');
    loadConfigs();
    if (activeConfig === id) setActiveConfig(null);
  };

  const breadcrumbItems = pathStack.map((p, i) => ({
    title: <a onClick={() => goTo(i)}>{i === 0 ? '根目录' : decodeURIComponent(p.split('/').filter(Boolean).pop() || p)}</a>,
  }));

  const columns = [
    {
      title: '名称',
      dataIndex: 'name',
      render: (name: string, r: any) => (
        <Space>
          <span>{r.is_dir ? '📁' : (FILE_ICONS[r.ext] || '📄')}</span>
          {r.is_dir ? (
            <Button type="link" style={{ padding: 0 }} onClick={() => enterDir(r)}>{name}</Button>
          ) : (
            <Text>{name}</Text>
          )}
          {!r.is_dir && !SUPPORTED_EXTS.has(r.ext) && (
            <Tag color="default" style={{ fontSize: 10 }}>不支持</Tag>
          )}
        </Space>
      ),
    },
    {
      title: '类型', dataIndex: 'ext', width: 70,
      render: (v: string, r: any) => r.is_dir ? <Tag>目录</Tag> : (v ? <Tag color="blue">{v.toUpperCase()}</Tag> : '-'),
    },
    {
      title: '大小', dataIndex: 'size', width: 90,
      render: (v: number, r: any) => {
        if (r.is_dir) return '-';
        if (v > 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB';
        if (v > 1024) return (v / 1024).toFixed(0) + ' KB';
        return v + ' B';
      },
    },
    {
      title: '修改时间', dataIndex: 'modified', width: 160,
      render: (v: string) => v ? new Date(v).toLocaleString('zh-CN') : '-',
    },
  ];

  return (
    <>
      <Modal
        title={<Space><CloudServerOutlined />从 NAS 选取图纸</Space>}
        open={open}
        onCancel={onClose}
        width={900}
        footer={[
          <Button key="cancel" onClick={onClose}>取消</Button>,
          <Button
            key="import" type="primary" icon={<ImportOutlined />}
            disabled={selected.length === 0}
            onClick={handleImport}
          >
            添加到图纸库 ({selected.length})
          </Button>,
        ]}
        styles={{ body: { padding: '12px 24px' } }}
      >
        {/* 云配置选择 */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center' }}>
          <Text type="secondary" style={{ whiteSpace: 'nowrap' }}>云存储：</Text>
          {configs.length === 0 ? (
            <Alert message="暂无云配置，请先添加" type="warning" showIcon style={{ flex: 1 }} />
          ) : (
            <Select
              value={activeConfig}
              onChange={setActiveConfig}
              style={{ flex: 1 }}
              options={configs.map(c => ({ value: c.id, label: `${c.name} (${c.type})` }))}
            />
          )}
          <Button icon={<SettingOutlined />} onClick={() => setConfigModal(true)}>管理云配置</Button>
          {activeConfig && (
            <Tooltip title="测试连接">
              <Button icon={<CheckCircleOutlined />} loading={testing}
                onClick={() => handleTestConfig(activeConfig!)} />
            </Tooltip>
          )}
        </div>

        {/* 路径面包屑 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <Button size="small" disabled={pathStack.length <= 1} onClick={goUp}>↑ 上级</Button>
          <Breadcrumb items={breadcrumbItems} />
        </div>

        {/* 文件列表 */}
        <Table
          dataSource={items}
          columns={columns}
          rowKey="path"
          size="small"
          loading={loading}
          scroll={{ y: 360 }}
          pagination={false}
          rowSelection={{
            selectedRowKeys: selected.map(s => s.path),
            onChange: (_, rows) => setSelected(rows),
            getCheckboxProps: r => ({ disabled: r.is_dir || !SUPPORTED_EXTS.has(r.ext) }),
          }}
        />
      </Modal>

      {/* 云配置管理弹窗 */}
      <Modal
        title="管理云存储配置"
        open={configModal}
        onCancel={() => setConfigModal(false)}
        footer={null}
        width={640}
      >
        <Alert
          type="info"
          showIcon
          message="极空间 WebDAV 配置说明"
          description={
            <div style={{ fontSize: 12 }}>
              <p>启用 WebDAV：设置 → 套件中心 → 安装「WebDAV Server」→ 启用（默认端口 5005）</p>
              <p><b>内网地址</b>（必填）：<code>http://192.168.x.x:5005</code>，同局域网时使用</p>
              <p><b>外网地址</b>（选填）：极空间 App → 远程访问 → 获取云中转域名（如 <code>https://xxxxxx.fn.znpc.net</code>）。填写后，外网用户和部署到公网的服务器将通过此地址访问 NAS，内外网均可使用。</p>
            </div>
          }
          style={{ marginBottom: 16 }}
        />

        <Form form={configForm} layout="vertical" onFinish={handleSaveConfig}>
          <Form.Item name="name" label="配置名称" rules={[{ required: true }]}>
            <Input placeholder="如：极空间 NAS" />
          </Form.Item>
          <Form.Item name="type" label="类型" initialValue="webdav">
            <Select options={[
              { value: 'webdav', label: 'WebDAV（推荐，极空间/群晖/ownCloud）' },
            ]} />
          </Form.Item>
          <Form.Item name="url" label="内网地址" rules={[{ required: true }]}>
            <Input placeholder="http://192.168.1.100:5005" />
          </Form.Item>
          <Form.Item
            name="external_url"
            label="外网地址（选填）"
            extra="填写后，外网用户及部署到公网的服务器将优先使用此地址访问 NAS"
          >
            <Input placeholder="https://xxxxxx.fn.znpc.net" />
          </Form.Item>
          <Form.Item name="base_path" label="基础路径" initialValue="/">
            <Input placeholder="/ 或 /files/models" />
          </Form.Item>
          <Form.Item name="username" label="用户名">
            <Input />
          </Form.Item>
          <Form.Item name="password" label="密码">
            <Input.Password />
          </Form.Item>
          <Form.Item name="notes" label="备注">
            <Input />
          </Form.Item>
          <Button type="primary" htmlType="submit" icon={<PlusOutlined />}>保存配置</Button>
        </Form>

        {configs.length > 0 && (
          <>
            <Divider>已有配置</Divider>
            <Table
              dataSource={configs}
              rowKey="id"
              size="small"
              pagination={false}
              columns={[
                { title: '名称', dataIndex: 'name' },
                { title: '地址', dataIndex: 'url', ellipsis: true },
                { title: '类型', dataIndex: 'type', width: 80 },
                {
                  title: '操作', width: 120,
                  render: (_: any, r: any) => (
                    <Space size={4}>
                      <Button size="small" loading={testing} onClick={() => handleTestConfig(r.id)}>测试</Button>
                      <Button size="small" danger icon={<DeleteOutlined />} onClick={() => handleDeleteConfig(r.id)} />
                    </Space>
                  ),
                },
              ]}
            />
          </>
        )}
      </Modal>
    </>
  );
}
