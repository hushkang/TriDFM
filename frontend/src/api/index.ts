import client from './client';

// Auth
export const authApi = {
  login: (data: { username: string; password: string }) => client.post('/auth/login', data),
  me: () => client.get('/auth/me'),
  changePassword: (data: { old_password: string; new_password: string }) => client.put('/auth/password', data),
};

// Dashboard
export const dashboardApi = {
  getSummary: () => client.get('/dashboard'),
};

// Customers
export const customerApi = {
  list: (params?: any) => client.get('/customers', { params }),
  get: (id: string) => client.get(`/customers/${id}`),
  create: (data: any) => client.post('/customers', data),
  update: (id: string, data: any) => client.put(`/customers/${id}`, data),
  delete: (id: string) => client.delete(`/customers/${id}`),
  stats: (id: string) => client.get(`/customers/${id}/stats`),
};

// Products
export const productApi = {
  categories: () => client.get('/products/categories'),
  createCategory: (data: any) => client.post('/products/categories', data),
  updateCategory: (id: string, data: any) => client.put(`/products/categories/${id}`, data),
  deleteCategory: (id: string) => client.delete(`/products/categories/${id}`),
  list: (params?: any) => client.get('/products', { params }),
  get: (id: string) => client.get(`/products/${id}`),
  create: (data: any) => client.post('/products', data),
  update: (id: string, data: any) => client.put(`/products/${id}`, data),
  delete: (id: string) => client.delete(`/products/${id}`),
};

// Model Files
export const modelApi = {
  list:    (params?: any) => client.get('/models', { params }),
  get:     (id: string) => client.get(`/models/${id}`),
  upload:  (formData: FormData, onProgress?: (pct: number) => void) =>
    client.post('/models/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: e => { if (onProgress && e.total) onProgress(Math.round((e.loaded * 100) / e.total)); },
    }),
  update:  (id: string, data: any) => client.put(`/models/${id}`, data),
  delete:  (id: string) => client.delete(`/models/${id}`),
  viewUrl: (id: string) => client.get(`/models/${id}/view-url`),
  downloadUrl: (id: string) => `${import.meta.env.VITE_API_URL || '/api'}/models/${id}/download`,
  // 产品关联
  getProducts:    (id: string) => client.get(`/models/${id}/products`),
  addProduct:     (id: string, data: any) => client.post(`/models/${id}/products`, data),
  removeProduct:  (id: string, linkId: string) => client.delete(`/models/${id}/products/${linkId}`),
};

// Cloud
export const cloudApi = {
  configs:      () => client.get('/cloud/configs'),
  createConfig: (data: any) => client.post('/cloud/configs', data),
  updateConfig: (id: string, data: any) => client.put(`/cloud/configs/${id}`, data),
  deleteConfig: (id: string) => client.delete(`/cloud/configs/${id}`),
  testConfig:   (id: string) => client.post(`/cloud/configs/${id}/test`),
  browse:       (configId: string, dirPath?: string) => client.get(`/cloud/browse/${configId}`, { params: { path: dirPath } }),
  importFile:   (data: any) => client.post('/cloud/import', data),
  proxyUrl:     (configId: string, filePath: string) =>
    `${import.meta.env.VITE_API_URL || '/api'}/cloud/proxy/${configId}?path=${encodeURIComponent(filePath)}`,
};

// Orders
export const orderApi = {
  list: (params?: any) => client.get('/orders', { params }),
  get: (id: string) => client.get(`/orders/${id}`),
  create: (data: any) => client.post('/orders', data),
  update: (id: string, data: any) => client.put(`/orders/${id}`, data),
  delete: (id: string) => client.delete(`/orders/${id}`),
  stats: (params?: any) => client.get('/orders/stats/summary', { params }),
};

// Production
export const productionApi = {
  plans: (params?: any) => client.get('/production/plans', { params }),
  createPlan: (data: any) => client.post('/production/plans', data),
  updatePlan: (id: string, data: any) => client.put(`/production/plans/${id}`, data),
  deletePlan: (id: string) => client.delete(`/production/plans/${id}`),
  machines: (params?: any) => client.get('/production/machines', { params }),
  createMachine: (data: any) => client.post('/production/machines', data),
  updateMachine: (id: string, data: any) => client.put(`/production/machines/${id}`, data),
  deleteMachine: (id: string) => client.delete(`/production/machines/${id}`),
  gantt: (params?: any) => client.get('/production/gantt', { params }),
  stats: () => client.get('/production/stats'),
};

