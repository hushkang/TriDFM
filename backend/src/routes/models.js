const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs   = require('fs');
const db   = require('../db/database');
const { authMiddleware } = require('../middleware/auth');
const { upload, UPLOAD_DIR } = require('../middleware/upload');

router.use(authMiddleware);

// ── 查询辅助 ─────────────────────────────────────────

function attachProducts(files) {
  const ids = files.map(f => f.id);
  if (!ids.length) return files;
  const rows = db.prepare(`
    SELECT mfp.*, p.name as std_product_name, o.order_no
    FROM model_file_products mfp
    LEFT JOIN products p ON mfp.product_id = p.id
    LEFT JOIN orders o   ON mfp.order_id = o.id
    WHERE mfp.model_file_id IN (${ids.map(() => '?').join(',')})
  `).all(...ids);

  const byFile = {};
  for (const r of rows) {
    if (!byFile[r.model_file_id]) byFile[r.model_file_id] = [];
    byFile[r.model_file_id].push({
      ...r,
      display_name: r.std_product_name || r.product_name || (r.order_no ? `订单 ${r.order_no}` : '未知'),
    });
  }
  return files.map(f => ({ ...f, products: byFile[f.id] || [] }));
}

// ── 文件列表 ─────────────────────────────────────────

router.get('/', (req, res) => {
  const { page = 1, pageSize = 20, keyword, product_id, order_id, status, file_type, model_type, source } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where  = ['1=1'];
  const params = [];

  if (keyword)    { where.push("(m.name LIKE ? OR m.original_name LIKE ? OR m.tags LIKE ?)"); const k=`%${keyword}%`; params.push(k,k,k); }
  if (status)     { where.push('m.status = ?');     params.push(status); }
  if (file_type)  { where.push('m.file_type = ?');  params.push(file_type); }
  if (model_type) { where.push('m.model_type = ?'); params.push(model_type); }
  if (source)     { where.push('m.source = ?');     params.push(source); }
  if (product_id) {
    where.push('(m.product_id = ? OR m.id IN (SELECT model_file_id FROM model_file_products WHERE product_id = ?))');
    params.push(product_id, product_id);
  }
  if (order_id) {
    where.push('(m.order_id = ? OR m.id IN (SELECT model_file_id FROM model_file_products WHERE order_id = ?))');
    params.push(order_id, order_id);
  }

  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) as cnt FROM model_files m WHERE ${w}`).get(...params).cnt;
  const list  = db.prepare(`
    SELECT m.*, u.name as uploader_name, cc.name as cloud_config_name
    FROM model_files m
    LEFT JOIN users u ON m.uploader_id = u.id
    LEFT JOIN cloud_configs cc ON m.cloud_config_id = cc.id
    WHERE ${w} ORDER BY m.created_at DESC LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), Number(offset));

  res.json({ code: 200, data: { list: attachProducts(list), total, page: Number(page), pageSize: Number(pageSize) } });
});

// ── 单文件详情 ───────────────────────────────────────

router.get('/:id', (req, res) => {
  const file = db.prepare(`
    SELECT m.*, u.name as uploader_name, cc.name as cloud_config_name, cc.type as cloud_type
    FROM model_files m
    LEFT JOIN users u ON m.uploader_id = u.id
    LEFT JOIN cloud_configs cc ON m.cloud_config_id = cc.id
    WHERE m.id = ?
  `).get(req.params.id);
  if (!file) return res.status(404).json({ code: 404, message: '文件不存在' });

  const products = db.prepare(`
    SELECT mfp.*, p.name as std_product_name, p.code as product_code, o.order_no, o.type as order_type
    FROM model_file_products mfp
    LEFT JOIN products p ON mfp.product_id = p.id
    LEFT JOIN orders o   ON mfp.order_id = o.id
    WHERE mfp.model_file_id = ?
    ORDER BY mfp.relation_type, mfp.created_at
  `).all(req.params.id);

  const versions = db.prepare(`
    SELECT id, version, original_name, file_size, status, created_at
    FROM model_files WHERE name = ? AND id != ? ORDER BY created_at DESC LIMIT 10
  `).all(file.name, file.id);

  res.json({ code: 200, data: { ...file, products, versions } });
});

// ── 上传（本地）─────────────────────────────────────

