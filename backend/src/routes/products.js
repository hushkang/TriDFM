const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../db/database');
const { authMiddleware } = require('../middleware/auth');

router.use(authMiddleware);

// ===== 产品分类 =====
router.get('/categories', (req, res) => {
  const list = db.prepare('SELECT * FROM product_categories ORDER BY sort_order, created_at').all();
  res.json({ code: 200, data: list });
});

router.post('/categories', (req, res) => {
  const id = uuidv4();
  const { name, parent_id, sort_order = 0 } = req.body;
  db.prepare('INSERT INTO product_categories (id, name, parent_id, sort_order) VALUES (?, ?, ?, ?)').run(id, name, parent_id || null, sort_order);
  res.json({ code: 200, data: { id }, message: '创建成功' });
});

router.put('/categories/:id', (req, res) => {
  const { name, parent_id, sort_order } = req.body;
  db.prepare('UPDATE product_categories SET name = ?, parent_id = ?, sort_order = ? WHERE id = ?').run(name, parent_id || null, sort_order || 0, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

router.delete('/categories/:id', (req, res) => {
  const used = db.prepare('SELECT COUNT(*) as cnt FROM products WHERE category_id = ?').get(req.params.id).cnt;
  if (used > 0) return res.status(400).json({ code: 400, message: '分类下有产品，无法删除' });
  db.prepare('DELETE FROM product_categories WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

// ===== 产品 =====
router.get('/', (req, res) => {
  const { page = 1, pageSize = 20, keyword, category_id, status, material } = req.query;
  const offset = (page - 1) * pageSize;
  let where = ['1=1'];
  const params = [];

  if (keyword) { where.push("(p.name LIKE ? OR p.code LIKE ?)"); const k = `%${keyword}%`; params.push(k, k); }
  if (category_id) { where.push('p.category_id = ?'); params.push(category_id); }
  if (status) { where.push('p.status = ?'); params.push(status); }
  if (material) { where.push('p.material = ?'); params.push(material); }

  const whereStr = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) as cnt FROM products p WHERE ${whereStr}`).get(...params).cnt;
  const list = db.prepare(`
    SELECT p.*, c.name as category_name FROM products p
    LEFT JOIN product_categories c ON p.category_id = c.id
    WHERE ${whereStr} ORDER BY p.created_at DESC LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), Number(offset));

  res.json({ code: 200, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

router.get('/:id', (req, res) => {
  const product = db.prepare(`
    SELECT p.*, c.name as category_name FROM products p
    LEFT JOIN product_categories c ON p.category_id = c.id
    WHERE p.id = ?
  `).get(req.params.id);
  if (!product) return res.status(404).json({ code: 404, message: '产品不存在' });

  const models = db.prepare('SELECT * FROM model_files WHERE product_id = ? ORDER BY created_at DESC').all(req.params.id);
  res.json({ code: 200, data: { ...product, models } });
});

router.post('/', (req, res) => {
  const id = uuidv4();
  const code = 'P' + Date.now().toString().slice(-8);
  const fields = ['id', 'code', 'name', 'category_id', 'material', 'color', 'surface', 'unit', 'weight', 'dimensions', 'print_time', 'unit_price', 'cost_price', 'description'];
  const data = { id, code, ...req.body };
  const cols = fields.filter(f => data[f] !== undefined);
  const values = cols.map(c => data[c]);
  db.prepare(`INSERT INTO products (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...values);
  res.json({ code: 200, message: '创建成功', data: { id, code } });
});

router.put('/:id', (req, res) => {
  const allowed = ['name', 'category_id', 'material', 'color', 'surface', 'unit', 'weight', 'dimensions', 'print_time', 'unit_price', 'cost_price', 'description', 'status', 'thumbnail'];
  const updates = allowed.filter(k => req.body[k] !== undefined).map(k => `${k} = ?`).join(', ');
  const values = allowed.filter(k => req.body[k] !== undefined).map(k => req.body[k]);
  if (!updates) return res.status(400).json({ code: 400, message: '无有效更新字段' });
  db.prepare(`UPDATE products SET ${updates}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...values, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

module.exports = router;
