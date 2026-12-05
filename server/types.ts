export type DbEngine = 'sqlite' | 'mysql';
export type ServerLocationType = 'local' | 'hosting' | 'vps' | 'cloud';

export interface MysqlConnectionConfig {
  host: string;
  port: number;
  user: string;
  password?: string;
  encryptedPassword?: string;
  database: string;
  ssl?: boolean;
  createDatabase?: boolean;
}

export interface DbProfile {
  id: string;
  name: string;
  engine: DbEngine;
  locationType: ServerLocationType;
  sqliteFile?: string;
  mysql?: MysqlConnectionConfig;
  createdAt: string;
  lastTestedAt?: string;
  notes?: string;
}

export interface DbRegistry {
  nodeId: string;
  activeDbId: string;
  autoSyncIntervalSec: number;
  profiles: DbProfile[];
}

export interface DbAdapter {
  profile: DbProfile;
  engine: DbEngine;
  queryAll<T = Record<string, any>>(sql: string, params?: any[]): Promise<T[]>;
  queryOne<T = Record<string, any>>(sql: string, params?: any[]): Promise<T | null>;
  run(sql: string, params?: any[]): Promise<{ changes: number; lastInsertRowid: number }>;
  runBatch(sql: string, rows: any[][]): Promise<number[]>;
  execScript(sql: string): Promise<void>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  exportSqliteBytes(): Promise<Uint8Array | null>;
  healthCheck(): Promise<{ ok: boolean; version: string; integrity: string; latencyMs: number; sizeBytes?: number }>;
  close(): Promise<void>;
}

export type PermissionAction = 'view' | 'add' | 'edit' | 'delete' | 'export';
export type RolePermissions = Record<string, Partial<Record<PermissionAction, number | boolean>>>;

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  role: string;
  dept_id: number | null;
  is_admin: boolean;
  is_active: number;
  perms: RolePermissions;
}

export interface AuthSession {
  token: string;
  sessionId: number;
  user: AuthUser;
  expiresAt: number;
  dbId: string;
}
