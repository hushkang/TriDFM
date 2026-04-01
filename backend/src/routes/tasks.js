const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../db/database');
const { authMiddleware } = require('../middleware/auth');

router.use(authMiddleware);

// GET /tasks - List tasks with filters
router.get('/', (req, res) => {
  const { status, machine_id, date_from, date_to, page = 1, pageSize = 50 } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = ['1=1'];
  const params = [];

  if (status) { where.push('pt.status = ?'); params.push(status); }
  if (machine_id) { where.push('pt.machine_id = ?'); params.push(machine_id); }
  if (date_from) { where.push('DATE(pt.due_date) >= ?'); params.push(date_from); }
  if (date_to) { where.push('DATE(pt.due_date) <= ?'); params.push(date_to); }

  const whereStr = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) as cnt FROM production_tasks pt WHERE ${whereStr}`).get(...params).cnt;
  const list = db.prepare(`
    SELECT pt.id, pt.status, pt.priority, pt.due_date, pt.estimated_minutes, pt.actual_minutes,
           pt.quantity, pt.product_name, pt.notes, pt.color_config,
           pt.machine_id, m.name as machine_name,
           pt.order_id, o.order_no,
           pt.model_file_id, mf.name as model_name,
           pt.created_at, pt.started_at, pt.completed_at,
           pt.order_item_id, pt.product_id, pt.created_by, pt.assigned_by
    FROM production_tasks pt
    LEFT JOIN orders o ON pt.order_id = o.id
    LEFT JOIN machines m ON pt.machine_id = m.id
    LEFT JOIN model_files mf ON pt.model_file_id = mf.id
    WHERE ${whereStr}
    ORDER BY pt.priority ASC, pt.due_date ASC, pt.created_at ASC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  res.json({ code: 200, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// POST /tasks - Create task manually
router.post('/', (req, res) => {
  const {
    order_id, order_item_id, product_id, product_name, model_file_id,
    quantity = 1, machine_id, priority = 5, due_date, estimated_minutes,
    color_config, notes
  } = req.body;

  if (!product_name) return res.status(400).json({ code: 400, message: '产品名称必填' });

  const id = uuidv4();
  const created_by = req.user ? req.user.id : null;

  db.prepare(`
    INSERT INTO production_tasks
      (id, order_id, order_item_id, product_id, product_name, model_file_id,
       quantity, machine_id, priority, due_date, estimated_minutes, color_config, notes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    order_id || null, order_item_id || null, product_id || null,
    product_name,
    model_file_id || null,
    quantity,
    machine_id || null,
    priority,
    due_date || null,
    estimated_minutes || null,
    color_config || null,
    notes || null,
    created_by
  );

  // If machine_id provided, set status to assigned
  if (machine_id) {
    db.prepare(`UPDATE production_tasks SET status = 'assigned' WHERE id = ?`).run(id);
  }

  res.json({ code: 200, message: '任务创建成功', data: { id } });
});

// PUT /tasks/:id - Update task
router.put('/:id', (req, res) => {
  const task = db.prepare('SELECT * FROM production_tasks WHERE id = ?').get(req.params.id);
  if (!task) return res.status(404).json({ code: 404, message: '任务不存在' });

  const allowed = ['status', 'machine_id', 'priority', 'estimated_minutes', 'actual_minutes',
    'notes', 'due_date', 'color_config', 'product_name', 'quantity', 'model_file_id'];
  const updates = allowed.filter(k => req.body[k] !== undefined).map(k => `${k} = ?`);
  const values = allowed.filter(k => req.body[k] !== undefined).map(k => req.body[k]);

  if (!updates.length) return res.status(400).json({ code: 400, message: '无有效更新字段' });

  const newStatus = req.body.status;

  if (newStatus === 'printing' && task.status !== 'printing') {
    updates.push('started_at = CURRENT_TIMESTAMP');
  }

  if ((newStatus === 'done' || newStatus === 'failed') &&
      task.status !== 'done' && task.status !== 'failed') {
    updates.push('completed_at = CURRENT_TIMESTAMP');
    // Calculate actual_minutes if started_at exists
    if (task.started_at) {
      const startMs = new Date(task.started_at).getTime();
      const nowMs = Date.now();
      const mins = Math.round((nowMs - startMs) / 60000);
      updates.push('actual_minutes = ?');
      values.push(mins);
    }
  }

  // If machine assigned and status is pending, auto-set to assigned
  if (req.body.machine_id && !newStatus && task.status === 'pending') {
    updates.push('status = ?');
    values.push('assigned');
  }

  db.prepare(`UPDATE production_tasks SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .run(...values, req.params.id);

  res.json({ code: 200, message: '更新成功' });
});

// DELETE /tasks/:id - Delete task
router.delete('/:id', (req, res) => {
  const task = db.prepare('SELECT status FROM production_tasks WHERE id = ?').get(req.params.id);
  if (!task) return res.status(404).json({ code: 404, message: '任务不存在' });
  if (task.status === 'printing') return res.status(400).json({ code: 400, message: '打印中的任务无法删除' });
  db.prepare('DELETE FROM production_tasks WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

// POST /tasks/batch-create-from-order/:orderId - Auto-create tasks from order
router.post('/batch-create-from-order/:orderId', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.orderId);
  if (!order) return res.status(404).json({ code: 404, message: '订单不存在' });

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(req.params.orderId);
  if (!items.length) return res.status(400).json({ code: 400, message: '订单没有明细' });

  const created_by = req.user ? req.user.id : null;
  const createdTasks = [];

  const insertStmt = db.prepare(`
    INSERT INTO production_tasks
      (id, order_id, order_item_id, product_id, product_name, model_file_id,
       quantity, due_date, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const item of items) {
    // Try to find a linked model file via model_file_products
    let model_file_id = item.model_file_id || null;
    if (!model_file_id && item.product_id) {
      const mfp = db.prepare(`
        SELECT mfp.model_file_id FROM model_file_products mfp
        WHERE mfp.product_id = ? AND mfp.relation_type = 'primary'
        LIMIT 1
      `).get(item.product_id);
      if (mfp) model_file_id = mfp.model_file_id;
    }

    const id = uuidv4();
    insertStmt.run(
      id,
      order.id,
      item.id,
      item.product_id || null,
      item.product_name,
      model_file_id,
      item.quantity,
      order.delivery_date || null,
      created_by
    );
    createdTasks.push(id);
  }

  res.json({ code: 200, message: `成功创建 ${createdTasks.length} 个任务`, data: { count: createdTasks.length, ids: createdTasks } });
});

// GET /tasks/suggest - Auto-scheduling suggestion
router.get('/suggest', (req, res) => {
  // Get all pending/assigned tasks sorted by priority, due_date
  const tasks = db.prepare(`
    SELECT pt.id, pt.product_name, pt.priority, pt.due_date, pt.estimated_minutes, pt.machine_id, pt.status
    FROM production_tasks pt
    WHERE pt.status IN ('pending', 'assigned')
    ORDER BY pt.priority ASC, pt.due_date ASC
  `).all();

  // Get all active machines with current load
  const machines = db.prepare(`
    SELECT m.id, m.name, m.code, m.status,
      COALESCE((
        SELECT SUM(COALESCE(pt2.estimated_minutes, 0))
        FROM production_tasks pt2
        WHERE pt2.machine_id = m.id AND pt2.status IN ('assigned', 'printing')
      ), 0) as current_load_minutes
    FROM machines m
    WHERE m.status != 'maintenance'
    ORDER BY m.code
  `).all();

  if (!machines.length) {
    return res.json({ code: 200, data: { suggestions: [], machine_loads: [] } });
  }

  // Greedy algorithm: assign each unassigned task to machine with lowest load
  const machineLoads = {};
  machines.forEach(m => { machineLoads[m.id] = m.current_load_minutes; });

  const suggestions = [];

  for (const task of tasks) {
    if (task.machine_id && task.status === 'assigned') continue; // already assigned

    // Find machine with lowest load
    let bestMachine = null;
    let bestLoad = Infinity;
    for (const m of machines) {
      if (machineLoads[m.id] < bestLoad) {
        bestLoad = machineLoads[m.id];
        bestMachine = m;
      }
    }

    if (!bestMachine) continue;

    const taskMinutes = task.estimated_minutes || 0;
    machineLoads[bestMachine.id] += taskMinutes;

    suggestions.push({
      task_id: task.id,
      task_name: task.product_name,
      suggested_machine_id: bestMachine.id,
      suggested_machine_name: bestMachine.name,
      reason: `负载最低 (当前 ${bestLoad} 分钟)`
    });
  }

  const machine_loads = machines.map(m => ({
    machine_id: m.id,
    name: m.name,
    current_minutes: m.current_load_minutes,
    suggested_minutes: machineLoads[m.id]
  }));

  res.json({ code: 200, data: { suggestions, machine_loads } });
});

// POST /tasks/apply-suggestions - Apply suggested assignments
router.post('/apply-suggestions', (req, res) => {
  const { assignments } = req.body;
  if (!Array.isArray(assignments) || !assignments.length) {
    return res.status(400).json({ code: 400, message: 'assignments 不能为空' });
  }

  const updateStmt = db.prepare(`
    UPDATE production_tasks
    SET machine_id = ?, status = 'assigned', updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `);

  const applyAll = db.transaction(() => {
    for (const { task_id, machine_id } of assignments) {
      updateStmt.run(machine_id, task_id);
    }
  });

  applyAll();
  res.json({ code: 200, message: `已应用 ${assignments.length} 条建议` });
});

// GET /tasks/stats - Stats for dashboard
router.get('/stats', (req, res) => {
  const today = new Date().toISOString().slice(0, 10);

  const byStatus = db.prepare(`
    SELECT status, COUNT(*) as cnt FROM production_tasks GROUP BY status
  `).all();

  const todayDone = db.prepare(`
    SELECT COUNT(*) as cnt FROM production_tasks
    WHERE status = 'done' AND DATE(completed_at) = ?
  `).get(today).cnt;

  const overdue = db.prepare(`
    SELECT COUNT(*) as cnt FROM production_tasks
    WHERE due_date IS NOT NULL AND DATE(due_date) < ? AND status NOT IN ('done', 'failed')
  `).get(today).cnt;

  const machineUtilization = db.prepare(`
    SELECT m.id, m.name, m.code,
      COUNT(CASE WHEN pt.status IN ('assigned', 'printing') THEN 1 END) as active_tasks,
      COALESCE(SUM(CASE WHEN pt.status IN ('assigned', 'printing') THEN COALESCE(pt.estimated_minutes, 0) END), 0) as load_minutes
    FROM machines m
    LEFT JOIN production_tasks pt ON m.id = pt.machine_id
    GROUP BY m.id
    ORDER BY m.code
  `).all();

  res.json({ code: 200, data: { byStatus, todayDone, overdue, machineUtilization } });
});

module.exports = router;
