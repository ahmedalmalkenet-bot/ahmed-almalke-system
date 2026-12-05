import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import initSqlJs, { type SqlJsDatabase, type SqlJsStatic } from 'sql.js';
import mysql from 'mysql2/promise';
import { decryptSecret, encryptBackupBuffer, decryptBackupBuffer, encryptSecret } from './cryptoUtil.ts';
import { ensureDatabaseSchema, SCHEMA_VERSION, sqlQuoteCol } from './schema.ts';
import type { DbAdapter, DbProfile, DbRegistry, MysqlConnectionConfig, ServerLocationType } from './types.ts';

const DATA_DIR = process.env.TCMS_DATA_DIR
  ? path.resolve(process.env.TCMS_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const DBS_DIR = path.join(DATA_DIR, 'dbs');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const REGISTRY_FILE = path.join(DATA_DIR, 'registry.json');

export function getDataDir(): string {
  return DATA_DIR;
}

let SQL_ENGINE: SqlJsStatic | null = null;
let activeAdapter: DbAdapter | null = null;
let registryCache: DbRegistry | null = null;

function ensureDirs(): void {
  [DATA_DIR, DBS_DIR, BACKUPS_DIR].forEach((dir) => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  });
}

function resolveSafeSqlitePath(fileName: string): string {
  const clean = fileName.replace(/[^a-zA-Z0-9._-]/g, '');
  if (!clean || !clean.endsWith('.sqlite')) {
    throw new Error('اسم ملف قاعدة البيانات غير صالح');
  }
  const resolved = path.resolve(DBS_DIR, clean);
  if (!resolved.startsWith(DBS_DIR + path.sep)) {
    throw new Error('مسار ملف قاعدة البيانات خارج النطاق المسموح');
  }
  return resolved;
}

export function resolveSafeBackupPath(fileName: string): string {
  const clean = path.basename(fileName);
  if (!clean || clean !== fileName || /[^a-zA-Z0-9._-]/.test(clean)) {
    throw new Error('اسم ملف النسخة الاحتياطية غير صالح');
  }
  const resolved = path.resolve(BACKUPS_DIR, clean);
  if (!resolved.startsWith(BACKUPS_DIR + path.sep)) {
    throw new Error('مسار النسخة الاحتياطية خارج النطاق المسموح');
  }
  return resolved;
}

async function getSqlJs(): Promise<SqlJsStatic> {
  if (SQL_ENGINE) return SQL_ENGINE;
  const wasmDir = path.resolve(process.cwd(), 'node_modules/sql.js/dist');
  SQL_ENGINE = await initSqlJs({
    locateFile: (file: string) => path.join(wasmDir, file),
  });
  return SQL_ENGINE;
}

export function getRegistry(): DbRegistry {
  ensureDirs();
  if (registryCache) return registryCache;
  if (fs.existsSync(REGISTRY_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')) as DbRegistry;
      if (parsed && Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
        registryCache = parsed;
        return parsed;
      }
    } catch {
      // fall through to recreate default registry
    }
  }
  const defaultNode =
    process.env.TCMS_NODE_ID?.trim() || `node-${crypto.randomBytes(4).toString('hex')}`;
  const def: DbRegistry = {
    nodeId: defaultNode,
    activeDbId: 'main',
    autoSyncIntervalSec: 60,
    profiles: [
      {
        id: 'main',
        name: 'القاعدة الرئيسية (SQLite محلي)',
        engine: 'sqlite',
        locationType: 'local',
        sqliteFile: 'main.sqlite',
        createdAt: new Date().toISOString(),
        notes: 'قاعدة البيانات الافتراضية على هذا الخادم',
      },
    ],
  };
  saveRegistry(def);
  return def;
}

