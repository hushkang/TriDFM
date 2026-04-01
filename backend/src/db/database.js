const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, '../../data/tridmf.db');
const fs = require('fs');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const DEMO_MACHINES = [
  { code: 'FDM-001', name: 'FDM打印机1号', type: 'FDM', brand: 'Bambu Lab', model: 'X1C', build_volume: '256x256x256mm' },
  { code: 'FDM-002', name: 'FDM打印机2号', type: 'FDM', brand: 'Creality', model: 'K1 Max', build_volume: '300x300x300mm' },
  { code: 'SLA-001', name: 'SLA光固化1号', type: 'SLA', brand: 'Formlabs', model: 'Form 3', build_volume: '145x145x185mm' },
  { code: 'SLS-001', name: 'SLS尼龙烧结机', type: 'SLS', brand: 'Farsoon', model: 'HT403P', build_volume: '400x400x450mm' },
];

function cleanupDemoMachines() {
  const cleanupKey = 'cleanup_demo_machines_v1';
  const cleaned = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(cleanupKey);
  if (cleaned) return;

  const removable = db.prepare(`
    SELECT m.id
    FROM machines m
    LEFT JOIN production_tasks t ON t.machine_id = m.id
    WHERE m.beehive_device_id IS NULL
      AND (
        (m.code = ? AND m.name = ? AND m.type = ? AND m.brand = ? AND m.model = ? AND m.build_volume = ?)
        OR (m.code = ? AND m.name = ? AND m.type = ? AND m.brand = ? AND m.model = ? AND m.build_volume = ?)
        OR (m.code = ? AND m.name = ? AND m.type = ? AND m.brand = ? AND m.model = ? AND m.build_volume = ?)
        OR (m.code = ? AND m.name = ? AND m.type = ? AND m.brand = ? AND m.model = ? AND m.build_volume = ?)
      )
    GROUP BY m.id
    HAVING COUNT(t.id) = 0
  `).all(
    DEMO_MACHINES[0].code, DEMO_MACHINES[0].name, DEMO_MACHINES[0].type, DEMO_MACHINES[0].brand, DEMO_MACHINES[0].model, DEMO_MACHINES[0].build_volume,
    DEMO_MACHINES[1].code, DEMO_MACHINES[1].name, DEMO_MACHINES[1].type, DEMO_MACHINES[1].brand, DEMO_MACHINES[1].model, DEMO_MACHINES[1].build_volume,
    DEMO_MACHINES[2].code, DEMO_MACHINES[2].name, DEMO_MACHINES[2].type, DEMO_MACHINES[2].brand, DEMO_MACHINES[2].model, DEMO_MACHINES[2].build_volume,
    DEMO_MACHINES[3].code, DEMO_MACHINES[3].name, DEMO_MACHINES[3].type, DEMO_MACHINES[3].brand, DEMO_MACHINES[3].model, DEMO_MACHINES[3].build_volume
  );

  const now = new Date().toISOString();
  const removeMachine = db.prepare('DELETE FROM machines WHERE id = ?');
  const markCleanup = db.prepare('INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)');

  db.transaction(() => {
    removable.forEach(row => removeMachine.run(row.id));
    markCleanup.run(cleanupKey, String(removable.length), now);
  })();
}

