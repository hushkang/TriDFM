export interface User {
  id: string;
  username: string;
  name: string;
  role: 'admin' | 'manager' | 'salesperson' | 'operator';
  email?: string;
  phone?: string;
  status: string;
}

export interface Customer {
  id: string;
  code: string;
  name: string;
  type: 'individual' | 'company';
  company?: string;
  email?: string;
  phone?: string;
  country?: string;
  level: 'normal' | 'vip' | 'key';
  status: string;
  created_at: string;
}

export interface Product {
  id: string;
  code: string;
  name: string;
  category_id?: string;
  category_name?: string;
  material?: string;
  color?: string;
  unit_price: number;
  status: string;
}

export interface ModelFile {
  id: string;
  name: string;
  original_name: string;
  file_path: string;
  file_type: string;
  file_size: number;
  product_id?: string;
  product_name?: string;
  status: string;
  version: string;
  uploader_name?: string;
  created_at: string;
}

export interface Order {
  id: string;
  order_no: string;
  type: 'online' | 'offline' | 'ecommerce' | 'overseas';
  customer_id: string;
  customer_name?: string;
  customer_company?: string;
  status: 'pending' | 'confirmed' | 'processing' | 'shipped' | 'completed' | 'cancelled';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  total: number;
  payment_status: 'unpaid' | 'partial' | 'paid';
  delivery_date?: string;
  created_at: string;
}

export interface OrderItem {
  id: string;
  order_id: string;
  product_id?: string;
  product_name: string;
  material?: string;
  color?: string;
  quantity: number;
  unit_price: number;
  total_price: number;
}

export interface ProductionPlan {
  id: string;
  plan_no: string;
  order_id: string;
  order_no?: string;
  machine_id?: string;
  machine_name?: string;
  operator_id?: string;
  operator_name?: string;
  material?: string;
  quantity: number;
  planned_start?: string;
  planned_end?: string;
  actual_start?: string;
  actual_end?: string;
  status: 'pending' | 'preparing' | 'printing' | 'post_process' | 'completed' | 'paused' | 'failed';
  priority: number;
}

export interface Machine {
  id: string;
  code: string;
  name: string;
  type?: string;
  brand?: string;
  model?: string;
  build_volume?: string;
  status: 'idle' | 'printing' | 'maintenance' | 'offline';
  current_plan?: ProductionPlan | null;
}

export interface PageResult<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiResponse<T = any> {
  code: number;
  message?: string;
  data: T;
}
