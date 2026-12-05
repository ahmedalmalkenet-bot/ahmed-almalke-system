import type { NextFunction, Request, Response } from 'express';
import { generateToken, hashSha256 } from './cryptoUtil.ts';
import { getActiveDb } from './dbManager.ts';
import { sqlUpsertSetting } from './schema.ts';
import type { AuthSession, AuthUser, PermissionAction, RolePermissions } from './types.ts';

const sessions = new Map<string, AuthSession>();

export function parsePerms(raw?: string | null): RolePermissions {
  try {
    const obj = JSON.parse(raw || '{}');
    return obj && typeof obj === 'object' ? obj : {};
  } catch {
    return {};
  }
}

export async function getSetting(key: string, def = ''): Promise<string> {
  const db = getActiveDb();
  const col = db.engine === 'mysql' ? '`key`' : 'key';
  const row = await db.queryOne<{ value: string }>(`SELECT value FROM app_settings WHERE ${col} = ?`, [key]);
  return row ? String(row.value ?? def) : def;
}

export async function setSetting(key: string, value: string | number): Promise<void> {
  const db = getActiveDb();
  await db.run(sqlUpsertSetting(db.engine), [key, String(value)]);
}

export async function numSetting(key: string, def: number): Promise<number> {
  const v = Number(await getSetting(key, String(def)));
  return v > 0 ? v : def;
}

export async function logUserOperation(
  opType: string,
  moduleName: string,
  details: string,
  username: string
): Promise<void> {
  const db = getActiveDb();
  await db.run(
    `INSERT INTO user_operation_logs (${db.engine === 'mysql' ? '`timestamp`' : 'timestamp'}, username, op_type, module, details) VALUES (?,?,?,?,?)`,
    [new Date().toLocaleString('sv-SE'), username, opType, moduleName, details]
  );
}

export async function createAuthSession(user: AuthUser, userAgent: string): Promise<AuthSession> {
  const db = getActiveDb();
  const hours = await numSetting('session_hours', 8);
  const token = generateToken(32);
  const nowStr = new Date().toLocaleString('sv-SE');
  const res = await db.run(
    `INSERT INTO login_sessions (username, login_at, agent) VALUES (?,?,?)`,
    [user.username, nowStr, userAgent.slice(0, 120)]
  );
  const session: AuthSession = {
    token,
    sessionId: res.lastInsertRowid,
    user,
    expiresAt: Date.now() + hours * 3600000,
    dbId: db.profile.id,
  };
  sessions.set(token, session);
  return session;
}

export function getAuthSession(token: string): AuthSession | null {
  const s = sessions.get(token);
  if (!s) return null;
  if (s.expiresAt < Date.now()) {
    sessions.delete(token);
    return null;
  }
  return s;
}

export async function revokeAuthSession(token: string): Promise<void> {
  const s = sessions.get(token);
  if (!s) return;
  sessions.delete(token);
  try {
    const db = getActiveDb();
    if (s.sessionId) {
      await db.run(`UPDATE login_sessions SET logout_at = ? WHERE id = ?`, [
        new Date().toLocaleString('sv-SE'),
        s.sessionId,
      ]);
    }
  } catch {
    // ignore if db switched
  }
}

export function clearAllSessions(): void {
  sessions.clear();
}

export function extractBearerToken(req: Request): string {
  const hdr = req.headers.authorization || '';
  if (hdr.startsWith('Bearer ')) return hdr.slice(7).trim();
  const qToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  return qToken;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'مطلوب تسجيل الدخول أولاً' });
    return;
  }
  const sess = getAuthSession(token);
  if (!sess) {
    res.status(401).json({ error: 'انتهت صلاحية الجلسة، يرجى إعادة تسجيل الدخول' });
    return;
  }
  req.authSession = sess;
  next();
}

export function userCan(user: AuthUser, mod: string, act: PermissionAction): boolean {
  if (user.is_admin) return true;
  const p = user.perms?.[mod];
  return Boolean(p && p[act]);
}

export function requirePerm(mod: string, act: PermissionAction) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.authSession?.user;
    if (!user) {
      res.status(401).json({ error: 'غير مصرح' });
      return;
    }
    if (!userCan(user, mod, act)) {
      res.status(403).json({ error: `ليس لديك صلاحية (${act}) في وحدة ${mod}` });
      return;
    }
    next();
  };
}

export function requireAdminOnly(req: Request, res: Response, next: NextFunction): void {
  const user = req.authSession?.user;
  if (!user || !user.is_admin || user.dept_id) {
    res.status(403).json({ error: 'هذا الإجراء متاح لمدير النظام العام فقط' });
    return;
  }
  next();
}

export function requireApiKey(requiredScope: 'read' | 'write') {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const rawKey =
      (req.headers['x-api-key'] as string | undefined)?.trim() ||
      extractBearerToken(req);
    if (!rawKey) {
      res.status(401).json({ error: 'Missing X-API-Key header or Bearer API key' });
      return;
    }
    try {
      const db = getActiveDb();
      const keyHash = hashSha256(rawKey);
      const row = await db.queryOne<{
        id: number;
        name: string;
        scopes: string;
        is_active: number;
        expires_at: string | null;
      }>(`SELECT * FROM api_keys WHERE key_hash = ?`, [keyHash]);

      if (!row || !row.is_active) {
        res.status(401).json({ error: 'Invalid or revoked API key' });
        return;
      }
      if (row.expires_at && row.expires_at < new Date().toISOString()) {
        res.status(401).json({ error: 'API key expired' });
        return;
      }
      const scopes = row.scopes
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (requiredScope === 'write' && !scopes.includes('write') && !scopes.includes('admin')) {
        res.status(403).json({ error: 'API key lacks write permission' });
        return;
      }
      await db.run(`UPDATE api_keys SET last_used_at = ? WHERE id = ?`, [
        new Date().toISOString(),
        row.id,
      ]);
      req.apiKeyInfo = { id: row.id, name: row.name, scopes };
      next();
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'API key verification error' });
    }
  };
}
