const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../db/database');
const { authMiddleware } = require('../middleware/auth');

router.use(authMiddleware);

// 获取客户列表
router.get('/', (req, res) => {
  const { page = 1, pageSize = 20, keyword, type, level, status } = req.query;
  const offset = (page - 1) * pageSize;
  let where = ['1=1'];
  const params = [];

  if (keyword) { where.push("(name LIKE ? OR code LIKE ? OR phone LIKE ? OR email LIKE ? OR company LIKE ?)"); const k = `%${keyword}%`; params.push(k, k, k, k, k); }
  if (type) { where.push('type = ?'); params.push(type); }
  if (level) { where.push('level = ?'); params.push(level); }
  if (status) { where.push('status = ?'); params.push(status); }

  const whereStr = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) as cnt FROM customers WHERE ${whereStr}`).get(...params).cnt;
  const list = db.prepare(`SELECT * FROM customers WHERE ${whereStr} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...params, Number(pageSize), Number(offset));

  res.json({ code: 200, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// 获取单个客户
router.get('/:id', (req, res) => {
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
  if (!customer) return res.status(404).json({ code: 404, message: '客户不存在' });

  const orders = db.prepare('SELECT id, order_no, status, total, created_at FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 10').all(req.params.id);
  res.json({ code: 200, data: { ...customer, recentOrders: orders } });
});

// 创建客户
router.post('/', (req, res) => {
  const id = uuidv4();
  const code = 'C' + Date.now().toString().slice(-8);
  const fields = ['id', 'code', 'name', 'type', 'company', 'email', 'phone', 'country', 'province', 'city', 'address', 'wechat', 'whatsapp', 'source', 'level', 'credit_limit', 'notes'];
  const data = { id, code, ...req.body };

  const cols = fields.filter(f => data[f] !== undefined);
  const placeholders = cols.map(() => '?').join(',');
  const values = cols.map(c => data[c]);

  db.prepare(`INSERT INTO customers (${cols.join(',')}) VALUES (${placeholders})`).run(...values);
  res.json({ code: 200, message: '创建成功', data: { id, code } });
});

// 更新客户
router.put('/:id', (req, res) => {
  const allowed = ['name', 'type', 'company', 'email', 'phone', 'country', 'province', 'city', 'address', 'wechat', 'whatsapp', 'source', 'level', 'credit_limit', 'notes', 'status'];
  const updates = allowed.filter(k => req.body[k] !== undefined).map(k => `${k} = ?`).join(', ');
  const values = allowed.filter(k => req.body[k] !== undefined).map(k => req.body[k]);
  if (!updates) return res.status(400).json({ code: 400, message: '无有效更新字段' });
  db.prepare(`UPDATE customers SET ${updates}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...values, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

// 删除客户
router.delete('/:id', (req, res) => {
  const orders = db.prepare('SELECT COUNT(*) as cnt FROM orders WHERE customer_id = ?').get(req.params.id);
  if (orders.cnt > 0) return res.status(400).json({ code: 400, message: '该客户有关联订单，无法删除' });
  db.prepare('DELETE FROM customers WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

// 客户统计
router.get('/:id/stats', (req, res) => {
  const totalOrders = db.prepare('SELECT COUNT(*) as cnt FROM orders WHERE customer_id = ?').get(req.params.id).cnt;
  const totalAmount = db.prepare('SELECT COALESCE(SUM(total), 0) as amt FROM orders WHERE customer_id = ?').get(req.params.id).amt;
  const unpaidAmount = db.prepare('SELECT COALESCE(SUM(total - paid_amount), 0) as amt FROM orders WHERE customer_id = ? AND payment_status != ?').get(req.params.id, 'paid').amt;
  res.json({ code: 200, data: { totalOrders, totalAmount, unpaidAmount } });
});

module.exports = router;
