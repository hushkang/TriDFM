/**
 * 私有云（WebDAV）集成路由
 * 支持极空间 / Synology / 任何标准 WebDAV 服务
 */
const express = require('express');
const router  = express.Router();
const axios   = require('axios');
const { v4: uuidv4 } = require('uuid');
const path   = require('path');
const db     = require('../db/database');
const { authMiddleware } = require('../middleware/auth');

router.use(authMiddleware);

// ── WebDAV 工具函数 ──────────────────────────────────

/**
 * 发起 PROPFIND 请求，列出目录内容
 */
async function webdavList(config, dirPath) {
  const encodedPath = dirPath.split('/').map(s => encodeURIComponent(s)).join('/');
  const url = buildUrl(serverUrl(config), encodedPath);
  const response = await axios({
    method: 'PROPFIND',
    url,
    headers: {
      Depth: '1',
      'Content-Type': 'application/xml',
    },
    auth: config.username ? { username: config.username, password: config.password } : undefined,
    data: `<?xml version="1.0"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:displayname/>
    <d:getcontentlength/>
    <d:getcontenttype/>
    <d:getlastmodified/>
    <d:resourcetype/>
  </d:prop>
</d:propfind>`,
    validateStatus: s => s < 500,
    timeout: 10000,
  });

  if (response.status === 207) {
    return parseMultistatus(response.data, dirPath);
  }
  if (response.status === 401) throw new Error('认证失败，请检查用户名和密码');
  if (response.status === 403) throw new Error('没有访问权限');
  if (response.status === 404) throw new Error('目录不存在');
  throw new Error(`WebDAV 请求失败: HTTP ${response.status}`);
}

function buildUrl(base, filePath) {
  const b = base.replace(/\/$/, '');
  const p = filePath.startsWith('/') ? filePath : '/' + filePath;
  return b + p;
}

// 服务器端请求优先用外网地址，保证部署到公网后也能访问 NAS
function serverUrl(cfg) {
  return cfg.external_url || cfg.url;
}

/**
 * 简单 XML 解析（不引入额外依赖）
 */
function parseMultistatus(xml, requestPath) {
  const items = [];
  const responseBlocks = xml.match(/<d:response[^>]*>([\s\S]*?)<\/d:response>/gi) || [];

  for (const block of responseBlocks) {
    const href    = (block.match(/<d:href[^>]*>(.*?)<\/d:href>/i) || [])[1] || '';
    const name    = (block.match(/<d:displayname[^>]*>(.*?)<\/d:displayname>/i) || [])[1] || decodeURIComponent(href.split('/').filter(Boolean).pop() || '');
    const size    = parseInt((block.match(/<d:getcontentlength[^>]*>(.*?)<\/d:getcontentlength>/i) || [])[1] || '0');
    const type    = (block.match(/<d:getcontenttype[^>]*>(.*?)<\/d:getcontenttype>/i) || [])[1] || '';
    const modTime = (block.match(/<d:getlastmodified[^>]*>(.*?)<\/d:getlastmodified>/i) || [])[1] || '';
    const isDir   = /<[a-z]:collection[\s\S]*?>/i.test(block);

    const hrefDecoded = decodeURIComponent(href);
    // 过滤掉自身（请求路径本身会出现在响应里）
    const reqNorm = requestPath.replace(/\/$/, '');
    const hrefNorm = hrefDecoded.replace(/\/$/, '');
    if (hrefNorm.endsWith(reqNorm) || hrefNorm === reqNorm) continue;

    items.push({
      name: decodeURIComponent(name),
      path: hrefDecoded,
      size,
      type: isDir ? 'directory' : type,
      is_dir: isDir,
      modified: modTime,
      ext: isDir ? '' : path.extname(name).toLowerCase().slice(1),
    });
  }

  return items;
}

// ── 云配置管理 ───────────────────────────────────────

// 获取所有云配置
router.get('/configs', (req, res) => {
  const list = db.prepare(
    "SELECT id, name, type, url, external_url, username, base_path, notes, status, created_at FROM cloud_configs WHERE status = 'active' ORDER BY created_at"
  ).all();
  res.json({ code: 200, data: list });
});

// 创建云配置
router.post('/configs', (req, res) => {
  const { name, type = 'webdav', url, external_url, username, password, base_path = '/', notes } = req.body;
  if (!name || !url) return res.status(400).json({ code: 400, message: 'name 和 url 必填' });
  const id = uuidv4();
  db.prepare(
    'INSERT INTO cloud_configs (id, name, type, url, external_url, username, password, base_path, notes) VALUES (?,?,?,?,?,?,?,?,?)'
  ).run(id, name, type, url, external_url || null, username || null, password || null, base_path, notes || null);
  res.json({ code: 200, message: '配置已保存', data: { id } });
});

