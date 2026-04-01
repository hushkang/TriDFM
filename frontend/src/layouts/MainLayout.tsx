import React, { useState } from 'react';
import { Layout, Menu, Avatar, Dropdown, Typography, Badge, theme } from 'antd';
import { useNavigate, useLocation, Outlet } from 'react-router-dom';
import {
  DashboardOutlined, ShoppingOutlined, FundProjectionScreenOutlined,
  FileOutlined, TeamOutlined, AppstoreOutlined, UserOutlined,
  LogoutOutlined, SettingOutlined, MenuFoldOutlined, MenuUnfoldOutlined,
  PrinterOutlined, DatabaseOutlined, CheckSquareOutlined,
} from '@ant-design/icons';

const { Header, Sider, Content } = Layout;
const { Text } = Typography;

const menuItems = [
  { key: '/', icon: <DashboardOutlined />, label: '工作台' },
  { key: '/orders', icon: <ShoppingOutlined />, label: '订单管理' },
  { key: '/tasks', icon: <CheckSquareOutlined />, label: '任务中心' },
  { key: '/production', icon: <FundProjectionScreenOutlined />, label: '排产管理' },
  { key: '/devices', icon: <PrinterOutlined />, label: '设备管理' },
  { key: '/models', icon: <FileOutlined />, label: '模型图纸' },
  { key: '/products', icon: <AppstoreOutlined />, label: '产品管理' },
  { key: '/customers', icon: <TeamOutlined />, label: '客户管理' },
  { key: '/inventory', icon: <DatabaseOutlined />, label: '库存管理' },
  { key: '/users', icon: <UserOutlined />, label: '用户管理' },
];

export default function MainLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = theme.useToken();

  const userStr = localStorage.getItem('user');
  const user = userStr ? JSON.parse(userStr) : {};

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    navigate('/login');
  };

  const userMenu = {
    items: [
      { key: 'profile', icon: <SettingOutlined />, label: '个人设置', onClick: () => navigate('/profile') },
      { type: 'divider' as const },
      { key: 'logout', icon: <LogoutOutlined />, label: '退出登录', onClick: handleLogout, danger: true },
    ]
  };

  const selectedKey = '/' + location.pathname.split('/')[1];

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider
        trigger={null}
        collapsible
        collapsed={collapsed}
        width={220}
        style={{ background: '#001529', boxShadow: '2px 0 8px rgba(0,0,0,0.15)' }}
      >
        <div style={{ height: 64, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 16px', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
          <PrinterOutlined style={{ fontSize: 24, color: '#1890ff', marginRight: collapsed ? 0 : 10 }} />
          {!collapsed && <Text strong style={{ color: '#fff', fontSize: 16, whiteSpace: 'nowrap' }}>TriDFM</Text>}
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[selectedKey]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
          style={{ borderRight: 0 }}
        />
      </Sider>

      <Layout>
        <Header style={{
          background: token.colorBgContainer,
          padding: '0 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          boxShadow: '0 1px 4px rgba(0,0,0,0.08)',
          height: 64,
          position: 'sticky',
          top: 0,
          zIndex: 100,
        }}>
          <div
            onClick={() => setCollapsed(!collapsed)}
            style={{ cursor: 'pointer', fontSize: 18, color: token.colorTextSecondary, padding: '0 8px' }}
          >
            {collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Dropdown menu={userMenu} placement="bottomRight">
              <div style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Avatar style={{ background: '#1890ff' }} size="small">
                  {user.name?.[0] || 'U'}
                </Avatar>
                <Text style={{ fontSize: 14 }}>{user.name || '用户'}</Text>
              </div>
            </Dropdown>
          </div>
        </Header>

        <Content style={{ margin: '16px', minHeight: 280 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