export function saveRegistry(reg: DbRegistry): void {
  ensureDirs();
  registryCache = reg;
  const tmp = `${REGISTRY_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2), 'utf8');
  fs.renameSync(tmp, REGISTRY_FILE);
}

class SqliteAdapter implements DbAdapter {
  public readonly engine = 'sqlite' as const;
  public readonly profile: DbProfile;
  private db: SqlJsDatabase;
  private filePath: string;
  private isEphemeral: boolean;
  private inTx = false;
  private persistQueue: Promise<void> = Promise.resolve();

  constructor(profile: DbProfile, db: SqlJsDatabase, filePath: string, isEphemeral = false) {
    this.profile = profile;
    this.db = db;
    this.filePath = filePath;
    this.isEphemeral = isEphemeral;
  }

  private scheduleSave(): Promise<void> {
    if (this.inTx || this.isEphemeral) return Promise.resolve();
    this.persistQueue = this.persistQueue.then(() => {
      const data = this.db.export();
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, Buffer.from(data));
      fs.renameSync(tmp, this.filePath);
    });
    return this.persistQueue;
  }

  async queryAll<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    try {
      if (params.length) stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  async queryOne<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T | null> {
    const rows = await this.queryAll<T>(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  async run(sql: string, params: any[] = []): Promise<{ changes: number; lastInsertRowid: number }> {
    this.db.run(sql, params);
    const changes = this.db.getRowsModified();
    let lastInsertRowid = 0;
    if (/^\s*INSERT/i.test(sql)) {
      const res = this.db.exec('SELECT last_insert_rowid() AS id');
      if (res.length && res[0].values.length) {
        lastInsertRowid = Number(res[0].values[0][0]) || 0;
      }
    }
    if (/^\s*(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|REPLACE)/i.test(sql)) {
      await this.scheduleSave();
    }
    return { changes, lastInsertRowid };
  }

  async runBatch(sql: string, rows: any[][]): Promise<number[]> {
    const stmt = this.db.prepare(sql);
    const out: number[] = [];
    try {
      for (const r of rows) {
        stmt.run(r);
        out.push(this.db.getRowsModified());
        stmt.reset();
      }
    } finally {
      stmt.free();
    }
    await this.scheduleSave();
    return out;
  }

  async execScript(sql: string): Promise<void> {
    this.db.run(sql);
    await this.scheduleSave();
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.inTx) return fn();
    this.db.run('BEGIN');
    this.inTx = true;
    try {
      const result = await fn();
      this.db.run('COMMIT');
      this.inTx = false;
      await this.scheduleSave();
      return result;
    } catch (err) {
      try {
        this.db.run('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      this.inTx = false;
      throw err;
    }
  }

  async exportSqliteBytes(): Promise<Uint8Array> {
    await this.persistQueue;
    return this.db.export();
  }

  async healthCheck() {
    const t0 = performance.now();
    const ic = await this.queryOne<{ integrity_check: string }>('PRAGMA integrity_check');
    const ver = await this.queryOne<{ v: string }>('SELECT sqlite_version() AS v');
    const bytes = this.db.export();
    return {
      ok: (ic?.integrity_check || 'ok') === 'ok',
      version: `SQLite v${ver?.v || '?'}`,
      integrity: ic?.integrity_check || 'ok',
      latencyMs: Number((performance.now() - t0).toFixed(2)),
      sizeBytes: bytes.byteLength,
    };
  }

  async close(): Promise<void> {
    await this.persistQueue;
    this.db.close();
  }
}

class MysqlAdapter implements DbAdapter {
  public readonly engine = 'mysql' as const;
  public readonly profile: DbProfile;
  private pool: mysql.Pool;
  private txConn: mysql.PoolConnection | null = null;

  constructor(profile: DbProfile, pool: mysql.Pool) {
    this.profile = profile;
    this.pool = pool;
  }

  private execTarget() {
    return this.txConn || this.pool;
  }

  async queryAll<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T[]> {
    const [rows] = await this.execTarget().query(sql, params);
    return (Array.isArray(rows) ? rows : []) as T[];
  }

  async queryOne<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T | null> {
    const rows = await this.queryAll<T>(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  async run(sql: string, params: any[] = []): Promise<{ changes: number; lastInsertRowid: number }> {
    const [res] = await this.execTarget().execute(sql, params);
    const header = res as mysql.ResultSetHeader;
    return {
      changes: Number(header?.affectedRows || 0),
      lastInsertRowid: Number(header?.insertId || 0),
    };
  }

  async runBatch(sql: string, rows: any[][]): Promise<number[]> {
    if (rows.length === 0) return [];
    // Use multi-row bulk INSERT for non-IGNORE inserts (e.g. fast DB cloning)
    const bulkMatch = /^\s*INSERT\s+INTO\s+([a-zA-Z0-9_`]+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)\s*$/i.exec(sql);
    if (bulkMatch && rows.length > 1) {
      const [, tbl, cols, tuple] = bulkMatch;
      const chunkSize = 200;
      for (let i = 0; i < rows.length; i += chunkSize) {
        const slice = rows.slice(i, i + chunkSize);
        const placeholders = slice.map(() => `(${tuple})`).join(', ');
        const flatParams = slice.flat();
        await this.execTarget().execute(`INSERT INTO ${tbl} (${cols}) VALUES ${placeholders}`, flatParams);
      }
      return rows.map(() => 1);
    }
    const out: number[] = [];
    for (const r of rows) {
      const res = await this.run(sql, r);
      out.push(res.changes);
    }
    return out;
  }

  async execScript(sql: string): Promise<void> {
    const statements = sql
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const st of statements) {
      await this.run(st);
    }
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.txConn) return fn();
    const conn = await this.pool.getConnection();
    this.txConn = conn;
    await conn.beginTransaction();
    try {
      const result = await fn();
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      this.txConn = null;
      conn.release();
    }
  }

  async exportSqliteBytes(): Promise<Uint8Array | null> {
    const SQL = await getSqlJs();
    const tempDb = new SQL.Database();
    const tempProfile: DbProfile = {
      id: '_export',
      name: 'export',
      engine: 'sqlite',
      locationType: 'local',
      createdAt: new Date().toISOString(),
    };
    const tempAdapter = new SqliteAdapter(tempProfile, tempDb, '_ephemeral_.sqlite', true);
    try {
      await ensureDatabaseSchema(tempAdapter);
      await copyAllTablesBetweenAdapters(this, tempAdapter);
      return tempDb.export();
    } finally {
      tempDb.close();
    }
  }

  async healthCheck() {
    const t0 = performance.now();
    const row = await this.queryOne<{ v: string }>('SELECT VERSION() AS v');
    return {
      ok: true,
      version: `MySQL ${row?.v || '?'}`,
      integrity: 'ok',
      latencyMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export async function createAdapterForProfile(profile: DbProfile): Promise<DbAdapter> {
  if (profile.engine === 'sqlite') {
    const SQL = await getSqlJs();
    const filePath = resolveSafeSqlitePath(profile.sqliteFile || `${profile.id}.sqlite`);
    let sqlDb: SqlJsDatabase;
    if (fs.existsSync(filePath)) {
      const bytes = fs.readFileSync(filePath);
      sqlDb = new SQL.Database(bytes);
    } else {
      sqlDb = new SQL.Database();
    }
    const adapter = new SqliteAdapter(profile, sqlDb, filePath);
    await ensureDatabaseSchema(adapter);
    // Ensure initial file exists on disk
    if (!fs.existsSync(filePath)) {
      const bytes = sqlDb.export();
      fs.writeFileSync(filePath, Buffer.from(bytes));
    }
    return adapter;
  }

  const cfg = profile.mysql;
  if (!cfg || !cfg.host || !cfg.user || !cfg.database) {
    throw new Error('إعدادات اتصال MySQL غير مكتملة');
  }
  const password = cfg.encryptedPassword ? decryptSecret(cfg.encryptedPassword) : cfg.password || '';
  if (cfg.createDatabase) {
    const bootstrapConn = await mysql.createConnection({
      host: cfg.host,
      port: Number(cfg.port) || 3306,
      user: cfg.user,
      password,
      ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
      connectTimeout: 10000,
    });
    try {
      const safeDb = cfg.database.replace(/[^a-zA-Z0-9_$-]/g, '');
      await bootstrapConn.query(
        `CREATE DATABASE IF NOT EXISTS \`${safeDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      );
    } finally {
      await bootstrapConn.end();
    }
  }

  const pool = mysql.createPool({
    host: cfg.host,
    port: Number(cfg.port) || 3306,
    user: cfg.user,
    password,
    database: cfg.database,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
    waitForConnections: true,
    connectionLimit: 10,
    connectTimeout: 10000,
    dateStrings: true,
  });

  const adapter = new MysqlAdapter(profile, pool);
  await ensureDatabaseSchema(adapter);
  return adapter;
}

export async function initDatabaseManager(): Promise<DbAdapter> {
  const reg = getRegistry();
  const profile = reg.profiles.find((p) => p.id === reg.activeDbId) || reg.profiles[0];
  try {
    activeAdapter = await createAdapterForProfile(profile);
    return activeAdapter;
  } catch (err) {
    console.error('Failed to connect active database, falling back to main SQLite:', err);
    const fallback = reg.profiles.find((p) => p.engine === 'sqlite') || reg.profiles[0];
    reg.activeDbId = fallback.id;
    saveRegistry(reg);
    activeAdapter = await createAdapterForProfile(fallback);
    return activeAdapter;
  }
}

export function getActiveDb(): DbAdapter {
  if (!activeAdapter) {
    throw new Error('قاعدة البيانات غير مهيأة بعد');
  }
  return activeAdapter;
}

export function maskProfileForClient(p: DbProfile) {
  return {
    id: p.id,
    name: p.name,
    engine: p.engine,
    locationType: p.locationType,
    sqliteFile: p.sqliteFile,
    mysql: p.mysql
      ? {
          host: p.mysql.host,
          port: p.mysql.port,
          user: p.mysql.user,
          database: p.mysql.database,
          ssl: Boolean(p.mysql.ssl),
        }
      : undefined,
    createdAt: p.createdAt,
    lastTestedAt: p.lastTestedAt,
    notes: p.notes,
  };
}

export async function testMysqlConnection(
  cfg: MysqlConnectionConfig
): Promise<{ ok: boolean; version: string; latencyMs: number }> {
  if (!cfg.host || !cfg.user) throw new Error('أدخل عنوان السيرفر واسم المستخدم');
  const t0 = performance.now();
  const conn = await mysql.createConnection({
    host: cfg.host.trim(),
    port: Number(cfg.port) || 3306,
    user: cfg.user.trim(),
    password: cfg.password || '',
    database: cfg.createDatabase ? undefined : cfg.database?.trim() || undefined,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
    connectTimeout: 10000,
  });
  try {
    const [rows] = await conn.query('SELECT VERSION() AS v');
    const list = rows as Array<{ v: string }>;
    return {
      ok: true,
      version: list[0]?.v || 'MySQL',
      latencyMs: Number((performance.now() - t0).toFixed(2)),
    };
  } finally {
    await conn.end();
  }
}

export async function createOrLinkDatabaseProfile(input: {
  id?: string;
  name: string;
  engine: 'sqlite' | 'mysql';
  locationType: ServerLocationType;
  sqliteFile?: string;
  mysql?: MysqlConnectionConfig;
  notes?: string;
}): Promise<DbProfile> {
  const reg = getRegistry();
  const rawSlug = (input.id || input.name)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/^_+|_+$/g, '');
  const hasLetters = /[a-z]{2,}/i.test(rawSlug);
  const cleanId = rawSlug && hasLetters ? rawSlug : `db_${Date.now().toString(36)}`;

  let uniqueId = cleanId;
  let idx = 2;
  while (reg.profiles.some((p) => p.id === uniqueId)) {
    uniqueId = `${cleanId}_${idx++}`;
  }

  const profile: DbProfile = {
    id: uniqueId,
    name: input.name.trim(),
    engine: input.engine,
    locationType: input.locationType || 'local',
    createdAt: new Date().toISOString(),
    notes: input.notes?.trim() || '',
  };

  if (input.engine === 'sqlite') {
    const rawFile = input.sqliteFile?.trim() || `${uniqueId}.sqlite`;
    profile.sqliteFile = rawFile.endsWith('.sqlite') ? rawFile : `${rawFile}.sqlite`;
    resolveSafeSqlitePath(profile.sqliteFile);
  } else {
    if (!input.mysql) throw new Error('بيانات MySQL مطلوبة');
    profile.mysql = {
      host: input.mysql.host.trim(),
      port: Number(input.mysql.port) || 3306,
      user: input.mysql.user.trim(),
      database: input.mysql.database.trim(),
      ssl: Boolean(input.mysql.ssl),
      createDatabase: Boolean(input.mysql.createDatabase),
      encryptedPassword: input.mysql.password ? encryptSecret(input.mysql.password) : '',
    };
  }

  const testAdapter = await createAdapterForProfile(profile);
  await testAdapter.healthCheck();
  await testAdapter.close();

  profile.lastTestedAt = new Date().toISOString();
  reg.profiles.push(profile);
  saveRegistry(reg);
  return profile;
}

export async function importSqliteUploadAsProfile(
  buffer: Buffer,
  name: string,
  decryptPassword?: string
): Promise<{ profile: DbProfile; counts: Record<string, number> }> {
  let plainBuf = buffer;
  if (buffer.length > 40 && buffer.subarray(0, 8).toString('utf8') === 'TCMSENC1') {
    if (!decryptPassword) {
      throw new Error('ENCRYPTED_BACKUP_PASSWORD_REQUIRED');
    }
    plainBuf = decryptBackupBuffer(buffer, decryptPassword);
  }

  const SQL = await getSqlJs();
  const testDb = new SQL.Database(plainBuf);
  const counts: Record<string, number> = {};
  try {
    const ic = testDb.exec('PRAGMA integrity_check');
    if (!ic.length || ic[0].values[0][0] !== 'ok') {
      throw new Error('فشل فحص سلامة ملف SQLite المرفوع');
    }
    const tablesRes = testDb.exec(`SELECT name FROM sqlite_master WHERE type='table'`);
    const have = new Set((tablesRes[0]?.values || []).map((v) => String(v[0])));
    for (const reqTable of ['employees', 'attendance_logs', 'system_users']) {
      if (!have.has(reqTable)) {
        throw new Error(`الملف لا يحتوي على الجدول الأساسي (${reqTable})`);
      }
    }
    const verRes = testDb.exec('PRAGMA user_version');
    const ver = Number(verRes[0]?.values[0]?.[0] || 0);
    if (ver > SCHEMA_VERSION) {
      throw new Error(`إصدار القاعدة (${ver}) أحدث من النظام الحالي (${SCHEMA_VERSION})`);
    }
    for (const t of ['employees', 'attendance_logs', 'leaves', 'system_users', 'departments', 'shifts', 'device_punches']) {
      if (have.has(t)) {
        const cRes = testDb.exec(`SELECT COUNT(*) FROM ${t}`);
        counts[t] = Number(cRes[0]?.values[0]?.[0] || 0);
      }
    }
  } finally {
    testDb.close();
  }

  const slug = `imported_${Date.now().toString(36)}`;
  const sqliteFile = `${slug}.sqlite`;
  const targetPath = resolveSafeSqlitePath(sqliteFile);
  fs.writeFileSync(targetPath, plainBuf);

  const profile = await createOrLinkDatabaseProfile({
    id: slug,
    name: name.trim() || `قاعدة مستوردة (${new Date().toLocaleDateString('ar-IQ')})`,
    engine: 'sqlite',
    locationType: 'local',
    sqliteFile,
    notes: 'تم استيرادها من ملف SQLite خارجي',
  });

  return { profile, counts };
}

export async function switchActiveDatabase(profileId: string): Promise<DbAdapter> {
  const reg = getRegistry();
  const target = reg.profiles.find((p) => p.id === profileId);
  if (!target) throw new Error('قاعدة البيانات المطلوبة غير موجودة');

  const nextAdapter = await createAdapterForProfile(target);
  const prev = activeAdapter;
  activeAdapter = nextAdapter;
  reg.activeDbId = target.id;
  saveRegistry(reg);

  if (prev && prev !== nextAdapter) {
    await prev.close().catch(() => undefined);
  }
  return nextAdapter;
}

export async function removeDatabaseProfile(profileId: string): Promise<void> {
  const reg = getRegistry();
  if (profileId === 'main' || profileId === reg.activeDbId) {
    throw new Error('لا يمكن حذف القاعدة الرئيسية أو القاعدة النشطة حالياً');
  }
  reg.profiles = reg.profiles.filter((p) => p.id !== profileId);
  saveRegistry(reg);
}

const SYNC_TABLES_ORDER = [
  'app_settings',
  'roles',
  'departments',
  'sections',
  'employment_statuses',
  'shifts',
  'shift_days',
  'excuse_codes',
  'employees',
  'holidays',
  'devices',
  'device_punches',
  'attendance_logs',
  'leaves',
  'system_users',
  'notes',
  'notifications',
  'user_operation_logs',
  'login_sessions',
  'sync_peers',
  'api_keys',
];

export async function copyAllTablesBetweenAdapters(
  src: DbAdapter,
  dst: DbAdapter
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  await ensureDatabaseSchema(dst);

  await dst.transaction(async () => {
    for (const table of SYNC_TABLES_ORDER) {
      const rows = await src.queryAll<Record<string, any>>(`SELECT * FROM ${table}`);
      counts[table] = rows.length;
      await dst.run(`DELETE FROM ${table}`);
      if (rows.length === 0) continue;

      const cols = Object.keys(rows[0]);
      const colList = cols.map((c) => sqlQuoteCol(dst.engine, c)).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      const insertSql = `INSERT INTO ${table} (${colList}) VALUES (${placeholders})`;
      const batchRows = rows.map((r) => cols.map((c) => (r[c] === undefined ? null : r[c])));
      await dst.runBatch(insertSql, batchRows);
    }
  });

  return counts;
}

export async function cloneDatabaseBetweenProfiles(
  sourceId: string,
  targetId: string
): Promise<Record<string, number>> {
  const reg = getRegistry();
  const srcProf = reg.profiles.find((p) => p.id === sourceId);
  const dstProf = reg.profiles.find((p) => p.id === targetId);
  if (!srcProf || !dstProf) throw new Error('القاعدة المصدر أو الهدف غير موجودة');
  if (srcProf.id === dstProf.id) throw new Error('اختر قاعدتين مختلفتين للنسخ');

  const src = srcProf.id === activeAdapter?.profile.id ? activeAdapter : await createAdapterForProfile(srcProf);
  const dst = dstProf.id === activeAdapter?.profile.id ? activeAdapter : await createAdapterForProfile(dstProf);

  try {
    return await copyAllTablesBetweenAdapters(src, dst);
  } finally {
    if (src !== activeAdapter) await src.close().catch(() => undefined);
    if (dst !== activeAdapter) await dst.close().catch(() => undefined);
  }
}

export async function createServerBackup(
  label = 'manual',
  encryptPassword?: string
): Promise<{ fileName: string; sizeBytes: number; encrypted: boolean; createdAt: string }> {
  ensureDirs();
  const db = getActiveDb();
  const rawBytes = await db.exportSqliteBytes();
  if (!rawBytes) {
    throw new Error('تعذر تصدير النسخة الاحتياطية');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '') || 'manual';
  const encrypted = Boolean(encryptPassword);
  const fileName = `tcms_${db.profile.id}_${stamp}_${safeLabel}${encrypted ? '.sqlite.enc' : '.sqlite'}`;
  const fullPath = resolveSafeBackupPath(fileName);
  const finalBuf = encrypted && encryptPassword ? encryptBackupBuffer(rawBytes, encryptPassword) : Buffer.from(rawBytes);
  fs.writeFileSync(fullPath, finalBuf);

  return {
    fileName,
    sizeBytes: finalBuf.length,
    encrypted,
    createdAt: new Date().toISOString(),
  };
}

export function listServerBackups(): Array<{
  fileName: string;
  sizeBytes: number;
  encrypted: boolean;
  createdAt: string;
}> {
  ensureDirs();
  return fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.sqlite') || f.endsWith('.sqlite.enc'))
    .map((fileName) => {
      const st = fs.statSync(path.join(BACKUPS_DIR, fileName));
      return {
        fileName,
        sizeBytes: st.size,
        encrypted: fileName.endsWith('.enc'),
        createdAt: st.mtime.toISOString(),
      };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function deleteServerBackup(fileName: string): void {
  const full = resolveSafeBackupPath(fileName);
  if (fs.existsSync(full)) fs.unlinkSync(full);
}

export interface AuditItem {
  id: string;
  title: string;
  level: 'ok' | 'warn' | 'err' | 'info';
  count: number;
  detail: string;
  fixable: boolean;
}

interface AuditRuleDef {
  id: string;
  title: string;
  level: 'warn' | 'err' | 'info';
  sql: string;
  fixSql?: string[];
  manualHint?: string;
}

const AUDIT_RULES: AuditRuleDef[] = [
  {
    id: 'emp_dept',
    title: 'موظفون مرتبطون بقسم غير موجود',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM employees WHERE dept_id IS NOT NULL AND dept_id NOT IN (SELECT id FROM departments)`,
    fixSql: [`UPDATE employees SET dept_id = NULL WHERE dept_id IS NOT NULL AND dept_id NOT IN (SELECT id FROM departments)`],
  },
  {
    id: 'emp_status',
    title: 'موظفون بصفة عمل غير موجودة',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM employees WHERE status_id IS NOT NULL AND status_id NOT IN (SELECT id FROM employment_statuses)`,
    fixSql: [`UPDATE employees SET status_id = NULL WHERE status_id IS NOT NULL AND status_id NOT IN (SELECT id FROM employment_statuses)`],
  },
  {
    id: 'emp_shift',
    title: 'موظفون بوردية غير موجودة',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM employees WHERE shift_id IS NOT NULL AND shift_id NOT IN (SELECT id FROM shifts)`,
    fixSql: [`UPDATE employees SET shift_id = NULL WHERE shift_id IS NOT NULL AND shift_id NOT IN (SELECT id FROM shifts)`],
  },
  {
    id: 'emp_section',
    title: 'موظفون بشعبة غير موجودة',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM employees WHERE section_id IS NOT NULL AND section_id NOT IN (SELECT id FROM sections)`,
    fixSql: [`UPDATE employees SET section_id = NULL WHERE section_id IS NOT NULL AND section_id NOT IN (SELECT id FROM sections)`],
  },
  {
    id: 'emp_section_dept',
    title: 'شعبة الموظف لا تتبع قسمه',
    level: 'warn',
    sql: `SELECT COUNT(*) AS c FROM employees e JOIN sections s ON s.id = e.section_id WHERE e.dept_id IS NULL OR s.dept_id <> e.dept_id`,
    fixSql: [`UPDATE employees SET section_id = NULL WHERE id IN (SELECT x.id FROM (SELECT e.id AS id FROM employees e JOIN sections s ON s.id = e.section_id WHERE e.dept_id IS NULL OR s.dept_id <> e.dept_id) x)`],
  },
  {
    id: 'log_emp',
    title: 'سجلات حضور لموظفين محذوفين',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM attendance_logs WHERE emp_id NOT IN (SELECT id FROM employees)`,
    fixSql: [`DELETE FROM attendance_logs WHERE emp_id NOT IN (SELECT id FROM employees)`],
  },
  {
    id: 'log_excuse',
    title: 'سجلات حضور برمز عذر غير موجود',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM attendance_logs WHERE excuse_code_id IS NOT NULL AND excuse_code_id NOT IN (SELECT id FROM excuse_codes)`,
    fixSql: [`UPDATE attendance_logs SET excuse_code_id = NULL WHERE excuse_code_id IS NOT NULL AND excuse_code_id NOT IN (SELECT id FROM excuse_codes)`],
  },
  {
    id: 'leave_emp',
    title: 'إجازات لموظفين محذوفين',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM leaves WHERE emp_id NOT IN (SELECT id FROM employees)`,
    fixSql: [`DELETE FROM leaves WHERE emp_id NOT IN (SELECT id FROM employees)`],
  },
  {
    id: 'leave_code',
    title: 'إجازات بنوع عذر غير موجود',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM leaves WHERE excuse_code_id NOT IN (SELECT id FROM excuse_codes)`,
    fixSql: [`DELETE FROM leaves WHERE excuse_code_id NOT IN (SELECT id FROM excuse_codes)`],
  },
  {
    id: 'shiftday',
    title: 'أيام دوام لورديات محذوفة',
    level: 'warn',
    sql: `SELECT COUNT(*) AS c FROM shift_days WHERE shift_id NOT IN (SELECT id FROM shifts)`,
    fixSql: [`DELETE FROM shift_days WHERE shift_id NOT IN (SELECT id FROM shifts)`],
  },
  {
    id: 'section_dept',
    title: 'شعب تابعة لقسم محذوف',
    level: 'warn',
    sql: `SELECT COUNT(*) AS c FROM sections WHERE dept_id NOT IN (SELECT id FROM departments)`,
    fixSql: [`DELETE FROM sections WHERE dept_id NOT IN (SELECT id FROM departments)`],
  },
  {
    id: 'user_dept',
    title: 'مستخدمون بنطاق قسم غير موجود',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM system_users WHERE dept_id IS NOT NULL AND dept_id NOT IN (SELECT id FROM departments)`,
    fixSql: [`UPDATE system_users SET dept_id = NULL WHERE dept_id IS NOT NULL AND dept_id NOT IN (SELECT id FROM departments)`],
  },
  {
    id: 'user_role',
    title: 'مستخدمون بدور غير موجود',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM system_users WHERE role NOT IN (SELECT name FROM roles)`,
    manualHint: 'أنشئ الدور أو غيّر دور المستخدم من صفحة المستخدمين',
  },
  {
    id: 'no_admin',
    title: 'وجود مدير نظام مفعّل',
    level: 'err',
    sql: `SELECT CASE WHEN (SELECT COUNT(*) FROM system_users u JOIN roles r ON r.name = u.role WHERE r.is_admin = 1 AND u.is_active = 1) = 0 THEN 1 ELSE 0 END AS c`,
    manualHint: 'فعّل حساب مدير واحد على الأقل',
  },
  {
    id: 'hol_dup',
    title: 'عطل مكررة في نفس التاريخ',
    level: 'warn',
    sql: `SELECT COUNT(*) AS c FROM holidays WHERE id NOT IN (SELECT x.m FROM (SELECT MIN(id) AS m FROM holidays GROUP BY hol_date) x)`,
    fixSql: [`DELETE FROM holidays WHERE id NOT IN (SELECT x.m FROM (SELECT MIN(id) AS m FROM holidays GROUP BY hol_date) x)`],
  },
  {
    id: 'att_neg',
    title: 'سجلات بتأخير أو أوفر تايم سالب',
    level: 'warn',
    sql: `SELECT COUNT(*) AS c FROM attendance_logs WHERE late_mins < 0 OR ot_mins < 0`,
    fixSql: [`UPDATE attendance_logs SET late_mins = CASE WHEN late_mins < 0 THEN 0 ELSE late_mins END, ot_mins = CASE WHEN ot_mins < 0 THEN 0 ELSE ot_mins END`],
  },
  {
    id: 'leave_dates',
    title: 'إجازات بتواريخ غير منطقية (النهاية قبل البداية)',
    level: 'err',
    sql: `SELECT COUNT(*) AS c FROM leaves WHERE date_from > date_to`,
  },
  {
    id: 'emp_salary',
    title: 'موظفون براتب سالب أو فارغ',
    level: 'warn',
    sql: `SELECT COUNT(*) AS c FROM employees WHERE salary IS NULL OR salary < 0`,
    fixSql: [`UPDATE employees SET salary = 0 WHERE salary IS NULL OR salary < 0`],
  },
  {
    id: 'punch_unknown',
    title: 'أرقام بصمة غير مرتبطة بموظف مسجّل (للعلم)',
    level: 'info',
    sql: `SELECT COUNT(DISTINCT enroll_id) AS c FROM device_punches WHERE enroll_id NOT IN (SELECT enroll_id FROM employees)`,
  },
];

export async function runDatabaseAudit(): Promise<AuditItem[]> {
  const db = getActiveDb();
  const results: AuditItem[] = [];
  const health = await db.healthCheck();

  results.push({
    id: 'engine_health',
    title: `سلامة محرك البيانات (${health.version})`,
    level: health.ok ? 'ok' : 'err',
    count: health.ok ? 0 : 1,
    detail: health.ok ? `سليم — زمن الاستجابة ${health.latencyMs} ms` : health.integrity,
    fixable: false,
  });

  for (const rule of AUDIT_RULES) {
    try {
      const row = await db.queryOne<{ c: number }>(rule.sql);
      const c = Number(row?.c || 0);
      results.push({
        id: rule.id,
        title: rule.title,
        level: c > 0 ? rule.level : 'ok',
        count: c,
        detail: c > 0 ? rule.manualHint || (rule.fixSql ? 'قابل للإصلاح التلقائي' : 'يحتاج مراجعة يدوية') : 'سليم',
        fixable: Boolean(c > 0 && rule.fixSql),
      });
    } catch (err: any) {
      results.push({
        id: rule.id,
        title: rule.title,
        level: 'err',
        count: 1,
        detail: `تعذر الفحص: ${err?.message || err}`,
        fixable: false,
      });
    }
  }

  // Validate JSON columns in shifts.rot_cps & roles.perms
  const badSlots: number[] = [];
  const shiftRows = await db.queryAll<{ id: number; rot_cps: string | null }>(`SELECT id, rot_cps FROM shifts`);
  for (const s of shiftRows) {
    if (s.rot_cps != null && s.rot_cps !== '') {
      try {
        JSON.parse(s.rot_cps);
      } catch {
        badSlots.push(s.id);
      }
    }
  }
  results.push({
    id: 'json_slots',
    title: 'ورديات بقائمة بصمات مطلوبة بصيغة JSON صالحة',
    level: badSlots.length ? 'warn' : 'ok',
    count: badSlots.length,
    detail: badSlots.length ? 'بعض الورديات تحتاج إعادة ضبط حقل البصمات المطلوبة' : 'سليم',
    fixable: badSlots.length > 0,
  });

  const ALL_SCHEMA_TABLES = [
    ...SYNC_TABLES_ORDER,
    'sync_changelog',
  ];
  const missingTables: string[] = [];
  const tableCounts: string[] = [];
  for (const t of ALL_SCHEMA_TABLES) {
    try {
      const r = await db.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM ${t}`);
      tableCounts.push(`${t}: ${Number(r?.c || 0)}`);
    } catch {
      missingTables.push(t);
    }
  }
  results.push({
    id: 'schema_tables',
    title: `التحقق من وجود وسلامة جميع الجداول (${ALL_SCHEMA_TABLES.length} جدولاً)`,
    level: missingTables.length > 0 ? 'err' : 'ok',
    count: missingTables.length,
    detail: missingTables.length > 0 ? `جداول مفقودة: ${missingTables.join('، ')}` : `جميع الجداول (${ALL_SCHEMA_TABLES.length}) سليمة ومتصلة`,
    fixable: false,
  });

  results.push({
    id: 'counts',
    title: 'إحصائيات سجلات الجداول',
    level: 'info',
    count: 0,
    detail: tableCounts.join(' | '),
    fixable: false,
  });

  return results;
}

export async function repairDatabaseAudit(onlyId?: string): Promise<{ fixedCount: number; backupFile: string }> {
  const db = getActiveDb();
  const audit = await runDatabaseAudit();
  const targets = audit.filter((a) => a.fixable && a.count > 0 && (!onlyId || a.id === onlyId));
  if (targets.length === 0) {
    return { fixedCount: 0, backupFile: '' };
  }

  const backup = await createServerBackup('pre-repair');
  await db.transaction(async () => {
    for (const item of targets) {
      if (item.id === 'json_slots') {
        const shiftRows = await db.queryAll<{ id: number; rot_cps: string | null }>(`SELECT id, rot_cps FROM shifts`);
        for (const s of shiftRows) {
          if (s.rot_cps != null && s.rot_cps !== '') {
            try {
              JSON.parse(s.rot_cps);
            } catch {
              await db.run(`UPDATE shifts SET rot_cps = '[]' WHERE id = ?`, [s.id]);
            }
          }
        }
      } else {
        const rule = AUDIT_RULES.find((r) => r.id === item.id);
        if (rule?.fixSql) {
          for (const sq of rule.fixSql) {
            await db.run(sq);
          }
        }
      }
    }
  });

  return { fixedCount: targets.length, backupFile: backup.fileName };
}
