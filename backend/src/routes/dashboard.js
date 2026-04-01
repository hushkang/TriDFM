const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { authMiddleware } = require('../middleware/auth');

router.use(authMiddleware);

router.get('/', (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const month = new Date().toISOString().slice(0, 7);

  // 订单概览
  const orderStats = db.prepare(`SELECT status, COUNT(*) as cnt FROM orders GROUP BY status`).all();
  const todayOrders = db.prepare(`SELECT COUNT(*) as cnt FROM orders WHERE DATE(created_at) = ?`).get(today).cnt;
  const monthOrders = db.prepare(`SELECT COUNT(*) as cnt FROM orders WHERE strftime('%Y-%m', created_at) = ?`).get(month).cnt;
  const monthRevenue = db.prepare(`SELECT COALESCE(SUM(total), 0) as amt FROM orders WHERE strftime('%Y-%m', created_at) = ? AND status != 'cancelled'`).get(month).amt;
  const unpaidAmount = db.prepare(`SELECT COALESCE(SUM(total - paid_amount), 0) as amt FROM orders WHERE payment_status != 'paid' AND status != 'cancelled'`).get().amt;

  // 生产概览
  const productionStats = db.prepare(`SELECT status, COUNT(*) as cnt FROM production_plans GROUP BY status`).all();
  const printingMachines = db.prepare(`SELECT COUNT(*) as cnt FROM machines WHERE status = 'printing'`).get().cnt;
  const idleMachines = db.prepare(`SELECT COUNT(*) as cnt FROM machines WHERE status = 'idle'`).get().cnt;
  const totalMachines = db.prepare(`SELECT COUNT(*) as cnt FROM machines`).get().cnt;

  // 客户概览
  const totalCustomers = db.prepare(`SELECT COUNT(*) as cnt FROM customers WHERE status = 'active'`).get().cnt;
  const newCustomersThisMonth = db.prepare(`SELECT COUNT(*) as cnt FROM customers WHERE strftime('%Y-%m', created_at) = ?`).get(month).cnt;

  // 近7天订单趋势
  const orderTrend = db.prepare(`
    SELECT DATE(created_at) as date, COUNT(*) as cnt, COALESCE(SUM(total), 0) as amount
    FROM orders
    WHERE created_at >= datetime('now', '-7 days') AND status != 'cancelled'
    GROUP BY DATE(created_at)
    ORDER BY date
  `).all();

  // 待处理事项
  const pendingOrders = db.prepare(`SELECT COUNT(*) as cnt FROM orders WHERE status = 'pending'`).get().cnt;
  const processingOrders = db.prepare(`SELECT COUNT(*) as cnt FROM orders WHERE status = 'processing'`).get().cnt;
  const overdueOrders = db.prepare(`SELECT COUNT(*) as cnt FROM orders WHERE delivery_date < ? AND status NOT IN ('completed','cancelled','shipped')`).get(today).cnt;

  // 最新订单
  const recentOrders = db.prepare(`
    SELECT o.id, o.order_no, o.status, o.total, o.created_at, c.name as customer_name, o.type
    FROM orders o LEFT JOIN customers c ON o.customer_id = c.id
    ORDER BY o.created_at DESC LIMIT 5
  `).all();

  // 正在打印任务
  const activePlans = db.prepare(`
    SELECT pp.id, pp.plan_no, pp.status, pp.planned_start, pp.planned_end,
           o.order_no, m.name as machine_name, m.code as machine_code
    FROM production_plans pp
    LEFT JOIN orders o ON pp.order_id = o.id
    LEFT JOIN machines m ON pp.machine_id = m.id
    WHERE pp.status IN ('printing', 'preparing')
    ORDER BY pp.planned_start LIMIT 5
  `).all();

  res.json({
    code: 200,
    data: {
      orders: { stats: orderStats, todayOrders, monthOrders, monthRevenue, unpaidAmount, pendingOrders, processingOrders, overdueOrders },
      production: { stats: productionStats, printingMachines, idleMachines, totalMachines },
      customers: { totalCustomers, newCustomersThisMonth },
      orderTrend,
      recentOrders,
      activePlans,
    }
  });
});

module.exports = router;
