require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const path = require('path');
const bambuMqtt = require('./services/bambuMqtt');
const feishuNotifier = require('./services/feishuNotifier');

const app = express();
const PORT = process.env.PORT || 5389;
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5388')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

function isLocalOrigin(origin = '') {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

// 中间件
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin) || isLocalOrigin(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
}));
app.use(morgan('dev'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// 静态文件服务（上传的模型/图片）
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// API 路由
app.use('/api/auth', require('./routes/auth'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/customers', require('./routes/customers'));
app.use('/api/products', require('./routes/products'));
app.use('/api/models', require('./routes/models'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/production', require('./routes/production'));
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/users', require('./routes/users'));
app.use('/api/inventory', require('./routes/inventory'));
app.use('/api/cloud', require('./routes/cloud'));
app.use('/api/devices', require('./routes/devices'));
app.use('/api/import/1688', require('./routes/import1688'));

// 健康检查
app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// 404
app.use('/api/*path', (req, res) => res.status(404).json({ code: 404, message: '接口不存在' }));

// 全局错误处理
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ code: 400, message: '文件太大，最大支持500MB' });
  res.status(500).json({ code: 500, message: err.message || '服务器内部错误' });
});

app.listen(PORT, () => {
  console.log(`🚀 TriDFM 服务器运行在 http://localhost:${PORT}`);
  feishuNotifier.startIssueAlertScheduler();
  feishuNotifier.processPendingIssueAlerts().catch(err => {
    console.error('Feishu alert init failed:', err.message);
  });
  bambuMqtt.startFromStoredAccount().catch(err => {
    console.error('Bambu Cloud MQTT init failed:', err.message);
  });
});

module.exports = app;