// Inventory
export const inventoryApi = {
  // 物品
  items:      (params?: any)               => client.get('/inventory/items', { params }),
  getItem:    (id: string)                 => client.get(`/inventory/items/${id}`),
  createItem: (data: any)                  => client.post('/inventory/items', data),
  updateItem: (id: string, data: any)      => client.put(`/inventory/items/${id}`, data),
  deleteItem: (id: string)                 => client.delete(`/inventory/items/${id}`),
  // 出入库
  stock:      (id: string, data: any)      => client.post(`/inventory/items/${id}/stock`, data),
  // 流水
  transactions: (params?: any)             => client.get('/inventory/transactions', { params }),
  // BOM
  getBom:     (productId: string)          => client.get(`/inventory/bom/${productId}`),
  addBom:     (data: any)                  => client.post('/inventory/bom', data),
  updateBom:  (id: string, data: any)      => client.put(`/inventory/bom/${id}`, data),
  deleteBom:  (id: string)                 => client.delete(`/inventory/bom/${id}`),
  // 采购单
  purchases:         (params?: any)        => client.get('/inventory/purchases', { params }),
  getPurchase:       (id: string)          => client.get(`/inventory/purchases/${id}`),
  createPurchase:    (data: any)           => client.post('/inventory/purchases', data),
  updatePurchase:    (id: string, data: any) => client.put(`/inventory/purchases/${id}`, data),
  receivePurchase:   (id: string, data: any) => client.post(`/inventory/purchases/${id}/receive`, data),
  // 统计
  stats:      ()                           => client.get('/inventory/stats'),
  categories: (type?: string)              => client.get('/inventory/categories', { params: type ? { type } : {} }),
};

// Users
export const userApi = {
  list: (params?: any) => client.get('/users', { params }),
  create: (data: any) => client.post('/users', data),
  update: (id: string, data: any) => client.put(`/users/${id}`, data),
  delete: (id: string) => client.delete(`/users/${id}`),
};

// Devices
export const devicesApi = {
  list:    (params?: any)          => client.get('/devices', { params }),
  monitorBoard: (params?: any)     => client.get('/devices/monitor/board', { params }),
  detail:  (id: string)            => client.get(`/devices/${id}/detail`),
  telemetry: (id: string, params?: any) => client.get(`/devices/${id}/telemetry`, { params }),
  analytics: (params?: any)        => client.get('/devices/analytics', { params }),
  create:  (data: any)             => client.post('/devices', data),
  update:  (id: string, data: any) => client.put(`/devices/${id}`, data),
  delete:  (id: string)            => client.delete(`/devices/${id}`),
  control: (id: string, data: any) => client.post(`/devices/${id}/control`, data),
  // 拓竹云账号
  getBambuAccount:  ()          => client.get('/devices/bambu/account'),
  sendCode:         (data: any) => client.post('/devices/bambu/send-code', data),
  verifyCode:       (data: any) => client.post('/devices/bambu/verify-code', data),
  connectBambu:     (data: any) => client.post('/devices/bambu/connect', data),
  syncBambu:        ()          => client.post('/devices/bambu/sync'),
  disconnectBambu:  ()          => client.delete('/devices/bambu/account'),
};

// 1688 Import
export const import1688Api = {
  execute: (data: { rows: any[]; skip_existing?: boolean }) =>
    client.post('/import/1688/execute', data),
  getConfig: () => client.get('/import/1688/config'),
  saveConfig: (data: { app_key: string; app_secret: string; access_token?: string }) =>
    client.post('/import/1688/config', data),
  // 拉取订单并返回已映射的可导入行
  sync: (data?: { page?: number; page_size?: number; status?: string }) =>
    client.post('/import/1688/api-sync', data || {}),
};

// Tasks
export const taskApi = {
  list: (params?: any) => client.get('/tasks', { params }),
  create: (data: any) => client.post('/tasks', data),
  update: (id: string, data: any) => client.put(`/tasks/${id}`, data),
  delete: (id: string) => client.delete(`/tasks/${id}`),
  batchCreateFromOrder: (orderId: string) => client.post(`/tasks/batch-create-from-order/${orderId}`),
  suggest: () => client.get('/tasks/suggest'),
  applySuggestions: (data: any) => client.post('/tasks/apply-suggestions', data),
  stats: () => client.get('/tasks/stats'),
};