function ensureColumn(tableName, columnName, columnDefinition) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (columns.some(column => column.name === columnName)) return;
  db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnDefinition}`);
}

function migrateDB() {
  ensureColumn('machine_issue_events', 'severity_label', 'severity_label TEXT');
  ensureColumn('machine_issue_events', 'severity_color', 'severity_color TEXT');
  ensureColumn('machine_issue_events', 'issue_code', 'issue_code TEXT');
  ensureColumn('machine_issue_events', 'issue_message', 'issue_message TEXT');
  ensureColumn('machine_issue_events', 'feishu_notify_after_at', 'feishu_notify_after_at DATETIME');
  ensureColumn('machine_issue_events', 'feishu_notified_at', 'feishu_notified_at DATETIME');
}

function initDB() {
  db.exec(`
    -- 用户表
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'operator',
      email TEXT,
      phone TEXT,
      avatar TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- 客户表
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'individual',
      company TEXT,
      email TEXT,
      phone TEXT,
      country TEXT,
      province TEXT,
      city TEXT,
      address TEXT,
      wechat TEXT,
      whatsapp TEXT,
      source TEXT,
      level TEXT DEFAULT 'normal',
      credit_limit REAL DEFAULT 0,
      balance REAL DEFAULT 0,
      notes TEXT,
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- 产品分类表
    CREATE TABLE IF NOT EXISTS product_categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      parent_id TEXT,
      sort_order INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- 产品表
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      category_id TEXT,
      material TEXT,
      color TEXT,
      surface TEXT,
      unit TEXT DEFAULT 'pcs',
      weight REAL,
      dimensions TEXT,
      print_time REAL,
      unit_price REAL DEFAULT 0,
      cost_price REAL DEFAULT 0,
      description TEXT,
      thumbnail TEXT,
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (category_id) REFERENCES product_categories(id)
    );

    -- 模型图纸表（扩展版）
    CREATE TABLE IF NOT EXISTS model_files (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      original_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_type TEXT,
      file_size INTEGER,
      -- 废弃单一 product_id，改用 model_file_products 关联表
      product_id TEXT,
      order_id TEXT,
      version TEXT DEFAULT '1.0',
      -- 模型类型: standard(标准产品) | custom(客户定制) | sample(打样) | repair(修复文件)
      model_type TEXT DEFAULT 'standard',
      -- 来源: local(本地上传) | cloud(私有云)
      source TEXT DEFAULT 'local',
      cloud_config_id TEXT,
      cloud_path TEXT,
      cloud_url TEXT,
      -- 3MF 解析出的尺寸信息（JSON：{x,y,z,unit}）
      dimensions TEXT,
      thumbnail TEXT,
      status TEXT DEFAULT 'pending',
      uploader_id TEXT,
      notes TEXT,
      tags TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (uploader_id) REFERENCES users(id)
    );

    -- 模型 ↔ 产品 多对多关联
    CREATE TABLE IF NOT EXISTS model_file_products (
      id TEXT PRIMARY KEY,
      model_file_id TEXT NOT NULL,
      product_id TEXT,                 -- 关联标准产品（可为空，表示临时文件）
      product_name TEXT,               -- 备用名称（无产品ID时填写）
      order_id TEXT,                   -- 关联订单（客户定制时）
      relation_type TEXT DEFAULT 'primary',  -- primary | variant | reference
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (model_file_id) REFERENCES model_files(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (order_id) REFERENCES orders(id)
    );

    -- 私有云配置
    CREATE TABLE IF NOT EXISTS cloud_configs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'webdav',
      url TEXT NOT NULL,
      username TEXT,
      password TEXT,
      base_path TEXT DEFAULT '/',
      notes TEXT,
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- 订单表
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_no TEXT UNIQUE NOT NULL,
      type TEXT NOT NULL DEFAULT 'online',
      customer_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      priority TEXT DEFAULT 'normal',
      source TEXT,
      salesperson_id TEXT,
      currency TEXT DEFAULT 'CNY',
      exchange_rate REAL DEFAULT 1,
      subtotal REAL DEFAULT 0,
      discount REAL DEFAULT 0,
      shipping_fee REAL DEFAULT 0,
      total REAL DEFAULT 0,
      paid_amount REAL DEFAULT 0,
      payment_status TEXT DEFAULT 'unpaid',
      payment_method TEXT,
      shipping_method TEXT,
      shipping_address TEXT,
      tracking_no TEXT,
      delivery_date DATE,
      actual_delivery_date DATE,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (salesperson_id) REFERENCES users(id)
    );

    -- 订单明细表
    CREATE TABLE IF NOT EXISTS order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      product_id TEXT,
      product_name TEXT NOT NULL,
      material TEXT,
      color TEXT,
      surface TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      total_price REAL NOT NULL DEFAULT 0,
      model_file_id TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (model_file_id) REFERENCES model_files(id)
    );

    -- 打印机/设备表
    CREATE TABLE IF NOT EXISTS machines (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      type TEXT,
      brand TEXT,
      model TEXT,
      build_volume TEXT,
      supported_materials TEXT,
      status TEXT DEFAULT 'idle',
      location TEXT,
      notes TEXT,
      ip_address TEXT,
      beehive_device_id TEXT,
      beehive_data TEXT,
      beehive_synced_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS machine_activity_sessions (
      id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL,
      status TEXT NOT NULL,
      task_name TEXT,
      print_file TEXT,
      source TEXT DEFAULT 'mqtt',
      started_at DATETIME NOT NULL,
      ended_at DATETIME,
      last_seen_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (machine_id) REFERENCES machines(id)
    );
    CREATE INDEX IF NOT EXISTS idx_machine_activity_machine_time
      ON machine_activity_sessions(machine_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_machine_activity_open
      ON machine_activity_sessions(machine_id, ended_at);

    CREATE TABLE IF NOT EXISTS machine_telemetry_samples (
      id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL,
      source TEXT DEFAULT 'mqtt',
      sampled_at DATETIME NOT NULL,
      status TEXT NOT NULL,
      task_name TEXT,
      print_file TEXT,
      current_stage TEXT,
      progress REAL,
      remaining_time REAL,
      nozzle_temp REAL,
      nozzle_target_temp REAL,
      bed_temp REAL,
      bed_target_temp REAL,
      chamber_temp REAL,
      layer_current INTEGER,
      layer_total INTEGER,
      speed_level INTEGER,
      wifi_signal REAL,
      alert_count INTEGER DEFAULT 0,
      current_tray INTEGER,
      target_tray INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (machine_id) REFERENCES machines(id)
    );
    CREATE INDEX IF NOT EXISTS idx_machine_telemetry_machine_time
      ON machine_telemetry_samples(machine_id, sampled_at);
    CREATE INDEX IF NOT EXISTS idx_machine_telemetry_time
      ON machine_telemetry_samples(sampled_at);

    CREATE TABLE IF NOT EXISTS machine_issue_events (
      id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL,
      issue_status TEXT NOT NULL,
      resolved_status TEXT,
      source TEXT DEFAULT 'mqtt',
      task_name TEXT,
      print_file TEXT,
      issue_code TEXT,
      issue_message TEXT,
      feishu_notify_after_at DATETIME,
      feishu_notified_at DATETIME,
      started_at DATETIME NOT NULL,
      ended_at DATETIME,
      duration_minutes REAL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (machine_id) REFERENCES machines(id)
    );
    CREATE INDEX IF NOT EXISTS idx_machine_issue_machine_time
      ON machine_issue_events(machine_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_machine_issue_open
      ON machine_issue_events(machine_id, ended_at);

    -- 系统配置（Beehive等集成配置）
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- 排产计划表
    CREATE TABLE IF NOT EXISTS production_plans (
      id TEXT PRIMARY KEY,
      plan_no TEXT UNIQUE NOT NULL,
      order_id TEXT NOT NULL,
      order_item_id TEXT,
      machine_id TEXT,
      operator_id TEXT,
      material TEXT,
      color TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      planned_start DATETIME,
      planned_end DATETIME,
      actual_start DATETIME,
      actual_end DATETIME,
      print_duration REAL,
      status TEXT DEFAULT 'pending',
      priority INTEGER DEFAULT 5,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (order_id) REFERENCES orders(id),
      FOREIGN KEY (order_item_id) REFERENCES order_items(id),
      FOREIGN KEY (machine_id) REFERENCES machines(id),
      FOREIGN KEY (operator_id) REFERENCES users(id)
    );

    -- 操作日志表
    CREATE TABLE IF NOT EXISTS operation_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      target_id TEXT,
      detail TEXT,
      ip TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- ===== 库存模块 =====

    -- 库存物品主表（统一管理四类：产品/配件/耗材/物料）
    CREATE TABLE IF NOT EXISTS inventory_items (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'material',
      -- type: product(成品库存) | component(配件) | consumable(耗材) | material(物料)
      category TEXT,
      unit TEXT DEFAULT 'pcs',
      spec TEXT,
      brand TEXT,
      supplier TEXT,
      cost_price REAL DEFAULT 0,
      quantity REAL DEFAULT 0,
      min_quantity REAL DEFAULT 0,
      max_quantity REAL DEFAULT 0,
      location TEXT,
      product_id TEXT,         -- type=product 时关联产品表
      -- 耗材专属字段
      material TEXT,
      color TEXT,
      weight_per_unit REAL,    -- 每卷/每瓶净重(g)
      notes TEXT,
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    -- 产品配件清单 BOM（产品 → 所需配件）
    CREATE TABLE IF NOT EXISTS product_bom (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      component_id TEXT NOT NULL,
      quantity_per_unit REAL NOT NULL DEFAULT 1,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (component_id) REFERENCES inventory_items(id)
    );

    -- 库存出入库流水
    CREATE TABLE IF NOT EXISTS inventory_transactions (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      type TEXT NOT NULL,
      -- type: in(入库) | out(出库) | adjust(盘点调整) | return(退货)
      quantity REAL NOT NULL,
      before_qty REAL NOT NULL DEFAULT 0,
      after_qty REAL NOT NULL DEFAULT 0,
      ref_type TEXT,
      -- ref_type: purchase(采购) | production(生产消耗) | order(订单出库) | manual(手动)
      ref_id TEXT,
      ref_no TEXT,
      unit_cost REAL DEFAULT 0,
      total_cost REAL DEFAULT 0,
      operator_id TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (item_id) REFERENCES inventory_items(id),
      FOREIGN KEY (operator_id) REFERENCES users(id)
    );

    -- 采购单
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      po_no TEXT UNIQUE NOT NULL,
      supplier TEXT,
      status TEXT DEFAULT 'draft',
      -- draft(草稿) | submitted(已提交) | partial(部分到货) | received(已到货) | cancelled(已取消)
      total_amount REAL DEFAULT 0,
      expected_date DATE,
      actual_date DATE,
      notes TEXT,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id)
    );

    -- 采购单明细
    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id TEXT PRIMARY KEY,
      po_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_cost REAL DEFAULT 0,
      total_cost REAL DEFAULT 0,
      received_qty REAL DEFAULT 0,
      notes TEXT,
      FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
      FOREIGN KEY (item_id) REFERENCES inventory_items(id)
    );

    -- 生产任务中心
    CREATE TABLE IF NOT EXISTS production_tasks (
      id TEXT PRIMARY KEY,
      order_id TEXT,
      order_item_id TEXT,
      product_id TEXT,
      product_name TEXT,
      model_file_id TEXT,
      quantity INTEGER DEFAULT 1,
      machine_id TEXT,
      status TEXT DEFAULT 'pending',
      priority INTEGER DEFAULT 5,
      due_date DATE,
      estimated_minutes INTEGER,
      actual_minutes INTEGER,
      color_config TEXT,
      notes TEXT,
      created_by TEXT,
      assigned_by TEXT,
      started_at DATETIME,
      completed_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (order_id) REFERENCES orders(id),
      FOREIGN KEY (machine_id) REFERENCES machines(id),
      FOREIGN KEY (model_file_id) REFERENCES model_files(id)
    );
  `);

  // 插入默认管理员
  const adminExists = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
  if (!adminExists) {
    const { v4: uuidv4 } = require('uuid');
    const hash = bcrypt.hashSync('admin123', 10);
    db.prepare(`INSERT INTO users (id, username, password, name, role) VALUES (?, ?, ?, ?, ?)`)
      .run(uuidv4(), 'admin', hash, '系统管理员', 'admin');

    // 插入示例库存物品
    const insertItem = db.prepare(`
      INSERT INTO inventory_items (id, code, name, type, category, unit, spec, brand, supplier, cost_price, quantity, min_quantity, max_quantity, location, material, color, weight_per_unit, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const sampleItems = [
      // 耗材
      [uuidv4(),'CSM-001','PLA白色1kg','consumable','FDM耗材','卷','1.75mm','Bambu Lab','bambulab.com',85,12,3,30,'A区耗材架','PLA','白色',1000,''],
      [uuidv4(),'CSM-002','PLA黑色1kg','consumable','FDM耗材','卷','1.75mm','Bambu Lab','bambulab.com',85,8,3,30,'A区耗材架','PLA','黑色',1000,''],
      [uuidv4(),'CSM-003','ABS灰色1kg','consumable','FDM耗材','卷','1.75mm','Polymaker','polymaker.com',90,5,2,20,'A区耗材架','ABS','灰色',1000,''],
      [uuidv4(),'CSM-004','光固化树脂-透明500g','consumable','SLA耗材','瓶','405nm','Elegoo','elegoo.com',120,6,2,20,'B区耗材柜','Resin','透明',500,''],
      [uuidv4(),'CSM-005','尼龙粉末PA12 5kg','consumable','SLS耗材','袋','PA12','Farsoon','farsoon.com',800,2,1,10,'C区粉末仓','Nylon','本白',5000,''],
      // 物料
      [uuidv4(),'MAT-001','快递盒 小号(20x15x10)','material','快递包装','个',null,null,'包装供应商',1.2,200,50,500,'仓库D区',null,null,null,''],
      [uuidv4(),'MAT-002','快递盒 中号(30x25x15)','material','快递包装','个',null,null,'包装供应商',1.8,150,50,400,'仓库D区',null,null,null,''],
      [uuidv4(),'MAT-003','快递盒 大号(40x35x25)','material','快递包装','个',null,null,'包装供应商',2.5,80,30,200,'仓库D区',null,null,null,''],
      [uuidv4(),'MAT-004','气泡袋 A4','material','防护材料','个',null,null,'包装供应商',0.3,500,100,1000,'仓库D区',null,null,null,''],
      [uuidv4(),'MAT-005','打印标签纸','material','耗品','包','100张/包',null,'办公用品',15,10,2,30,'办公室',null,null,null,''],
      // 配件
      [uuidv4(),'COM-001','M3螺丝 x50','component','紧固件','袋','M3x8mm',null,'五金供应商',5,20,5,50,'零件柜',null,null,null,''],
      [uuidv4(),'COM-002','热熔嵌件 M4','component','紧固件','个','M4','',  '五金供应商',0.8,100,20,200,'零件柜',null,null,null,''],
    ];
    sampleItems.forEach(item => insertItem.run(...item));
  }

  cleanupDemoMachines();
  migrateDB();

  console.log('✅ 数据库初始化完成');
}

initDB();
module.exports = db;
