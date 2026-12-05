import type { DbAdapter, DbEngine } from './types.ts';

export const SCHEMA_VERSION = 11;

export const MODULES: Array<[string, string]> = [
  ['dashboard', 'نظرة عامة'],
  ['timesheet', 'ورقة الحضور والأعذار'],
  ['employees', 'إدارة الموظفين'],
  ['depts_statuses', 'الأقسام وصفات العمل'],
  ['shifts', 'الدوام والمناوبات'],
  ['excuse_codes', 'أنواع الإجازات والأعذار'],
  ['leave_requests', 'طلبات الإجازة'],
  ['leaves', 'الإجازات والعطل'],
  ['devices', 'أجهزة البصمة'],
  ['reports', 'التقارير والكشوفات'],
  ['notifications', 'الملاحظات والإشعارات'],
  ['users_logs', 'المستخدمون وسجل العمليات'],
  ['roles', 'الأدوار والصلاحيات'],
  ['database', 'قاعدة البيانات والمزامنة'],
  ['integrations', 'واجهة الربط البرمجي (API)'],
  ['settings', 'إعدادات التطبيق'],
];

const SQLITE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT,
  name TEXT NOT NULL,
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dept_id INTEGER NOT NULL,
  code TEXT,
  name TEXT NOT NULL,
  sync_uid TEXT,
  updated_at TEXT,
  UNIQUE(dept_id, name)
);
CREATE TABLE IF NOT EXISTS employment_statuses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  pay_rule TEXT DEFAULT 'monthly',
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  shift_type TEXT DEFAULT 'Normal',
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  grace_mins INTEGER DEFAULT 15,
  ot_after_mins INTEGER DEFAULT 30,
  is_rotating INTEGER DEFAULT 0,
  rot_on INTEGER DEFAULT 2,
  rot_off INTEGER DEFAULT 2,
  rot_teams INTEGER DEFAULT 4,
  rot_anchor TEXT,
  rot_absent_days INTEGER DEFAULT 4,
  rot_tol INTEGER DEFAULT 30,
  rot_cps TEXT,
  apply_holidays INTEGER DEFAULT 1,
  punch_before INTEGER DEFAULT 30,
  miss_policy TEXT DEFAULT 'flag',
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS shift_days (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shift_id INTEGER NOT NULL,
  day_of_week INTEGER NOT NULL,
  is_working INTEGER DEFAULT 1,
  sync_uid TEXT,
  updated_at TEXT,
  UNIQUE(shift_id, day_of_week)
);
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enroll_id TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  dept_id INTEGER,
  status_id INTEGER,
  shift_id INTEGER,
  pay_type TEXT DEFAULT 'monthly',
  salary REAL DEFAULT 750000,
  section_id INTEGER,
  rot_team INTEGER DEFAULT 1,
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS excuse_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT,
  name TEXT NOT NULL,
  is_paid INTEGER DEFAULT 1,
  clear_late INTEGER DEFAULT 1,
  clear_absent INTEGER DEFAULT 1,
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS attendance_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  emp_id INTEGER NOT NULL,
  att_date TEXT NOT NULL,
  time_in TEXT,
  time_out TEXT,
  late_mins INTEGER DEFAULT 0,
  ot_mins INTEGER DEFAULT 0,
  excuse_code_id INTEGER,
  notes TEXT,
  sync_uid TEXT,
  updated_at TEXT,
  UNIQUE(emp_id, att_date)
);
CREATE TABLE IF NOT EXISTS leaves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  emp_id INTEGER NOT NULL,
  excuse_code_id INTEGER NOT NULL,
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  reason TEXT,
  status TEXT DEFAULT 'Pending',
  requested_by TEXT,
  requested_at TEXT,
  decided_by TEXT,
  decided_at TEXT,
  order_no TEXT,
  order_date TEXT,
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  hol_date TEXT NOT NULL,
  source TEXT DEFAULT 'manual',
  is_fixed INTEGER DEFAULT 0,
  approved INTEGER DEFAULT 1,
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  model TEXT,
  ip_address TEXT,
  port INTEGER DEFAULT 4370,
  location TEXT,
  status TEXT DEFAULT 'Online',
  last_sync TEXT,
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS device_punches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id INTEGER NOT NULL,
  enroll_id TEXT NOT NULL,
  punch_time TEXT NOT NULL,
  sync_uid TEXT,
  updated_at TEXT,
  UNIQUE(device_id, enroll_id, punch_time)
);
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  description TEXT,
  perms TEXT NOT NULL DEFAULT '{}',
  is_admin INTEGER DEFAULT 0,
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS system_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT DEFAULT 'Admin',
  can_add INTEGER DEFAULT 1,
  can_edit INTEGER DEFAULT 1,
  can_delete INTEGER DEFAULT 1,
  is_active INTEGER DEFAULT 1,
  dept_id INTEGER,
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS login_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  login_at TEXT NOT NULL,
  logout_at TEXT,
  agent TEXT
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT,
  body TEXT NOT NULL,
  color TEXT DEFAULT 'yellow',
  pinned INTEGER DEFAULT 0,
  created_by TEXT,
  created_at TEXT,
  sync_uid TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT,
  level TEXT DEFAULT 'info',
  tab TEXT,
  nkey TEXT UNIQUE,
  is_read INTEGER DEFAULT 0,
  created_at TEXT,
  for_dept INTEGER
);
CREATE TABLE IF NOT EXISTS user_operation_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  username TEXT NOT NULL,
  op_type TEXT NOT NULL,
  module TEXT NOT NULL,
  details TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS sync_peers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  server_type TEXT DEFAULT 'vps',
  base_url TEXT NOT NULL UNIQUE,
  sync_secret TEXT NOT NULL,
  auto_sync INTEGER DEFAULT 1,
  interval_sec INTEGER DEFAULT 60,
  status TEXT DEFAULT 'unknown',
  last_sync_at TEXT,
  last_remote_seq INTEGER DEFAULT 0,
  last_pushed_seq INTEGER DEFAULT 0,
  last_error TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS sync_changelog (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  record_uid TEXT NOT NULL,
  operation TEXT NOT NULL,
  payload TEXT NOT NULL,
  origin_node TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL DEFAULT 'read',
  is_active INTEGER DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  expires_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_att_date ON attendance_logs(att_date);
CREATE INDEX IF NOT EXISTS ix_att_emp_date ON attendance_logs(emp_id, att_date);
CREATE INDEX IF NOT EXISTS ix_hol_date ON holidays(hol_date);
CREATE INDEX IF NOT EXISTS ix_emp_dept ON employees(dept_id);
CREATE INDEX IF NOT EXISTS ix_log_type ON user_operation_logs(op_type);
CREATE INDEX IF NOT EXISTS ix_punch_emp ON device_punches(enroll_id, punch_time);
CREATE INDEX IF NOT EXISTS ix_punch_time ON device_punches(punch_time);
CREATE INDEX IF NOT EXISTS ix_leaves_emp ON leaves(emp_id, status);
CREATE INDEX IF NOT EXISTS ix_notif_read ON notifications(is_read, for_dept);
CREATE INDEX IF NOT EXISTS ix_sec_dept ON sections(dept_id);
CREATE INDEX IF NOT EXISTS ix_sess_user ON login_sessions(username);
CREATE INDEX IF NOT EXISTS ix_sync_log ON sync_changelog(id, table_name);
CREATE INDEX IF NOT EXISTS ix_sync_node_id ON sync_changelog(origin_node, id);
`;

const MYSQL_TABLES_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS departments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(64),
    name VARCHAR(255) NOT NULL,
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sections (
    id INT AUTO_INCREMENT PRIMARY KEY,
    dept_id INT NOT NULL,
    code VARCHAR(64),
    name VARCHAR(255) NOT NULL,
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40),
    UNIQUE KEY uq_sec_dept_name (dept_id, name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS employment_statuses (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    pay_rule VARCHAR(32) DEFAULT 'monthly',
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS shifts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    shift_type VARCHAR(32) DEFAULT 'Normal',
    start_time VARCHAR(16) NOT NULL,
    end_time VARCHAR(16) NOT NULL,
    grace_mins INT DEFAULT 15,
    ot_after_mins INT DEFAULT 30,
    is_rotating TINYINT DEFAULT 0,
    rot_on INT DEFAULT 2,
    rot_off INT DEFAULT 2,
    rot_teams INT DEFAULT 4,
    rot_anchor VARCHAR(20),
    rot_absent_days INT DEFAULT 4,
    rot_tol INT DEFAULT 30,
    rot_cps TEXT,
    apply_holidays TINYINT DEFAULT 1,
    punch_before INT DEFAULT 30,
    miss_policy VARCHAR(32) DEFAULT 'flag',
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS shift_days (
    id INT AUTO_INCREMENT PRIMARY KEY,
    shift_id INT NOT NULL,
    day_of_week TINYINT NOT NULL,
    is_working TINYINT DEFAULT 1,
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40),
    UNIQUE KEY uq_shift_day (shift_id, day_of_week)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS employees (
    id INT AUTO_INCREMENT PRIMARY KEY,
    enroll_id VARCHAR(64) NOT NULL UNIQUE,
    full_name VARCHAR(255) NOT NULL,
    dept_id INT,
    status_id INT,
    shift_id INT,
    pay_type VARCHAR(32) DEFAULT 'monthly',
    salary DOUBLE DEFAULT 750000,
    section_id INT,
    rot_team INT DEFAULT 1,
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40),
    INDEX ix_emp_dept (dept_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS excuse_codes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(64),
    name VARCHAR(255) NOT NULL,
    is_paid TINYINT DEFAULT 1,
    clear_late TINYINT DEFAULT 1,
    clear_absent TINYINT DEFAULT 1,
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS attendance_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    emp_id INT NOT NULL,
    att_date VARCHAR(20) NOT NULL,
    time_in VARCHAR(20),
    time_out VARCHAR(20),
    late_mins INT DEFAULT 0,
    ot_mins INT DEFAULT 0,
    excuse_code_id INT,
    notes TEXT,
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40),
    UNIQUE KEY uq_emp_date (emp_id, att_date),
    INDEX ix_att_date (att_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS leaves (
    id INT AUTO_INCREMENT PRIMARY KEY,
    emp_id INT NOT NULL,
    excuse_code_id INT NOT NULL,
    date_from VARCHAR(20) NOT NULL,
    date_to VARCHAR(20) NOT NULL,
    reason TEXT,
    status VARCHAR(32) DEFAULT 'Pending',
    requested_by VARCHAR(128),
    requested_at VARCHAR(40),
    decided_by VARCHAR(128),
    decided_at VARCHAR(40),
    order_no VARCHAR(64),
    order_date VARCHAR(20),
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40),
    INDEX ix_leaves_emp (emp_id, status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS holidays (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    hol_date VARCHAR(20) NOT NULL,
    source VARCHAR(32) DEFAULT 'manual',
    is_fixed TINYINT DEFAULT 0,
    approved TINYINT DEFAULT 1,
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40),
    INDEX ix_hol_date (hol_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS devices (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    model VARCHAR(128),
    ip_address VARCHAR(128),
    port INT DEFAULT 4370,
    location VARCHAR(255),
    status VARCHAR(32) DEFAULT 'Online',
    last_sync VARCHAR(40),
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS device_punches (
    id INT AUTO_INCREMENT PRIMARY KEY,
    device_id INT NOT NULL,
    enroll_id VARCHAR(64) NOT NULL,
    punch_time VARCHAR(40) NOT NULL,
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40),
    UNIQUE KEY uq_dev_punch (device_id, enroll_id, punch_time),
    INDEX ix_punch_emp (enroll_id, punch_time),
    INDEX ix_punch_time (punch_time)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS roles (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(128) NOT NULL UNIQUE,
    description TEXT,
    perms TEXT NOT NULL,
    is_admin TINYINT DEFAULT 0,
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS system_users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(128) NOT NULL UNIQUE,
    password VARCHAR(255) NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    role VARCHAR(128) DEFAULT 'Admin',
    can_add TINYINT DEFAULT 1,
    can_edit TINYINT DEFAULT 1,
    can_delete TINYINT DEFAULT 1,
    is_active TINYINT DEFAULT 1,
    dept_id INT,
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS login_sessions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(128) NOT NULL,
    login_at VARCHAR(40) NOT NULL,
    logout_at VARCHAR(40),
    agent VARCHAR(255),
    INDEX ix_sess_user (username)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS notes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(255),
    body TEXT NOT NULL,
    color VARCHAR(32) DEFAULT 'yellow',
    pinned TINYINT DEFAULT 0,
    created_by VARCHAR(128),
    created_at VARCHAR(40),
    sync_uid VARCHAR(128),
    updated_at VARCHAR(40)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    body TEXT,
    level VARCHAR(32) DEFAULT 'info',
    tab VARCHAR(64),
    nkey VARCHAR(128) UNIQUE,
    is_read TINYINT DEFAULT 0,
    created_at VARCHAR(40),
    for_dept INT,
    INDEX ix_notif_read (is_read, for_dept)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS user_operation_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    \`timestamp\` VARCHAR(40) NOT NULL,
    username VARCHAR(128) NOT NULL,
    op_type VARCHAR(32) NOT NULL,
    module VARCHAR(128) NOT NULL,
    details TEXT NOT NULL,
    INDEX ix_log_type (op_type)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    \`key\` VARCHAR(128) PRIMARY KEY,
    \`value\` MEDIUMTEXT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sync_peers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    server_type VARCHAR(32) DEFAULT 'vps',
    base_url VARCHAR(512) NOT NULL UNIQUE,
    sync_secret VARCHAR(255) NOT NULL,
    auto_sync TINYINT DEFAULT 1,
    interval_sec INT DEFAULT 60,
    status VARCHAR(32) DEFAULT 'unknown',
    last_sync_at VARCHAR(40),
    last_remote_seq INT DEFAULT 0,
    last_pushed_seq INT DEFAULT 0,
    last_error TEXT,
    created_at VARCHAR(40)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sync_changelog (
    id INT AUTO_INCREMENT PRIMARY KEY,
    table_name VARCHAR(64) NOT NULL,
    record_uid VARCHAR(128) NOT NULL,
    operation VARCHAR(16) NOT NULL,
    payload MEDIUMTEXT NOT NULL,
    origin_node VARCHAR(128) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    INDEX ix_sync_log (id, table_name),
    INDEX ix_sync_node_id (origin_node, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS api_keys (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    key_prefix VARCHAR(32) NOT NULL,
    key_hash VARCHAR(128) NOT NULL UNIQUE,
    scopes VARCHAR(128) NOT NULL DEFAULT 'read',
    is_active TINYINT DEFAULT 1,
    created_by VARCHAR(128),
    created_at VARCHAR(40) NOT NULL,
    last_used_at VARCHAR(40),
    expires_at VARCHAR(40)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

const EXTRA_SQLITE_MIGRATIONS: Array<[string, string, string]> = [
  ['employees', 'section_id', 'INTEGER'],
  ['employees', 'rot_team', 'INTEGER DEFAULT 1'],
  ['employees', 'sync_uid', 'TEXT'],
  ['employees', 'updated_at', 'TEXT'],
  ['departments', 'sync_uid', 'TEXT'],
  ['departments', 'updated_at', 'TEXT'],
  ['sections', 'sync_uid', 'TEXT'],
  ['sections', 'updated_at', 'TEXT'],
  ['employment_statuses', 'sync_uid', 'TEXT'],
  ['employment_statuses', 'updated_at', 'TEXT'],
  ['shifts', 'is_rotating', 'INTEGER DEFAULT 0'],
  ['shifts', 'rot_on', 'INTEGER DEFAULT 2'],
  ['shifts', 'rot_off', 'INTEGER DEFAULT 2'],
  ['shifts', 'rot_teams', 'INTEGER DEFAULT 4'],
  ['shifts', 'rot_anchor', 'TEXT'],
  ['shifts', 'rot_absent_days', 'INTEGER DEFAULT 4'],
  ['shifts', 'rot_tol', 'INTEGER DEFAULT 30'],
  ['shifts', 'rot_cps', 'TEXT'],
  ['shifts', 'apply_holidays', 'INTEGER DEFAULT 1'],
  ['shifts', 'punch_before', 'INTEGER DEFAULT 30'],
  ['shifts', 'miss_policy', "TEXT DEFAULT 'flag'"],
  ['shifts', 'sync_uid', 'TEXT'],
  ['shifts', 'updated_at', 'TEXT'],
  ['shift_days', 'sync_uid', 'TEXT'],
  ['shift_days', 'updated_at', 'TEXT'],
  ['excuse_codes', 'sync_uid', 'TEXT'],
  ['excuse_codes', 'updated_at', 'TEXT'],
  ['attendance_logs', 'sync_uid', 'TEXT'],
  ['attendance_logs', 'updated_at', 'TEXT'],
  ['leaves', 'requested_by', 'TEXT'],
  ['leaves', 'requested_at', 'TEXT'],
  ['leaves', 'decided_by', 'TEXT'],
  ['leaves', 'decided_at', 'TEXT'],
  ['leaves', 'order_no', 'TEXT'],
  ['leaves', 'order_date', 'TEXT'],
  ['leaves', 'sync_uid', 'TEXT'],
  ['leaves', 'updated_at', 'TEXT'],
  ['holidays', 'source', "TEXT DEFAULT 'manual'"],
  ['holidays', 'is_fixed', 'INTEGER DEFAULT 0'],
  ['holidays', 'approved', 'INTEGER DEFAULT 1'],
  ['holidays', 'sync_uid', 'TEXT'],
  ['holidays', 'updated_at', 'TEXT'],
  ['devices', 'last_sync', 'TEXT'],
  ['devices', 'sync_uid', 'TEXT'],
  ['devices', 'updated_at', 'TEXT'],
  ['device_punches', 'sync_uid', 'TEXT'],
  ['device_punches', 'updated_at', 'TEXT'],
  ['system_users', 'dept_id', 'INTEGER'],
  ['system_users', 'sync_uid', 'TEXT'],
  ['system_users', 'updated_at', 'TEXT'],
  ['roles', 'sync_uid', 'TEXT'],
  ['roles', 'updated_at', 'TEXT'],
  ['notes', 'sync_uid', 'TEXT'],
  ['notes', 'updated_at', 'TEXT'],
  ['notifications', 'for_dept', 'INTEGER'],
  ['sync_peers', 'last_pushed_seq', 'INTEGER DEFAULT 0'],
];

const EXTRA_MYSQL_MIGRATIONS: Array<[string, string, string]> = [
  ['employees', 'section_id', 'INT'],
  ['employees', 'rot_team', 'INT DEFAULT 1'],
  ['employees', 'sync_uid', 'VARCHAR(128)'],
  ['employees', 'updated_at', 'VARCHAR(40)'],
  ['departments', 'sync_uid', 'VARCHAR(128)'],
  ['departments', 'updated_at', 'VARCHAR(40)'],
  ['sections', 'sync_uid', 'VARCHAR(128)'],
  ['sections', 'updated_at', 'VARCHAR(40)'],
  ['employment_statuses', 'sync_uid', 'VARCHAR(128)'],
  ['employment_statuses', 'updated_at', 'VARCHAR(40)'],
  ['shifts', 'is_rotating', 'TINYINT DEFAULT 0'],
  ['shifts', 'rot_on', 'INT DEFAULT 2'],
  ['shifts', 'rot_off', 'INT DEFAULT 2'],
  ['shifts', 'rot_teams', 'INT DEFAULT 4'],
  ['shifts', 'rot_anchor', 'VARCHAR(20)'],
  ['shifts', 'rot_absent_days', 'INT DEFAULT 4'],
  ['shifts', 'rot_tol', 'INT DEFAULT 30'],
  ['shifts', 'rot_cps', 'TEXT'],
  ['shifts', 'apply_holidays', 'TINYINT DEFAULT 1'],
  ['shifts', 'punch_before', 'INT DEFAULT 30'],
  ['shifts', 'miss_policy', "VARCHAR(32) DEFAULT 'flag'"],
  ['shifts', 'sync_uid', 'VARCHAR(128)'],
  ['shifts', 'updated_at', 'VARCHAR(40)'],
  ['shift_days', 'sync_uid', 'VARCHAR(128)'],
  ['shift_days', 'updated_at', 'VARCHAR(40)'],
  ['excuse_codes', 'sync_uid', 'VARCHAR(128)'],
  ['excuse_codes', 'updated_at', 'VARCHAR(40)'],
  ['attendance_logs', 'sync_uid', 'VARCHAR(128)'],
  ['attendance_logs', 'updated_at', 'VARCHAR(40)'],
  ['leaves', 'requested_by', 'VARCHAR(128)'],
  ['leaves', 'requested_at', 'VARCHAR(40)'],
  ['leaves', 'decided_by', 'VARCHAR(128)'],
  ['leaves', 'decided_at', 'VARCHAR(40)'],
  ['leaves', 'order_no', 'VARCHAR(64)'],
  ['leaves', 'order_date', 'VARCHAR(20)'],
  ['leaves', 'sync_uid', 'VARCHAR(128)'],
  ['leaves', 'updated_at', 'VARCHAR(40)'],
  ['holidays', 'source', "VARCHAR(32) DEFAULT 'manual'"],
  ['holidays', 'is_fixed', 'TINYINT DEFAULT 0'],
  ['holidays', 'approved', 'TINYINT DEFAULT 1'],
  ['holidays', 'sync_uid', 'VARCHAR(128)'],
  ['holidays', 'updated_at', 'VARCHAR(40)'],
  ['devices', 'last_sync', 'VARCHAR(40)'],
  ['devices', 'sync_uid', 'VARCHAR(128)'],
  ['devices', 'updated_at', 'VARCHAR(40)'],
  ['device_punches', 'sync_uid', 'VARCHAR(128)'],
  ['device_punches', 'updated_at', 'VARCHAR(40)'],
  ['system_users', 'dept_id', 'INT'],
  ['system_users', 'sync_uid', 'VARCHAR(128)'],
  ['system_users', 'updated_at', 'VARCHAR(40)'],
  ['roles', 'sync_uid', 'VARCHAR(128)'],
  ['roles', 'updated_at', 'VARCHAR(40)'],
  ['notes', 'sync_uid', 'VARCHAR(128)'],
  ['notes', 'updated_at', 'VARCHAR(40)'],
  ['notifications', 'for_dept', 'INT'],
  ['sync_peers', 'last_pushed_seq', 'INT DEFAULT 0'],
];

async function hasColumn(adapter: DbAdapter, table: string, col: string): Promise<boolean> {
  if (adapter.engine === 'sqlite') {
    const rows = await adapter.queryAll<{ name: string }>(`PRAGMA table_info(${table})`);
    return rows.some((r) => r.name === col);
  }
  const rows = await adapter.queryAll<{ Field: string }>(`SHOW COLUMNS FROM \`${table}\` LIKE ?`, [col]);
  return rows.length > 0;
}

