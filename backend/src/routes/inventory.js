const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../db/database');
const { authMiddleware } = require('../middleware/auth');

router.use(authMiddleware);

// ─────────────────────────────────────────
// 库存物品 CRUD
// ─────────────────────────────────────────

// 列表（支持按 type 过滤）
router.get('/items', (req, res) => {
  const { page = 1, pageSize = 50, keyword, type, category, status, low_stock } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = ['1=1'];
  const params = [];

  if (keyword) {
    where.push('(i.name LIKE ? OR i.code LIKE ? OR i.spec LIKE ? OR i.brand LIKE ?)');
    const k = `%${keyword}%`;
    params.push(k, k, k, k);
  }
  if (type)     { where.push('i.type = ?');     params.push(type); }
  if (category) { where.push('i.category = ?'); params.push(category); }
  if (status)   { where.push('i.status = ?');   params.push(status); }
  if (low_stock === '1') { where.push('i.min_quantity > 0 AND i.quantity <= i.min_quantity'); }

  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) as cnt FROM inventory_items i WHERE ${w}`).get(...params).cnt;
  const list  = db.prepare(`
    SELECT i.*, p.name as product_name
    FROM inventory_items i
    LEFT JOIN products p ON i.product_id = p.id
    WHERE ${w} ORDER BY i.type, i.code
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), Number(offset));

  res.json({ code: 200, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// 单条
router.get('/items/:id', (req, res) => {
  const item = db.prepare(`
    SELECT i.*, p.name as product_name
    FROM inventory_items i LEFT JOIN products p ON i.product_id = p.id
    WHERE i.id = ?
  `).get(req.params.id);
  if (!item) return res.status(404).json({ code: 404, message: '物品不存在' });

  // 附带近20条流水
  const txns = db.prepare(`
    SELECT t.*, u.name as operator_name FROM inventory_transactions t
    LEFT JOIN users u ON t.operator_id = u.id
    WHERE t.item_id = ? ORDER BY t.created_at DESC LIMIT 20
  `).all(req.params.id);

  res.json({ code: 200, data: { ...item, transactions: txns } });
});

// 创建
router.post('/items', (req, res) => {
  const id   = uuidv4();
  const code = req.body.code || (req.body.type?.slice(0,3).toUpperCase() + Date.now().toString().slice(-6));
  const fields = ['id','code','name','type','category','unit','spec','brand','supplier',
                  'cost_price','quantity','min_quantity','max_quantity','location',
                  'product_id','material','color','weight_per_unit','notes'];
  const data = { id, code, ...req.body };
  const cols = fields.filter(f => data[f] !== undefined && data[f] !== '');
  db.prepare(`INSERT INTO inventory_items (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`
  ).run(...cols.map(c => data[c]));

  // 若初始库存>0，记一条入库流水
  if (Number(data.quantity) > 0) {
    db.prepare(`INSERT INTO inventory_transactions (id,item_id,type,quantity,before_qty,after_qty,ref_type,operator_id,notes)
      VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(uuidv4(), id, 'in', Number(data.quantity), 0, Number(data.quantity), 'manual', req.user.id, '初始库存录入');
  }

  res.json({ code: 200, message: '创建成功', data: { id, code } });
});

// 更新
router.put('/items/:id', (req, res) => {
  const allowed = ['name','category','unit','spec','brand','supplier','cost_price',
                   'min_quantity','max_quantity','location','product_id',
                   'material','color','weight_per_unit','notes','status'];
  const sets   = allowed.filter(k => req.body[k] !== undefined).map(k => `${k} = ?`).join(', ');
  const values = allowed.filter(k => req.body[k] !== undefined).map(k => req.body[k]);
  if (!sets) return res.status(400).json({ code: 400, message: '无有效字段' });
  db.prepare(`UPDATE inventory_items SET ${sets}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...values, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

// 删除
router.delete('/items/:id', (req, res) => {
  const item = db.prepare('SELECT quantity FROM inventory_items WHERE id = ?').get(req.params.id);
  if (!item) return res.status(404).json({ code: 404, message: '物品不存在' });
  if (item.quantity !== 0) return res.status(400).json({ code: 400, message: '库存不为零，不能删除' });
  db.prepare('DELETE FROM inventory_items WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

// ─────────────────────────────────────────
// 出入库操作
// ─────────────────────────────────────────

router.post('/items/:id/stock', (req, res) => {
  const { type, quantity, ref_type = 'manual', ref_no, unit_cost, notes } = req.body;
  if (!['in','out','adjust','return'].includes(type)) {
    return res.status(400).json({ code: 400, message: '操作类型无效' });
  }
  const qty = Number(quantity);
  if (!qty || qty <= 0) return res.status(400).json({ code: 400, message: '数量必须大于0' });

  const item = db.prepare('SELECT quantity FROM inventory_items WHERE id = ?').get(req.params.id);
  if (!item) return res.status(404).json({ code: 404, message: '物品不存在' });

  const before = item.quantity;
  let after;
  if (type === 'in' || type === 'return') {
    after = before + qty;
  } else if (type === 'out') {
    if (before < qty) return res.status(400).json({ code: 400, message: `库存不足，当前 ${before}` });
    after = before - qty;
  } else {
    // adjust：quantity 为目标值
    after = qty;
  }

  const actualQty = type === 'adjust' ? Math.abs(after - before) : qty;
  const uc = Number(unit_cost) || 0;

  db.transaction(() => {
    db.prepare('UPDATE inventory_items SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(after, req.params.id);
    db.prepare(`INSERT INTO inventory_transactions (id,item_id,type,quantity,before_qty,after_qty,ref_type,ref_no,unit_cost,total_cost,operator_id,notes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(uuidv4(), req.params.id, type, type === 'adjust' ? after - before : (type === 'out' ? -qty : qty),
          before, after, ref_type, ref_no || null, uc, uc * actualQty, req.user.id, notes || null);
  })();

  res.json({ code: 200, message: '操作成功', data: { before, after } });
});

// ─────────────────────────────────────────
// 出入库流水列表
// ─────────────────────────────────────────

router.get('/transactions', (req, res) => {
  const { page = 1, pageSize = 50, item_id, type, ref_type, date_from, date_to } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = ['1=1'];
  const params = [];

  if (item_id)  { where.push('t.item_id = ?');  params.push(item_id); }
  if (type)     { where.push('t.type = ?');      params.push(type); }
  if (ref_type) { where.push('t.ref_type = ?');  params.push(ref_type); }
  if (date_from){ where.push("DATE(t.created_at) >= ?"); params.push(date_from); }
  if (date_to)  { where.push("DATE(t.created_at) <= ?"); params.push(date_to); }

  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) as cnt FROM inventory_transactions t WHERE ${w}`).get(...params).cnt;
  const list  = db.prepare(`
    SELECT t.*, i.name as item_name, i.code as item_code, i.type as item_type, i.unit,
           u.name as operator_name
    FROM inventory_transactions t
    LEFT JOIN inventory_items i ON t.item_id = i.id
    LEFT JOIN users u ON t.operator_id = u.id
    WHERE ${w} ORDER BY t.created_at DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), Number(offset));

  res.json({ code: 200, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// ─────────────────────────────────────────
// BOM 管理（产品配件清单）
// ─────────────────────────────────────────

router.get('/bom/:product_id', (req, res) => {
  const list = db.prepare(`
    SELECT b.*, i.name as component_name, i.code as component_code, i.unit, i.quantity as stock_qty,
           i.spec, i.cost_price
    FROM product_bom b
    LEFT JOIN inventory_items i ON b.component_id = i.id
    WHERE b.product_id = ?
  `).all(req.params.product_id);
  res.json({ code: 200, data: list });
});

router.post('/bom', (req, res) => {
  const { product_id, component_id, quantity_per_unit = 1, notes } = req.body;
  if (!product_id || !component_id) return res.status(400).json({ code: 400, message: '缺少必填参数' });
  const exists = db.prepare('SELECT id FROM product_bom WHERE product_id = ? AND component_id = ?').get(product_id, component_id);
  if (exists) return res.status(400).json({ code: 400, message: '该配件已在BOM中' });
  const id = uuidv4();
  db.prepare('INSERT INTO product_bom (id,product_id,component_id,quantity_per_unit,notes) VALUES (?,?,?,?,?)')
    .run(id, product_id, component_id, quantity_per_unit, notes || null);
  res.json({ code: 200, message: '添加成功', data: { id } });
});

router.put('/bom/:id', (req, res) => {
  const { quantity_per_unit, notes } = req.body;
  db.prepare('UPDATE product_bom SET quantity_per_unit = ?, notes = ? WHERE id = ?').run(quantity_per_unit, notes || null, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

router.delete('/bom/:id', (req, res) => {
  db.prepare('DELETE FROM product_bom WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

// ─────────────────────────────────────────
// 采购单
// ─────────────────────────────────────────

router.get('/purchases', (req, res) => {
  const { page = 1, pageSize = 20, status, keyword } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = ['1=1'];
  const params = [];
  if (status)  { where.push('status = ?');  params.push(status); }
  if (keyword) { where.push('(po_no LIKE ? OR supplier LIKE ?)'); const k = `%${keyword}%`; params.push(k, k); }
  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) as cnt FROM purchase_orders WHERE ${w}`).get(...params).cnt;
  const list  = db.prepare(`SELECT * FROM purchase_orders WHERE ${w} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...params, Number(pageSize), Number(offset));
  res.json({ code: 200, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

router.get('/purchases/:id', (req, res) => {
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(req.params.id);
  if (!po) return res.status(404).json({ code: 404, message: '采购单不存在' });
  const items = db.prepare(`
    SELECT pi.*, i.name as item_name, i.code as item_code, i.unit, i.type as item_type
    FROM purchase_order_items pi
    LEFT JOIN inventory_items i ON pi.item_id = i.id
    WHERE pi.po_id = ?
  `).all(req.params.id);
  res.json({ code: 200, data: { ...po, items } });
});

router.post('/purchases', (req, res) => {
  const { supplier, expected_date, notes, items = [] } = req.body;
  if (!items.length) return res.status(400).json({ code: 400, message: '请添加采购明细' });
  const id    = uuidv4();
  const po_no = 'PO' + Date.now().toString().slice(-10);
  const total = items.reduce((s, i) => s + (Number(i.quantity) * Number(i.unit_cost)), 0);

  db.transaction(() => {
    db.prepare(`INSERT INTO purchase_orders (id,po_no,supplier,status,total_amount,expected_date,notes,created_by)
      VALUES (?,?,?,?,?,?,?,?)`
    ).run(id, po_no, supplier || null, 'draft', total, expected_date || null, notes || null, req.user.id);
    for (const item of items) {
      db.prepare(`INSERT INTO purchase_order_items (id,po_id,item_id,quantity,unit_cost,total_cost)
        VALUES (?,?,?,?,?,?)`
      ).run(uuidv4(), id, item.item_id, item.quantity, item.unit_cost || 0, Number(item.quantity) * Number(item.unit_cost || 0));
    }
  })();

  res.json({ code: 200, message: '采购单创建成功', data: { id, po_no } });
});

router.put('/purchases/:id', (req, res) => {
  const allowed = ['supplier','status','expected_date','actual_date','notes'];
  const sets   = allowed.filter(k => req.body[k] !== undefined).map(k => `${k} = ?`).join(', ');
  const values = allowed.filter(k => req.body[k] !== undefined).map(k => req.body[k]);
  if (sets) db.prepare(`UPDATE purchase_orders SET ${sets}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...values, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

// 确认到货：批量入库
router.post('/purchases/:id/receive', (req, res) => {
  const { items } = req.body; // [{ item_id, po_item_id, received_qty }]
  if (!items?.length) return res.status(400).json({ code: 400, message: '请提供到货数量' });

  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(req.params.id);
  if (!po) return res.status(404).json({ code: 404, message: '采购单不存在' });

  db.transaction(() => {
    for (const entry of items) {
      const qty = Number(entry.received_qty);
      if (!qty || qty <= 0) continue;

      // 更新库存
      const inv = db.prepare('SELECT quantity FROM inventory_items WHERE id = ?').get(entry.item_id);
      if (!inv) continue;
      const before = inv.quantity;
      const after  = before + qty;
      db.prepare('UPDATE inventory_items SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(after, entry.item_id);

      // 写流水
      const poItem = db.prepare('SELECT unit_cost FROM purchase_order_items WHERE id = ?').get(entry.po_item_id);
      const uc = poItem?.unit_cost || 0;
      db.prepare(`INSERT INTO inventory_transactions (id,item_id,type,quantity,before_qty,after_qty,ref_type,ref_id,ref_no,unit_cost,total_cost,operator_id,notes)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(uuidv4(), entry.item_id, 'in', qty, before, after, 'purchase', po.id, po.po_no, uc, uc * qty, req.user.id, `采购入库 ${po.po_no}`);

      // 更新采购明细已到量
      db.prepare('UPDATE purchase_order_items SET received_qty = received_qty + ? WHERE id = ?').run(qty, entry.po_item_id);
    }

    // 判断全部到货 -> 更新采购单状态
    const allItems = db.prepare('SELECT quantity, received_qty FROM purchase_order_items WHERE po_id = ?').all(req.params.id);
    const allReceived = allItems.every(i => Number(i.received_qty) >= Number(i.quantity));
    const anyReceived = allItems.some(i => Number(i.received_qty) > 0);
    const newStatus = allReceived ? 'received' : (anyReceived ? 'partial' : po.status);
    db.prepare("UPDATE purchase_orders SET status = ?, actual_date = DATE('now'), updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(newStatus, req.params.id);
  })();

  res.json({ code: 200, message: '入库成功' });
});

// ─────────────────────────────────────────
// 库存统计 & 预警
// ─────────────────────────────────────────

router.get('/stats', (req, res) => {
  const byType = db.prepare(`
    SELECT type, COUNT(*) as cnt, SUM(quantity * cost_price) as value
    FROM inventory_items WHERE status = 'active' GROUP BY type
  `).all();

  const lowStock = db.prepare(`
    SELECT id, code, name, type, quantity, min_quantity, unit
    FROM inventory_items
    WHERE status = 'active' AND min_quantity > 0 AND quantity <= min_quantity
    ORDER BY (quantity - min_quantity) ASC
    LIMIT 20
  `).all();

  const recentTxns = db.prepare(`
    SELECT t.*, i.name as item_name, i.code as item_code, i.unit
    FROM inventory_transactions t
    LEFT JOIN inventory_items i ON t.item_id = i.id
    ORDER BY t.created_at DESC LIMIT 10
  `).all();

  const pendingPO = db.prepare("SELECT COUNT(*) as cnt FROM purchase_orders WHERE status IN ('draft','submitted','partial')").get().cnt;

  res.json({ code: 200, data: { byType, lowStock, recentTxns, pendingPO } });
});

// 分类列表（动态取）
router.get('/categories', (req, res) => {
  const { type } = req.query;
  const rows = type
    ? db.prepare("SELECT DISTINCT category FROM inventory_items WHERE type = ? AND category IS NOT NULL ORDER BY category").all(type)
    : db.prepare("SELECT DISTINCT category FROM inventory_items WHERE category IS NOT NULL ORDER BY category").all();
  res.json({ code: 200, data: rows.map(r => r.category) });
});

module.exports = router;