// 更新云配置
router.put('/configs/:id', (req, res) => {
  const { name, url, external_url, username, password, base_path, notes, status } = req.body;
  const sets = [], vals = [];
  if (name         !== undefined) { sets.push('name = ?');         vals.push(name); }
  if (url          !== undefined) { sets.push('url = ?');          vals.push(url); }
  if (external_url !== undefined) { sets.push('external_url = ?'); vals.push(external_url); }
  if (username     !== undefined) { sets.push('username = ?');     vals.push(username); }
  if (password     !== undefined) { sets.push('password = ?');     vals.push(password); }
  if (base_path    !== undefined) { sets.push('base_path = ?');    vals.push(base_path); }
  if (notes        !== undefined) { sets.push('notes = ?');        vals.push(notes); }
  if (status       !== undefined) { sets.push('status = ?');       vals.push(status); }
  if (!sets.length) return res.status(400).json({ code: 400, message: '无有效字段' });
  db.prepare(`UPDATE cloud_configs SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...vals, req.params.id);
  res.json({ code: 200, message: '更新成功' });
});

// 删除云配置
router.delete('/configs/:id', (req, res) => {
  db.prepare("UPDATE cloud_configs SET status = 'inactive' WHERE id = ?").run(req.params.id);
  res.json({ code: 200, message: '已删除' });
});

// 测试连接
router.post('/configs/:id/test', async (req, res) => {
  const cfg = db.prepare('SELECT * FROM cloud_configs WHERE id = ?').get(req.params.id);
  if (!cfg) return res.status(404).json({ code: 404, message: '配置不存在' });
  try {
    const items = await webdavList(cfg, cfg.base_path || '/');
    res.json({ code: 200, message: `连接成功，根目录共 ${items.length} 个项目`, data: { count: items.length } });
  } catch (err) {
    res.status(400).json({ code: 400, message: err.message });
  }
});

// ── 文件浏览 ─────────────────────────────────────────

// 浏览目录
router.get('/browse/:configId', async (req, res) => {
  const cfg = db.prepare('SELECT * FROM cloud_configs WHERE id = ?').get(req.params.configId);
  if (!cfg) return res.status(404).json({ code: 404, message: '云配置不存在' });

  const dirPath = req.query.path || cfg.base_path || '/';
  try {
    const items = await webdavList(cfg, dirPath);
    // 只显示目录和支持的文件类型
    const supported = new Set(['3mf','stl','obj','step','stp','iges','igs','dxf','dwg','pdf','png','jpg','jpeg','zip']);
    const filtered = items.filter(i => i.is_dir || supported.has(i.ext));
    // 排序：目录在前
    filtered.sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    res.json({ code: 200, data: { path: dirPath, items: filtered } });
  } catch (err) {
    res.status(400).json({ code: 400, message: err.message });
  }
});

// 代理下载云端文件（前端通过后端拿文件，避免跨域）
router.get('/proxy/:configId', async (req, res) => {
  const cfg = db.prepare('SELECT * FROM cloud_configs WHERE id = ?').get(req.params.configId);
  if (!cfg) return res.status(404).json({ code: 404, message: '云配置不存在' });

  const filePath = req.query.path;
  if (!filePath) return res.status(400).json({ code: 400, message: '缺少 path 参数' });

  // 路径中可能含中文/特殊字符，逐段编码保留斜杠
  const encodedPath = filePath.split('/').map(s => encodeURIComponent(s)).join('/');
  const url = buildUrl(serverUrl(cfg), encodedPath);
  try {
    const response = await axios.get(url, {
      responseType: 'stream',
      auth: cfg.username ? { username: cfg.username, password: cfg.password } : undefined,
      timeout: 30000,
    });
    res.setHeader('Content-Type', response.headers['content-type'] || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(path.basename(filePath))}"`);
    response.data.pipe(res);
  } catch (err) {
    res.status(500).json({ code: 500, message: '文件获取失败: ' + err.message });
  }
});

// ── 从云端导入模型文件记录 ───────────────────────────

router.post('/import', (req, res) => {
  const { config_id, cloud_path, name, file_type, file_size } = req.body;
  if (!config_id || !cloud_path) return res.status(400).json({ code: 400, message: '缺少必填参数' });

  const cfg = db.prepare('SELECT * FROM cloud_configs WHERE id = ?').get(config_id);
  if (!cfg) return res.status(404).json({ code: 404, message: '云配置不存在' });

  const id = uuidv4();
  const fileName = name || path.basename(cloud_path);
  const ext = file_type || path.extname(fileName).slice(1).toLowerCase();
  const cloudUrl = buildUrl(serverUrl(cfg), cloud_path);

  db.prepare(`INSERT INTO model_files (id, name, original_name, file_path, file_type, file_size, source, cloud_config_id, cloud_path, cloud_url, uploader_id)
    VALUES (?, ?, ?, ?, ?, ?, 'cloud', ?, ?, ?, ?)`)
    .run(id, fileName, fileName, cloud_path, ext, file_size || 0, config_id, cloud_path, cloudUrl, req.user.id);

  res.json({ code: 200, message: '导入成功', data: { id } });
});

module.exports = router;