export async function ensureDatabaseSchema(adapter: DbAdapter): Promise<void> {
  if (adapter.engine === 'sqlite') {
    await adapter.execScript(SQLITE_TABLES_SQL);
    for (const [table, col, def] of EXTRA_SQLITE_MIGRATIONS) {
      if (!(await hasColumn(adapter, table, col))) {
        await adapter.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
      }
    }
    await adapter.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  } else {
    for (const stmt of MYSQL_TABLES_STATEMENTS) {
      await adapter.run(stmt);
    }
    for (const [table, col, def] of EXTRA_MYSQL_MIGRATIONS) {
      if (!(await hasColumn(adapter, table, col))) {
        await adapter.run(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${def}`);
      }
    }
  }

  // Ensure Admin role exists
  await adapter.run(
    adapter.engine === 'sqlite'
      ? `INSERT OR IGNORE INTO roles (name, description, perms, is_admin) VALUES (?, ?, ?, 1)`
      : `INSERT IGNORE INTO roles (name, description, perms, is_admin) VALUES (?, ?, ?, 1)`,
    ['Admin', 'مدير النظام — صلاحيات كاملة', '{}']
  );

  // Seed default baseline roles if none other exist
  const deptRole = await adapter.queryOne(`SELECT id FROM roles WHERE name = ?`, ['مسؤول قسم']);
  if (!deptRole) {
    const deptPerms = {
      dashboard: { view: 1 },
      timesheet: { view: 1, export: 1 },
      employees: { view: 1 },
      reports: { view: 1, export: 1 },
      leave_requests: { view: 1, add: 1, export: 1 },
      notifications: { view: 1 },
    };
    await adapter.run(
      `INSERT INTO roles (name, description, perms, is_admin) VALUES (?, ?, ?, 0)`,
      ['مسؤول قسم', 'يرى موظفي قسمه وبصماتهم ويقدّم طلبات الإجازة للموافقة', JSON.stringify(deptPerms)]
    );
  }

  // Seed default excuse codes & employment statuses only if database is brand new (0 excuse codes & 0 statuses)
  const ecCount = await adapter.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM excuse_codes`);
  if (!ecCount || Number(ecCount.c) === 0) {
    const defaults = [
      ['AL', 'إجازة اعتيادية', 1, 1, 1],
      ['SL', 'إجازة مرضية', 1, 1, 1],
      ['UL', 'إجازة بدون راتب', 0, 1, 1],
      ['OB', 'مهمة عمل / إيفاد', 1, 1, 1],
      ['EL', 'زمنية / إجازة طارئة', 1, 1, 0],
    ];
    for (const [code, name, paid, cl, ca] of defaults) {
      await adapter.run(
        `INSERT INTO excuse_codes (code, name, is_paid, clear_late, clear_absent) VALUES (?,?,?,?,?)`,
        [code, name, paid, cl, ca]
      );
    }
  }

  const stCount = await adapter.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM employment_statuses`);
  if (!stCount || Number(stCount.c) === 0) {
    const statuses = [
      ['ملاك دائم', 'monthly'],
      ['عقد شهري', 'monthly'],
      ['أجر يومي', 'daily'],
      ['نظام الساعات', 'hourly'],
    ];
    for (const [name, rule] of statuses) {
      await adapter.run(`INSERT INTO employment_statuses (name, pay_rule) VALUES (?,?)`, [name, rule]);
    }
  }
}

export function sqlQuoteCol(engine: DbEngine, col: string): string {
  return engine === 'mysql' ? `\`${col}\`` : col;
}

export function sqlInsertIgnore(engine: DbEngine, table: string, cols: string[]): string {
  const quotedCols = cols.map((c) => sqlQuoteCol(engine, c)).join(', ');
  const placeholders = cols.map(() => '?').join(', ');
  if (engine === 'sqlite') {
    return `INSERT OR IGNORE INTO ${table} (${quotedCols}) VALUES (${placeholders})`;
  }
  return `INSERT IGNORE INTO \`${table}\` (${quotedCols}) VALUES (${placeholders})`;
}

export function sqlUpsertSetting(engine: DbEngine): string {
  if (engine === 'sqlite') {
    return `INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)`;
  }
  return `INSERT INTO app_settings (\`key\`, \`value\`) VALUES (?, ?) ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`)`;
}
