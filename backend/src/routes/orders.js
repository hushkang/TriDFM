const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../db/database');
const { authMiddleware } = require('../middleware/auth');

router.use(authMiddleware);

// 订单列表
router.get('/', (req, res) => {
  const { page = 1, pageSize = 20, keyword, status, type, customer_id, priority, payment_status, date_from, date_to } = req.query;
  const offset = (page - 1) * pageSize;
  let where = ['1=1'];
  const params = [];

  if (keyword) { where.push("(o.order_no LIKE ? OR c.name LIKE ? OR c.company LIKE ?)"); const k = `%${keyword}%`; params.push(k, k, k); }
  if (status) { where.push('o.status = ?'); params.push(status); }
  if (type) { where.push('o.type = ?'); params.push(type); }
  if (customer_id) { where.push('o.customer_id = ?'); params.push(customer_id); }
  if (priority) { where.push('o.priority = ?'); params.push(priority); }
  if (payment_status) { where.push('o.payment_status = ?'); params.push(payment_status); }
  if (date_from) { where.push('DATE(o.created_at) >= ?'); params.push(date_from); }
  if (date_to) { where.push('DATE(o.created_at) <= ?'); params.push(date_to); }

  const whereStr = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) as cnt FROM orders o LEFT JOIN customers c ON o.customer_id = c.id WHERE ${whereStr}`).get(...params).cnt;
  const list = db.prepare(`
    SELECT o.*, c.name as customer_name, c.company as customer_company, c.type as customer_type,
           u.name as salesperson_name
    FROM orders o
    LEFT JOIN customers c ON o.customer_id = c.id
    LEFT JOIN users u ON o.salesperson_id = u.id
    WHERE ${whereStr} ORDER BY o.created_at DESC LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), Number(offset));

  res.json({ code: 200, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// 订单详情
router.get('/:id', (req, res) => {
  const order = db.prepare(`
    SELECT o.*, c.name as customer_name, c.company as customer_company, c.email as customer_email,
           c.phone as customer_phone, u.name as salesperson_name
    FROM orders o
    LEFT JOIN customers c ON o.customer_id = c.id
    LEFT JOIN users u ON o.salesperson_id = u.id
    WHERE o.id = ?
  `).get(req.params.id);
  if (!order) return res.status(404).json({ code: 404, message: '订单不存在' });

  const items = db.prepare(`
    SELECT oi.*, mf.original_name as model_file_name, mf.file_path as model_file_path
    FROM order_items oi
    LEFT JOIN model_files mf ON oi.model_file_id = mf.id
    WHERE oi.order_id = ?
  `).all(req.params.id);

  const plans = db.prepare(`
    SELECT pp.*, m.name as machine_name, m.code as machine_code, u.name as operator_name
    FROM production_plans pp
    LEFT JOIN machines m ON pp.machine_id = m.id
    LEFT JOIN users u ON pp.operator_id = u.id
    WHERE pp.order_id = ?
  `).all(req.params.id);

  res.json({ code: 200, data: { ...order, items, plans } });
});

// 创建订单
router.post('/', (req, res) => {
  const { customer_id, type = 'online', priority = 'normal', source, salesperson_id, currency = 'CNY', exchange_rate = 1,
          discount = 0, shipping_fee = 0, payment_method, shipping_method, shipping_address, delivery_date, notes, items = [] } = req.body;

  if (!customer_id) return res.status(400).json({ code: 400, message: '请选择客户' });
  if (items.length === 0) return res.status(400).json({ code: 400, message: '请添加订单明细' });

  const orderId = uuidv4();
  const orderNo = 'ORD' + Date.now().toString().slice(-10);
  const subtotal = items.reduce((sum, item) => sum + (item.quantity * item.unit_price), 0);
  const total = subtotal - discount + shipping_fee;

  const insertOrder = db.transaction(() => {
    db.prepare(`INSERT INTO orders (id, order_no, type, customer_id, status, priority, source, salesperson_id, currency, exchange_rate, subtotal, discount, shipping_fee, total, payment_method, shipping_method, shipping_address, delivery_date, notes)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(orderId, orderNo, type, customer_id, priority, source || null, salesperson_id || req.user.id, currency, exchange_rate, subtotal, discount, shipping_fee, total, payment_method || null, shipping_method || null, shipping_address || null, delivery_date || null, notes || null);

    for (const item of items) {
      const itemId = uuidv4();
      const totalPrice = item.quantity * item.unit_price;
      db.prepare(`INSERT INTO order_items (id, order_id, product_id, product_name, material, color, surface, quantity, unit_price, total_price, model_file_id, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(itemId, orderId, item.product_id || null, item.product_name, item.material || null, item.color || null, item.surface || null, item.quantity, item.unit_price, totalPrice, item.model_file_id || null, item.notes || null);
    }
  });

  insertOrder();
  res.json({ code: 200, message: '订单创建成功', data: { id: orderId, order_no: orderNo } });
});

// 更新订单
router.put('/:id', (req, res) => {
  const allowed = ['status', 'priority', 'salesperson_id', 'currency', 'exchange_rate', 'discount', 'shipping_fee', 'payment_method', 'payment_status', 'paid_amount', 'shipping_method', 'shipping_address', 'tracking_no', 'delivery_date', 'actual_delivery_date', 'notes'];
  const updates = allowed.filter(k => req.body[k] !== undefined).map(k => `${k} = ?`).join(', ');
  const values = allowed.filter(k => req.body[k] !== undefined).map(k => req.body[k]);
  if (!updates) return res.status(400).json({ code: 400, message: '无有效更新字段' });
  db.prepare(`UPDATE orders SET ${updates}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...values, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

// 删除订单
router.delete('/:id', (req, res) => {
  const order = db.prepare('SELECT status FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ code: 404, message: '订单不存在' });
  if (!['pending', 'cancelled'].includes(order.status)) {
    return res.status(400).json({ code: 400, message: '只能删除待确认或已取消的订单' });
  }
  db.prepare('DELETE FROM orders WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

// 订单统计
router.get('/stats/summary', (req, res) => {
  const { date_from, date_to } = req.query;
  let dateWhere = '';
  const params = [];
  if (date_from) { dateWhere += ' AND DATE(created_at) >= ?'; params.push(date_from); }
  if (date_to) { dateWhere += ' AND DATE(created_at) <= ?'; params.push(date_to); }

  const byStatus = db.prepare(`SELECT status, COUNT(*) as cnt, SUM(total) as amount FROM orders WHERE 1=1 ${dateWhere} GROUP BY status`).all(...params);
  const byType = db.prepare(`SELECT type, COUNT(*) as cnt FROM orders WHERE 1=1 ${dateWhere} GROUP BY type`).all(...params);
  const todayOrders = db.prepare(`SELECT COUNT(*) as cnt FROM orders WHERE DATE(created_at) = DATE('now')`).get().cnt;
  const monthRevenue = db.prepare(`SELECT COALESCE(SUM(total), 0) as amt FROM orders WHERE strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now') AND status != 'cancelled'`).get().amt;

  res.json({ code: 200, data: { byStatus, byType, todayOrders, monthRevenue } });
});

module.exports = router;
