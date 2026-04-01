const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../db/database');
const { authMiddleware } = require('../middleware/auth');
const telemetryHistory = require('../services/telemetryHistory');

router.use(authMiddleware);

function deleteMachineHistory(machineId) {
  if (!machineId) return;
  db.prepare('DELETE FROM machine_activity_sessions WHERE machine_id = ?').run(machineId);
  db.prepare('DELETE FROM machine_issue_events WHERE machine_id = ?').run(machineId);
  telemetryHistory.deleteSamplesByMachine(machineId);
}

// 排产计划列表
router.get('/plans', (req, res) => {
  const { page = 1, pageSize = 50, status, machine_id, operator_id, date_from, date_to } = req.query;
  const offset = (page - 1) * pageSize;
  let where = ['1=1'];
  const params = [];

  if (status) { where.push('pp.status = ?'); params.push(status); }
  if (machine_id) { where.push('pp.machine_id = ?'); params.push(machine_id); }
  if (operator_id) { where.push('pp.operator_id = ?'); params.push(operator_id); }
  if (date_from) { where.push('DATE(pp.planned_start) >= ?'); params.push(date_from); }
  if (date_to) { where.push('DATE(pp.planned_start) <= ?'); params.push(date_to); }

  const whereStr = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) as cnt FROM production_plans pp WHERE ${whereStr}`).get(...params).cnt;
  const list = db.prepare(`
    SELECT pp.*, o.order_no, c.name as customer_name,
           m.name as machine_name, m.code as machine_code, m.type as machine_type,
           u.name as operator_name
    FROM production_plans pp
    LEFT JOIN orders o ON pp.order_id = o.id
    LEFT JOIN customers c ON o.customer_id = c.id
    LEFT JOIN machines m ON pp.machine_id = m.id
    LEFT JOIN users u ON pp.operator_id = u.id
    WHERE ${whereStr}
    ORDER BY pp.priority DESC, pp.planned_start ASC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), Number(offset));

  res.json({ code: 200, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// 创建排产计划
router.post('/plans', (req, res) => {
  const { order_id, order_item_id, machine_id, operator_id, material, color, quantity, planned_start, planned_end, priority = 5, notes } = req.body;
  if (!order_id || !quantity) return res.status(400).json({ code: 400, message: '缺少必填字段' });

  const id = uuidv4();
  const planNo = 'PP' + Date.now().toString().slice(-10);
  db.prepare(`INSERT INTO production_plans (id, plan_no, order_id, order_item_id, machine_id, operator_id, material, color, quantity, planned_start, planned_end, priority, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, planNo, order_id, order_item_id || null, machine_id || null, operator_id || null, material || null, color || null, quantity, planned_start || null, planned_end || null, priority, notes || null);

  res.json({ code: 200, message: '排产计划创建成功', data: { id, plan_no: planNo } });
});

// 更新排产计划
router.put('/plans/:id', (req, res) => {
  const allowed = ['machine_id', 'operator_id', 'material', 'color', 'quantity', 'planned_start', 'planned_end', 'actual_start', 'actual_end', 'print_duration', 'status', 'priority', 'notes'];
  const updates = allowed.filter(k => req.body[k] !== undefined).map(k => `${k} = ?`).join(', ');
  const values = allowed.filter(k => req.body[k] !== undefined).map(k => req.body[k]);
  if (!updates) return res.status(400).json({ code: 400, message: '无有效更新字段' });
  db.prepare(`UPDATE production_plans SET ${updates}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...values, req.params.id);

  // 同步更新设备状态
  const plan = db.prepare('SELECT * FROM production_plans WHERE id = ?').get(req.params.id);
  if (plan.machine_id && req.body.status) {
    const machineStatus = req.body.status === 'printing' ? 'printing' : (req.body.status === 'completed' || req.body.status === 'paused') ? 'idle' : undefined;
    if (machineStatus) db.prepare('UPDATE machines SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(machineStatus, plan.machine_id);
  }

  res.json({ code: 200, message: '更新成功' });
});

// 删除排产计划
router.delete('/plans/:id', (req, res) => {
  const plan = db.prepare('SELECT status FROM production_plans WHERE id = ?').get(req.params.id);
  if (!plan) return res.status(404).json({ code: 404, message: '计划不存在' });
  if (plan.status === 'printing') return res.status(400).json({ code: 400, message: '打印中的计划无法删除' });
  db.prepare('DELETE FROM production_plans WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

// ===== 设备管理 =====
router.get('/machines', (req, res) => {
  const { status, type } = req.query;
  let where = ['1=1'];
  const params = [];
  if (status) { where.push('status = ?'); params.push(status); }
  if (type) { where.push('type = ?'); params.push(type); }
  const list = db.prepare(`SELECT * FROM machines WHERE ${where.join(' AND ')} ORDER BY code`).all(...params);

  // 附加当前打印计划
  const result = list.map(m => {
    const current = db.prepare(`SELECT pp.*, o.order_no FROM production_plans pp LEFT JOIN orders o ON pp.order_id = o.id WHERE pp.machine_id = ? AND pp.status IN ('printing', 'preparing') ORDER BY pp.planned_start LIMIT 1`).get(m.id);
    return { ...m, current_plan: current || null };
  });

  res.json({ code: 200, data: result });
});

router.post('/machines', (req, res) => {
  const id = uuidv4();
  const { code, name, type, brand, model, build_volume, supported_materials, location, notes } = req.body;
  if (!code || !name) return res.status(400).json({ code: 400, message: '设备编号和名称必填' });
  db.prepare(`INSERT INTO machines (id, code, name, type, brand, model, build_volume, supported_materials, location, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, code, name, type || null, brand || null, model || null, build_volume || null, supported_materials || null, location || null, notes || null);
  res.json({ code: 200, message: '创建成功', data: { id } });
});

router.put('/machines/:id', (req, res) => {
  const allowed = ['name', 'type', 'brand', 'model', 'build_volume', 'supported_materials', 'status', 'location', 'notes'];
  const updates = allowed.filter(k => req.body[k] !== undefined).map(k => `${k} = ?`).join(', ');
  const values = allowed.filter(k => req.body[k] !== undefined).map(k => req.body[k]);
  if (!updates) return res.status(400).json({ code: 400, message: '无有效更新字段' });
  db.prepare(`UPDATE machines SET ${updates}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...values, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

router.delete('/machines/:id', (req, res) => {
  const used = db.prepare("SELECT COUNT(*) as cnt FROM production_plans WHERE machine_id = ? AND status IN ('pending','preparing','printing')").get(req.params.id).cnt;
  if (used > 0) return res.status(400).json({ code: 400, message: '设备有进行中的任务，无法删除' });
  deleteMachineHistory(req.params.id);
  db.prepare('DELETE FROM machines WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

// 甘特图数据
router.get('/gantt', (req, res) => {
  const { date_from, date_to } = req.query;
  const from = date_from || new Date().toISOString().slice(0, 10);
  const to = date_to || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

  const plans = db.prepare(`
    SELECT pp.*, o.order_no, c.name as customer_name, m.name as machine_name, m.code as machine_code, u.name as operator_name
    FROM production_plans pp
    LEFT JOIN orders o ON pp.order_id = o.id
    LEFT JOIN customers c ON o.customer_id = c.id
    LEFT JOIN machines m ON pp.machine_id = m.id
    LEFT JOIN users u ON pp.operator_id = u.id
    WHERE pp.planned_start IS NOT NULL
      AND (DATE(pp.planned_start) <= ? AND DATE(pp.planned_end) >= ?)
    ORDER BY pp.machine_id, pp.planned_start
  `).all(to, from);

  const machines = db.prepare('SELECT * FROM machines ORDER BY code').all();
  res.json({ code: 200, data: { plans, machines } });
});

// 生产统计
router.get('/stats', (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const byStatus = db.prepare('SELECT status, COUNT(*) as cnt FROM production_plans GROUP BY status').all();
  const byMachine = db.prepare(`
    SELECT m.name, m.code, COUNT(pp.id) as plan_cnt, SUM(CASE WHEN pp.status='completed' THEN 1 ELSE 0 END) as completed
    FROM machines m LEFT JOIN production_plans pp ON m.id = pp.machine_id GROUP BY m.id
  `).all();
  const todayCompleted = db.prepare(`SELECT COUNT(*) as cnt FROM production_plans WHERE status='completed' AND DATE(actual_end) = ?`).get(today).cnt;
  res.json({ code: 200, data: { byStatus, byMachine, todayCompleted } });
});

module.exports = router;
