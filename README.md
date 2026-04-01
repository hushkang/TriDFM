# TriDFM - 3D打印工厂管理平台

完整的3D打印工厂全流程管理系统，覆盖从接单到交付的每个环节。

## 功能模块

| 模块 | 功能 |
|------|------|
| 🏠 工作台 | 实时看板：今日订单、本月营收、在线设备、客户统计 |
| 📦 订单管理 | 线上/线下/电商/外贸 多渠道订单，订单明细、状态跟踪、付款管理 |
| 🏭 排产管理 | 排产计划、甘特图可视化、打印机状态管理 |
| 📁 模型图纸 | STL/OBJ/STEP/3MF/PDF 文件上传管理，版本控制，关联订单/产品 |
| 🎨 产品管理 | 产品库、分类管理、材料/颜色/工艺配置，打印参数记录 |
| 👥 客户管理 | 客户档案、订单历史、应收账款统计 |
| 👤 用户管理 | 多角色权限（管理员/经理/销售/操作员） |

## 快速启动

```bash
# 克隆/进入项目目录后

# 安装依赖（首次）
cd backend && npm install
cd ../frontend && npm install

# 启动（需要两个终端，或用 start.sh）
bash start.sh
```

访问 http://localhost:5388，默认账号 `admin / admin123`

## 极空间 Docker 部署

适合放到极空间 Docker / Docker Compose 里长期运行。后端容器会持续保持 MQTT、飞书通知和定时扫描，不依赖浏览器页面是否打开。

### 目录准备

把整个项目目录上传到极空间，例如：

```bash
/volume1/docker/TriDFM
```

如果你要保留当前本地数据与飞书配置，至少把这两个目录一起带过去：

```bash
backend/data
backend/uploads
```

最关键的是 `backend/data/tridmf.db`。你当前的这些信息都在这里：

- 拓竹账号 Token
- 云 MQTT 自动连接配置
- 飞书机器人 Webhook / Secret
- 设备历史与问题处理日志

如果不带这个数据库过去，容器虽然能启动，但通知链路需要重新登录拓竹账号、重新配置飞书。

### 启动前建议

打开根目录的 [docker-compose.yml](/Users/hush/Documents/TriDFM/docker-compose.yml)，至少确认这项已经改成你自己的值：

```yaml
JWT_SECRET: tridmf-change-me-on-zspace
```

这不是飞书或拓竹的密钥，而是系统自己登录态用的 JWT 密钥。部署到 NAS 前建议换成一串更长的随机字符串。

### 启动方式

项目根目录已经带好这些文件：

- `docker-compose.yml`
- `backend/Dockerfile`
- `frontend/Dockerfile`
- `frontend/nginx.conf`

在极空间里创建一个 Compose 项目，指向根目录的 `docker-compose.yml`，或者直接在终端执行：

```bash
cd /volume1/docker/TriDFM
docker compose up -d --build
```

首次启动后可以用这两个地址检查：

```bash
http://极空间IP:5388
http://极空间IP:5389/api/health
```

启动后访问：

```bash
http://极空间IP:5388
```

### 持久化与常驻

- 前端容器：对外提供 `5388`
- 后端容器：监听 `5389`，同时映射到宿主机方便健康检查
- SQLite 数据库持久化：`./backend/data -> /app/data`
- 上传文件持久化：`./backend/uploads -> /app/uploads`
- 容器重启策略：`unless-stopped`
- 两个容器都带健康检查，极空间里更容易看到是否正常

这意味着：

- 极空间重启后，TriDFM 会自动拉起
- 浏览器关闭后，后端仍会继续收 MQTT、做 20 分钟延迟判断、发飞书
- 飞书通知依赖的是后端容器，不依赖前端页面

### 只保通知服务时的判断标准

如果你的核心诉求是“飞书通知一直发”，真正必须活着的是后端容器：

- `tridmf-backend` 正常运行
- `http://极空间IP:5389/api/health` 返回 `ok`
- `backend/data/tridmf.db` 没丢

前端容器只负责页面访问；就算你不打开任何网页，只要后端容器活着，MQTT 和飞书延迟通知都会继续跑。

## 技术栈

- **前端**: React 18 + Vite + TypeScript + Ant Design 5 + React Router 6
- **后端**: Node.js + Express 5 + better-sqlite3
- **认证**: JWT (7天有效期)
- **文件**: Multer（支持 STL/OBJ/STEP/3MF/PDF/DXF 等，最大 500MB）

## 目录结构

```
TriDFM/
├── backend/
│   ├── src/
│   │   ├── db/          # SQLite数据库初始化
│   │   ├── middleware/  # JWT认证、文件上传
│   │   ├── routes/      # API路由
│   │   └── server.js    # 入口
│   ├── data/            # SQLite数据库文件
│   └── uploads/         # 上传的模型文件
├── frontend/
│   └── src/
│       ├── api/         # Axios请求封装
│       ├── layouts/     # 主布局
│       ├── pages/       # 各模块页面
│       ├── router/      # 路由配置
│       └── types/       # TypeScript类型
└── start.sh
```

## API 接口

| 路径 | 说明 |
|------|------|
| POST /api/auth/login | 登录 |
| GET  /api/dashboard  | 工作台数据 |
| CRUD /api/customers  | 客户管理 |
| CRUD /api/products   | 产品管理 |
| POST /api/models/upload | 文件上传 |
| CRUD /api/orders     | 订单管理 |
| CRUD /api/production/plans | 排产计划 |
| CRUD /api/production/machines | 设备管理 |
| GET  /api/production/gantt | 甘特图数据 |
