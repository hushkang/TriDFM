/**
 * 1688 订单导入
 * 支持：Excel 文件解析 + 1688 开放平台 API 同步
 */
const express = require('express');
const router = express.Router();
const multer = require('multer');
const XLSX = require('xlsx');
const { v4: uuidv4 } = require('uuid');
const db = require('../db/database');
const { authMiddleware } = require('../middleware/auth');
const axios = require('axios');
const crypto = require('crypto');

router.use(authMiddleware);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// ── 字段映射：1688 Excel 列名 → 内部字段 ────────────────────
// 1688 卖家订单导出格式（不同时期略有差异，尽量兼容）
const COL_MAP = {
  // 订单
  order_no:        ['订单编号', '子订单编号', '交易号', '阿里订单号'],
  created_at:      ['下单时间', '创建时间', '订单创建时间'],
  status_raw:      ['订单状态', '子订单状态', '状态'],
  notes:           ['买家留言', '买家备注', '备注'],
  // 买家
  buyer_name:      ['买家会员名', '买家账号', '买家旺旺', '买家'],
  buyer_company:   ['买家公司', '买家公司名称', '单位名称', '公司'],
  buyer_phone:     ['联系电话', '买家电话', '手机', '电话'],
  // 商品
  product_name:    ['商品名称', '标题', '宝贝标题', '商品标题'],
  product_spec:    ['商品规格', '规格', '颜色/尺码', '属性', '商品属性'],
  quantity:        ['购买数量', '数量', '件数'],
  unit_price:      ['单价', '商品单价', '折扣价', '成交单价'],
  total_price:     ['子订单实付金额', '实付金额', '订单金额', '应付金额', '成交金额'],
  // 收货
  receiver_name:   ['收货人姓名', '收货姓名', '收货人'],
  receiver_phone:  ['收货人电话', '收货电话', '收货联系电话'],
  receiver_addr:   ['收货地址', '详细地址'],
};

function findCol(row, keys) {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && row[k] !== '') return String(row[k]).trim();
  }
  return '';
}

function mapStatus(raw) {
  const s = String(raw || '').trim();
  if (/待.*付|未付/.test(s))       return 'pending';
  if (/已付|付款成功|待发货/.test(s)) return 'confirmed';
  if (/已发货|运输中/.test(s))      return 'shipped';
  if (/已完成|交易成功/.test(s))    return 'completed';
  if (/取消|关闭/.test(s))         return 'cancelled';
  return 'pending';
}

function parsePrice(v) {
  if (!v) return 0;
  const n = parseFloat(String(v).replace(/[^\d.]/g, ''));
  return isNaN(n) ? 0 : n;
}

function parseQty(v) {
  const n = parseInt(String(v || '1'));
  return isNaN(n) ? 1 : n;
}

// ── POST /api/import/1688/preview  — 解析 Excel，返回预览数据 ──
router.post('/preview', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ code: 400, message: '请上传 Excel 文件' });

  let rows;
  try {
    const wb = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
  } catch (e) {
    return res.status(400).json({ code: 400, message: `文件解析失败: ${e.message}` });
  }

  if (!rows.length) return res.status(400).json({ code: 400, message: 'Excel 中未找到数据行' });

  // 检测到的列名（用于前端展示/映射调整）
  const detectedCols = Object.keys(rows[0]);

  // 解析每行
  const parsed = rows.map((row, i) => {
    const orderNo   = findCol(row, COL_MAP.order_no) || `1688-${i + 1}`;
    const createdAt = findCol(row, COL_MAP.created_at);
    const statusRaw = findCol(row, COL_MAP.status_raw);
    const buyerName = findCol(row, COL_MAP.buyer_name);
    const buyerCompany = findCol(row, COL_MAP.buyer_company);
    const buyerPhone   = findCol(row, COL_MAP.buyer_phone);
    const productName  = findCol(row, COL_MAP.product_name);
    const productSpec  = findCol(row, COL_MAP.product_spec);
    const qty          = parseQty(findCol(row, COL_MAP.quantity));
    const unitPrice    = parsePrice(findCol(row, COL_MAP.unit_price));
    const totalPrice   = parsePrice(findCol(row, COL_MAP.total_price));
    const notes        = findCol(row, COL_MAP.notes);
    const receiverName = findCol(row, COL_MAP.receiver_name);
    const receiverPhone = findCol(row, COL_MAP.receiver_phone);
    const receiverAddr = findCol(row, COL_MAP.receiver_addr);

    return {
      _row: i + 2,
      order_no: orderNo,
      created_at: createdAt,
      status: mapStatus(statusRaw),
      status_raw: statusRaw,
      buyer_name: buyerName,
      buyer_company: buyerCompany,
      buyer_phone: buyerPhone,
      product_name: productName || '未知商品',
      product_spec: productSpec,
      quantity: qty,
      unit_price: unitPrice || (qty ? totalPrice / qty : 0),
      total_price: totalPrice || unitPrice * qty,
      notes,
      receiver_name: receiverName,
      receiver_phone: receiverPhone,
      receiver_addr: receiverAddr,
      _exists: !!db.prepare("SELECT id FROM orders WHERE order_no = ?").get('1688-' + orderNo),
    };
  }).filter(r => r.order_no && r.product_name);

  res.json({ code: 200, data: { rows: parsed, detectedCols, total: parsed.length } });
});

