import React from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import MainLayout from '../layouts/MainLayout';
import Login from '../pages/Login';
import Dashboard from '../pages/dashboard/Dashboard';
import Orders from '../pages/orders/Orders';
import Production from '../pages/production/Production';
import Models from '../pages/models/Models';
import Products from '../pages/products/Products';
import Customers from '../pages/customers/Customers';
import Users from '../pages/users/Users';
import Inventory from '../pages/inventory/Inventory';
import TaskCenter from '../pages/tasks/TaskCenter';
import Devices from '../pages/devices/Devices';
import DevicesMonitor from '../pages/devices/DevicesMonitor';
import GlobalDeviceAlerts from '../components/GlobalDeviceAlerts';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const token = localStorage.getItem('token');
  if (!token) return <Navigate to="/login" replace />;
  return (
    <>
      <GlobalDeviceAlerts />
      {children}
    </>
  );
}

const router = createBrowserRouter([
  {
    path: '/login',
    element: <Login />,
  },
  {
    path: '/devices/monitor',
    element: <RequireAuth><DevicesMonitor /></RequireAuth>,
  },
  {
    path: '/',
    element: <RequireAuth><MainLayout /></RequireAuth>,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'orders', element: <Orders /> },
      { path: 'tasks', element: <TaskCenter /> },
      { path: 'production', element: <Production /> },
      { path: 'models', element: <Models /> },
      { path: 'products', element: <Products /> },
      { path: 'customers', element: <Customers /> },
      { path: 'inventory', element: <Inventory /> },
      { path: 'users', element: <Users /> },
      { path: 'devices', element: <Devices /> },
    ],
  },
]);

export default router;