router.post('/upload', upload.array('files', 10), (req, res) => {
  if (!req.files || !req.files.length) return res.status(400).json({ code: 400, message: '请选择文件' });

  const { model_type = 'standard', notes, tags, products: productsJson } = req.body;
  let productLinks = [];
  try { productLinks = productsJson ? JSON.parse(productsJson) : []; } catch { productLinks = []; }

  const inserted = [];
  const insertFile = db.prepare(`
    INSERT INTO model_files (id,name,original_name,file_path,file_type,file_size,source,model_type,uploader_id,notes,tags)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const insertLink = db.prepare(`
    INSERT INTO model_file_products (id,model_file_id,product_id,product_name,order_id,relation_type,notes)
    VALUES (?,?,?,?,?,?,?)`);

  db.transaction(() => {
    for (const file of req.files) {
      const id  = uuidv4();
      const ext = path.extname(file.originalname).toLowerCase().slice(1);
      const fp  = file.path.replace(UPLOAD_DIR, '').replace(/\\/g, '/');
      insertFile.run(id, file.originalname, file.originalname, fp, ext, file.size, 'local', model_type, req.user.id, notes || null, tags || null);

      // 关联产品/订单
      for (const link of productLinks) {
        insertLink.run(uuidv4(), id, link.product_id || null, link.product_name || null, link.order_id || null, link.relation_type || 'primary', link.notes || null);
      }

      inserted.push({ id, name: file.originalname, file_type: ext, file_size: file.size });
    }
  })();

  res.json({ code: 200, message: `成功上传 ${inserted.length} 个文件`, data: inserted });
});

// ── 更新文件信息 ─────────────────────────────────────

router.put('/:id', (req, res) => {
  const { name, status, model_type, notes, tags, version, dimensions, thumbnail, products: productLinks } = req.body;
  const sets = [], vals = [];
  if (name       !== undefined) { sets.push('name = ?');       vals.push(name); }
  if (status     !== undefined) { sets.push('status = ?');     vals.push(status); }
  if (model_type !== undefined) { sets.push('model_type = ?'); vals.push(model_type); }
  if (notes      !== undefined) { sets.push('notes = ?');      vals.push(notes); }
  if (tags       !== undefined) { sets.push('tags = ?');       vals.push(tags); }
  if (version    !== undefined) { sets.push('version = ?');    vals.push(version); }
  if (dimensions !== undefined) { sets.push('dimensions = ?'); vals.push(JSON.stringify(dimensions)); }
  if (thumbnail  !== undefined) { sets.push('thumbnail = ?');  vals.push(thumbnail); }

  if (sets.length) {
    db.prepare(`UPDATE model_files SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...vals, req.params.id);
  }

  // 重建产品关联
  if (Array.isArray(productLinks)) {
    db.prepare('DELETE FROM model_file_products WHERE model_file_id = ?').run(req.params.id);
    const insertLink = db.prepare(`
      INSERT INTO model_file_products (id,model_file_id,product_id,product_name,order_id,relation_type,notes)
      VALUES (?,?,?,?,?,?,?)`);
    for (const link of productLinks) {
      insertLink.run(uuidv4(), req.params.id, link.product_id || null, link.product_name || null, link.order_id || null, link.relation_type || 'primary', link.notes || null);
    }
  }

  res.json({ code: 200, message: '更新成功' });
});

// ── 产品关联 CRUD ────────────────────────────────────

router.get('/:id/products', (req, res) => {
  const rows = db.prepare(`
    SELECT mfp.*, p.name as std_product_name, p.code as product_code, o.order_no
    FROM model_file_products mfp
    LEFT JOIN products p ON mfp.product_id = p.id
    LEFT JOIN orders o   ON mfp.order_id = o.id
    WHERE mfp.model_file_id = ?
  `).all(req.params.id);
  res.json({ code: 200, data: rows });
});

router.post('/:id/products', (req, res) => {
  const { product_id, product_name, order_id, relation_type = 'primary', notes } = req.body;
  if (!product_id && !product_name && !order_id) {
    return res.status(400).json({ code: 400, message: '至少提供产品ID、产品名称或订单ID之一' });
  }
  const linkId = uuidv4();
  db.prepare(`INSERT INTO model_file_products (id,model_file_id,product_id,product_name,order_id,relation_type,notes)
    VALUES (?,?,?,?,?,?,?)`).run(linkId, req.params.id, product_id || null, product_name || null, order_id || null, relation_type, notes || null);
  res.json({ code: 200, message: '关联成功', data: { id: linkId } });
});

router.delete('/:id/products/:linkId', (req, res) => {
  db.prepare('DELETE FROM model_file_products WHERE id = ? AND model_file_id = ?').run(req.params.linkId, req.params.id);
  res.json({ code: 200, message: '已解除关联' });
});

// ── 下载 ────────────────────────────────────────────

router.get('/:id/download', (req, res) => {
  const file = db.prepare('SELECT * FROM model_files WHERE id = ?').get(req.params.id);
  if (!file) return res.status(404).json({ code: 404, message: '文件不存在' });

  if (file.source === 'cloud') {
    // 云文件重定向到代理
    return res.redirect(`/api/cloud/proxy/${file.cloud_config_id}?path=${encodeURIComponent(file.cloud_path)}`);
  }

  const fullPath = path.join(UPLOAD_DIR, file.file_path);
  if (!fs.existsSync(fullPath)) return res.status(404).json({ code: 404, message: '本地文件已被删除' });
  res.download(fullPath, file.original_name);
});

// ── 获取文件 URL（供 3D 预览用）──────────────────────

router.get('/:id/view-url', (req, res) => {
  const file = db.prepare('SELECT * FROM model_files WHERE id = ?').get(req.params.id);
  if (!file) return res.status(404).json({ code: 404, message: '文件不存在' });

  if (file.source === 'cloud') {
    const url = `/api/cloud/proxy/${file.cloud_config_id}?path=${encodeURIComponent(file.cloud_path)}`;
    res.json({ code: 200, data: { url, source: 'cloud' } });
  } else {
    const url = `/uploads${file.file_path}`;
    res.json({ code: 200, data: { url, source: 'local' } });
  }
});

// ── 删除 ─────────────────────────────────────────────

router.delete('/:id', (req, res) => {
  const file = db.prepare('SELECT * FROM model_files WHERE id = ?').get(req.params.id);
  if (!file) return res.status(404).json({ code: 404, message: '文件不存在' });
  if (file.source === 'local') {
    const fullPath = path.join(UPLOAD_DIR, file.file_path);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  }
  db.prepare('DELETE FROM model_files WHERE id = ?').run(req.params.id);
  res.json({ code: 200, message: '删除成功' });
});

module.exports = router;