// ── POST /api/import/1688/execute  — 执行导入 ───────────────
router.post('/execute', (req, res) => {
  const { rows = [], skip_existing = true } = req.body;
  if (!rows.length) return res.status(400).json({ code: 400, message: '没有可导入的数据' });

  let created = 0, skipped = 0, errors = [];

  // 按 order_no 分组（一个1688订单可能有多个商品行）
  const grouped = new Map();
  for (const row of rows) {
    const key = row.order_no;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }

  const now = new Date().toISOString();

  for (const [orderNo, items] of grouped) {
    const extNo = '1688-' + orderNo;
    const existing = db.prepare("SELECT id FROM orders WHERE order_no = ?").get(extNo);
    if (existing && skip_existing) { skipped++; continue; }
    if (existing) {
      skipped++;
      continue; // 暂不覆盖已有订单
    }

    try {
      const first = items[0];
      const subtotal = items.reduce((s, r) => s + (r.total_price || r.unit_price * r.quantity), 0);

      // 查找或创建客户
      let customerId = findOrCreateCustomer(first, now);

      // 创建订单
      const orderId = uuidv4();
      db.prepare(`
        INSERT INTO orders (id, order_no, type, customer_id, status, priority, source,
          currency, subtotal, total, notes, shipping_address, created_at, updated_at)
        VALUES (?, ?, 'ecommerce', ?, ?, 'normal', '1688',
          'CNY', ?, ?, ?, ?, ?, ?)
      `).run(
        orderId, extNo, customerId,
        mapStatus(first.status_raw || first.status),
        subtotal, subtotal,
        [first.notes, first.receiver_name && `收：${first.receiver_name} ${first.receiver_phone || ''}`.trim()].filter(Boolean).join(' | '),
        [first.receiver_addr, first.receiver_name].filter(Boolean).join(' '),
        first.created_at ? new Date(first.created_at).toISOString() : now,
        now
      );

      // 创建订单明细
      for (const item of items) {
        const itemId = uuidv4();
        const up = item.unit_price || (item.quantity ? item.total_price / item.quantity : 0);
        const tp = item.total_price || up * item.quantity;
        db.prepare(`
          INSERT INTO order_items (id, order_id, product_name, material, quantity, unit_price, total_price, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(itemId, orderId,
          [item.product_name, item.product_spec].filter(Boolean).join(' / '),
          null, item.quantity, up, tp, item.notes || null
        );
      }

      created++;
    } catch (e) {
      errors.push({ order_no: orderNo, error: e.message });
    }
  }

  res.json({
    code: 200,
    message: `导入完成：新建 ${created} 个，跳过 ${skipped} 个${errors.length ? `，${errors.length} 个失败` : ''}`,
    data: { created, skipped, errors },
  });
});

// 查找或创建客户（按公司名 / 旺旺名）
function findOrCreateCustomer(row, now) {
  const company = row.buyer_company || '';
  const name    = row.buyer_name || '1688买家';
  const phone   = row.buyer_phone || '';

  // 先按公司名查
  if (company) {
    const c = db.prepare("SELECT id FROM customers WHERE company = ? LIMIT 1").get(company);
    if (c) return c.id;
  }
  // 再按旺旺名查
  const c2 = db.prepare("SELECT id FROM customers WHERE name = ? AND source = '1688' LIMIT 1").get(name);
  if (c2) return c2.id;

  // 新建
  const id = uuidv4();
  const code = 'C1688-' + Date.now().toString().slice(-6);
  db.prepare(`
    INSERT INTO customers (id, code, name, type, company, phone, source, status, created_at, updated_at)
    VALUES (?, ?, ?, 'company', ?, ?, '1688', 'active', ?, ?)
  `).run(id, code, name, company || null, phone || null, now, now);
  return id;
}

// ── 1688 开放平台 API ────────────────────────────────────────

function get1688Config() {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = '1688_config'").get();
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return null; }
}

// 1688 API 签名（MD5）
function sign1688(params, secret) {
  const sorted = Object.keys(params).sort().map(k => `${k}${params[k]}`).join('');
  return crypto.createHash('md5').update(secret + sorted + secret).digest('hex').toUpperCase();
}

// GET /api/import/1688/config
router.get('/config', (req, res) => {
  const cfg = get1688Config();
  res.json({ code: 200, data: cfg ? { app_key: cfg.app_key, has_token: !!cfg.access_token } : null });
});

// POST /api/import/1688/config
router.post('/config', (req, res) => {
  const { app_key, app_secret, access_token } = req.body;
  if (!app_key || !app_secret) return res.status(400).json({ code: 400, message: 'app_key 和 app_secret 必填' });
  const now = new Date().toISOString();
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('1688_config', ?, ?)")
    .run(JSON.stringify({ app_key, app_secret, access_token: access_token || '' }), now);
  res.json({ code: 200, message: '配置已保存' });
});

// 将 1688 API 原始订单对象映射为内部行格式（与 Excel preview 同构）
function mapApiOrder(o) {
  // 1688 API: orderId, gmtCreate, orderStatus, buyerMemberId, buyerCompany,
  //          totalAmount, remarkContent, receiverInfo{}, orderGoods[]
  const receiver  = o.receiverInfo || o.receiver || {};
  const goods     = Array.isArray(o.orderGoods) ? o.orderGoods
                  : Array.isArray(o.goods)      ? o.goods
                  : [{}];
  const firstGood = goods[0] || {};
  const totalPrice = parsePrice(o.totalAmount || o.total_amount || o.payAmount);
  const qty        = goods.reduce((s, g) => s + parseQty(g.quantity || g.count || 1), 0) || 1;

  const rows = goods.map((g, i) => {
    const gQty   = parseQty(g.quantity || g.count || 1);
    const gUnit  = parsePrice(g.price || g.unitPrice);
    const gTotal = parsePrice(g.amount || g.totalAmount) || gUnit * gQty;
    return {
      _row: i + 1,
      order_no:      String(o.orderId || o.id || ''),
      created_at:    o.gmtCreate || o.createTime || '',
      status:        mapStatus(o.orderStatus || o.status || ''),
      status_raw:    o.orderStatus || o.status || '',
      buyer_name:    o.buyerMemberId || o.buyerNick || o.buyer || '',
      buyer_company: o.buyerCompany  || o.companyName || '',
      buyer_phone:   receiver.phone  || receiver.mobile || '',
      product_name:  g.subjectName   || g.name || g.productName || '未知商品',
      product_spec:  g.skuDesc       || g.spec || g.attribute || '',
      quantity:      gQty,
      unit_price:    gUnit || (gQty ? gTotal / gQty : 0),
      total_price:   gTotal || gUnit * gQty,
      notes:         o.remarkContent || o.buyerRemark || '',
      receiver_name: receiver.fullName  || receiver.name  || '',
      receiver_phone:receiver.mobilePhone || receiver.phone || receiver.mobile || '',
      receiver_addr: [receiver.province, receiver.city, receiver.area, receiver.address]
                       .filter(Boolean).join(''),
      _exists: !!db.prepare("SELECT id FROM orders WHERE order_no = ?").get('1688-' + String(o.orderId || o.id || '')),
    };
  });
  return rows;
}

// POST /api/import/1688/api-sync  — 通过 API 拉取订单并映射为可导入行
router.post('/api-sync', async (req, res) => {
  const cfg = get1688Config();
  if (!cfg?.app_key || !cfg?.access_token) {
    return res.status(400).json({ code: 400, message: '请先配置 1688 开放平台 AppKey 和 AccessToken' });
  }

  const { page = 1, page_size = 50, status } = req.body;
  const timestamp = Date.now();
  const params = {
    app_key: cfg.app_key,
    timestamp,
    session: cfg.access_token,
    page_no: page,
    page_size,
    ...(status ? { status } : {}),
  };
  params.sign = sign1688(params, cfg.app_secret);

  try {
    const r = await axios.get('https://gw.1688.com/openapi/param2/1/com.alibaba.trade/alibaba.trade.getSellerOrderList', {
      params,
      timeout: 15000,
    });

    if (r.data?.error_code) {
      return res.status(400).json({ code: 400, message: `1688 API 错误: ${r.data.error_message || r.data.error_code}` });
    }

    const rawOrders = r.data?.result?.orders || r.data?.result?.result || r.data?.orders || [];
    const rows = rawOrders.flatMap(o => mapApiOrder(o));
    res.json({ code: 200, data: { rows, total: r.data?.result?.total_count || rawOrders.length } });
  } catch (e) {
    res.status(400).json({ code: 400, message: `API 调用失败: ${e.message}` });
  }
});

module.exports = router;
