const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');
const db = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');

router.use(authMiddleware);

router.get('/', (req, res) => {
  const { keyword, role, status } = req.query;
  let where = ['1=1'];
  const params = [];
  if (keyword) { where.push("(name LIKE ? OR username LIKE ? OR email LIKE ?)"); const k = `%${keyword}%`; params.push(k, k, k); }
  if (role) { where.push('role = ?'); params.push(role); }
  if (status) { where.push('status = ?'); params.push(status); }
  const list = db.prepare(`SELECT id, username, name, role, email, phone, status, created_at FROM users WHERE ${where.join(' AND ')} ORDER BY created_at DESC`).all(...params);
  res.json({ code: 200, data: list });
});

router.post('/', requireRole('admin'), (req, res) => {
  const { username, password, name, role = 'operator', email, phone } = req.body;
  if (!username || !password || !name) return res.status(400).json({ code: 400, message: '用户名、密码、姓名必填' });
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) return res.status(400).json({ code: 400, message: '用户名已存在' });
  const id = uuidv4();
  const hash = bcrypt.hashSync(password, 10);
  db.prepare('INSERT INTO users (id, username, password, name, role, email, phone) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, username, hash, name, role, email || null, phone || null);
  res.json({ code: 200, message: '创建成功', data: { id } });
});

router.put('/:id', (req, res) => {
  if (req.user.id !== req.params.id && req.user.role !== 'admin') {
    return res.status(403).json({ code: 403, message: '只能修改自己的信息' });
  }
  const allowed = req.user.role === 'admin' ? ['name', 'role', 'email', 'phone', 'status'] : ['name', 'email', 'phone'];
  const updates = allowed.filter(k => req.body[k] !== undefined).map(k => `${k} = ?`).join(', ');
  const values = allowed.filter(k => req.body[k] !== undefined).map(k => req.body[k]);
  if (!updates) return res.status(400).json({ code: 400, message: '无有效更新字段' });
  db.prepare(`UPDATE users SET ${updates}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...values, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

router.delete('/:id', requireRole('admin'), (req, res) => {
  if (req.user.id === req.params.id) return res.status(400).json({ code: 400, message: '不能删除自己' });
  db.prepare("UPDATE users SET status = 'inactive', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(req.params.id);
  res.json({ code: 200, message: '已停用该用户' });
});

module.exports = router;
