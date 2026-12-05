import crypto from 'crypto';
import type { Response } from 'express';
import { getActiveDb, getRegistry, saveRegistry } from './dbManager.ts';
import { sqlInsertIgnore, sqlQuoteCol, sqlUpsertSetting } from './schema.ts';
import type { DbAdapter } from './types.ts';

interface SseClient {
  id: string;
  res: Response;
  deptId: number | null;
}

const sseClients = new Map<string, SseClient>();
let syncTimer: NodeJS.Timeout | null = null;
let syncRunning = false;

export function registerSseClient(res: Response, deptId: number | null): string {
  const id = crypto.randomBytes(8).toString('hex');
  sseClients.set(id, { id, res, deptId });
  return id;
}

export function unregisterSseClient(id: string): void {
  sseClients.delete(id);
}

export function broadcastEvent(event: string, payload: Record<string, any> = {}): void {
  const data = JSON.stringify({ event, ...payload, at: new Date().toISOString() });
  for (const [id, client] of sseClients.entries()) {
    try {
      client.res.write(`data: ${data}\n\n`);
    } catch {
      sseClients.delete(id);
    }
  }
}

export function validateSafeHttpUrl(rawUrl: string): URL {
  const u = new URL(rawUrl.trim());
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('يُسمح فقط ببروتوكول http أو https');
  }
  const host = u.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host === '0.0.0.0'
  ) {
    throw new Error('عنوان الخادم غير مسموح لأسباب أمنية');
  }
  return u;
}

export async function recordSyncChange(
  db: DbAdapter,
  tableName: string,
  recordUid: string,
  operation: 'UPSERT' | 'DELETE',
  payload: Record<string, any>
): Promise<void> {
  const reg = getRegistry();
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO sync_changelog (table_name, record_uid, operation, payload, origin_node, updated_at) VALUES (?,?,?,?,?,?)`,
    [tableName, recordUid, operation, JSON.stringify(payload), reg.nodeId, now]
  );
}

interface IncomingChange {
  id: number;
  table_name: string;
  record_uid: string;
  operation: 'UPSERT' | 'DELETE';
  payload: string;
  origin_node: string;
  updated_at: string;
}

const SYNCABLE_TABLES = new Set([
  'departments',
  'sections',
  'employment_statuses',
  'shifts',
  'shift_days',
  'employees',
  'excuse_codes',
  'attendance_logs',
  'leaves',
  'holidays',
  'devices',
  'device_punches',
  'roles',
  'system_users',
  'notes',
  'app_settings',
]);

async function applyIncomingChange(db: DbAdapter, ch: IncomingChange): Promise<boolean> {
  if (!SYNCABLE_TABLES.has(ch.table_name)) return false;
  let data: Record<string, any>;
  try {
    data = JSON.parse(ch.payload);
  } catch {
    return false;
  }

  const ts = ch.updated_at || new Date().toISOString();

  if (ch.table_name === 'app_settings' && data.key) {
    await db.run(sqlUpsertSetting(db.engine), [String(data.key), String(data.value ?? '')]);
    return true;
  }

  if (ch.operation === 'DELETE') {
    if (ch.table_name === 'employees' && data.enroll_id) {
      await db.run(`DELETE FROM employees WHERE enroll_id = ?`, [data.enroll_id]);
      return true;
    }
    if (ch.record_uid) {
      await db.run(`DELETE FROM ${ch.table_name} WHERE sync_uid = ?`, [ch.record_uid]);
      return true;
    }
    return false;
  }

  // UPSERT by natural key or sync_uid with Last-Write-Wins check
  if (ch.table_name === 'employees' && data.enroll_id) {
    const existing = await db.queryOne<{ id: number; updated_at: string | null }>(
      `SELECT id, updated_at FROM employees WHERE enroll_id = ?`,
      [data.enroll_id]
    );
    if (existing && existing.updated_at && existing.updated_at > ts) return false;
    if (existing) {
      await db.run(
        `UPDATE employees SET full_name=?, pay_type=?, salary=?, rot_team=?, sync_uid=?, updated_at=? WHERE id=?`,
        [data.full_name, data.pay_type || 'monthly', data.salary ?? 750000, data.rot_team ?? 1, ch.record_uid, ts, existing.id]
      );
    } else {
      await db.run(
        `INSERT INTO employees (enroll_id, full_name, dept_id, status_id, shift_id, pay_type, salary, section_id, rot_team, sync_uid, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [data.enroll_id, data.full_name, data.dept_id ?? null, data.status_id ?? null, data.shift_id ?? null, data.pay_type || 'monthly', data.salary ?? 750000, data.section_id ?? null, data.rot_team ?? 1, ch.record_uid, ts]
      );
    }
    return true;
  }

  if (ch.table_name === 'device_punches' && data.enroll_id && data.punch_time) {
    await db.run(sqlInsertIgnore(db.engine, 'device_punches', ['device_id', 'enroll_id', 'punch_time', 'sync_uid', 'updated_at']), [
      data.device_id ?? 0,
      data.enroll_id,
      data.punch_time,
      ch.record_uid,
      ts,
    ]);
    return true;
  }

  if (ch.table_name === 'attendance_logs' && data.enroll_id && data.att_date) {
    const emp = await db.queryOne<{ id: number }>(`SELECT id FROM employees WHERE enroll_id = ?`, [data.enroll_id]);
    if (!emp) return false;
    const existing = await db.queryOne<{ id: number; updated_at: string | null }>(
      `SELECT id, updated_at FROM attendance_logs WHERE emp_id = ? AND att_date = ?`,
      [emp.id, data.att_date]
    );
    if (existing && existing.updated_at && existing.updated_at > ts) return false;
    if (existing) {
      await db.run(
        `UPDATE attendance_logs SET time_in=?, time_out=?, late_mins=?, ot_mins=?, notes=?, sync_uid=?, updated_at=? WHERE id=?`,
        [data.time_in ?? null, data.time_out ?? null, data.late_mins ?? 0, data.ot_mins ?? 0, data.notes ?? null, ch.record_uid, ts, existing.id]
      );
    } else {
      await db.run(
        `INSERT INTO attendance_logs (emp_id, att_date, time_in, time_out, late_mins, ot_mins, excuse_code_id, notes, sync_uid, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [emp.id, data.att_date, data.time_in ?? null, data.time_out ?? null, data.late_mins ?? 0, data.ot_mins ?? 0, data.excuse_code_id ?? null, data.notes ?? null, ch.record_uid, ts]
      );
    }
    return true;
  }

  // Generic sync_uid upsert for remaining tables
  const tblRef = db.engine === 'mysql' ? `\`${ch.table_name}\`` : ch.table_name;
  const existing = await db.queryOne<{ id: number; updated_at: string | null }>(
    `SELECT id, updated_at FROM ${tblRef} WHERE sync_uid = ?`,
    [ch.record_uid]
  );
  if (existing && existing.updated_at && existing.updated_at > ts) return false;

  const cleanCols = Object.keys(data).filter((k) => k !== 'id' && k !== 'sync_uid' && k !== 'updated_at');
  if (existing && cleanCols.length > 0) {
    const setSql = cleanCols.map((c) => `${sqlQuoteCol(db.engine, c)} = ?`).join(', ');
    await db.run(`UPDATE ${tblRef} SET ${setSql}, updated_at = ? WHERE id = ?`, [
      ...cleanCols.map((c) => data[c]),
      ts,
      existing.id,
    ]);
    return true;
  } else if (!existing && cleanCols.length > 0) {
    const allCols = [...cleanCols, 'sync_uid', 'updated_at'];
    const sql = sqlInsertIgnore(db.engine, ch.table_name, allCols);
    await db.run(sql, [...cleanCols.map((c) => data[c]), ch.record_uid, ts]);
    return true;
  }

  return false;
}

export async function applyRemoteBatch(changes: IncomingChange[]): Promise<{ applied: number; skipped: number }> {
  const db = getActiveDb();
  const reg = getRegistry();
  let applied = 0;
  let skipped = 0;

  await db.transaction(async () => {
    for (const ch of changes) {
      if (ch.origin_node === reg.nodeId) {
        skipped++;
        continue;
      }
      const ok = await applyIncomingChange(db, ch);
      if (ok) applied++;
      else skipped++;
    }
  });

  if (applied > 0) {
    broadcastEvent('sync_applied', { applied });
  }
  return { applied, skipped };
}

export async function syncWithPeer(peerId: number): Promise<{
  ok: boolean;
  pulled: number;
  pushed: number;
  error?: string;
}> {
  const db = getActiveDb();
  const reg = getRegistry();
  const peer = await db.queryOne<{
    id: number;
    name: string;
    base_url: string;
    sync_secret: string;
    last_remote_seq: number;
    last_pushed_seq?: number;
  }>(`SELECT * FROM sync_peers WHERE id = ?`, [peerId]);

  if (!peer) throw new Error('الخادم النظير غير موجود');

  const base = validateSafeHttpUrl(peer.base_url).toString().replace(/\/+$/, '');
  const now = new Date().toISOString();

  try {
    // 1. Pull remote changes since last_remote_seq
    const pullResp = await fetch(`${base}/api/sync/changes?since=${peer.last_remote_seq || 0}`, {
      headers: {
        'x-sync-secret': peer.sync_secret,
        'x-sync-node': reg.nodeId,
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!pullResp.ok) {
      throw new Error(`فشل السحب من النظير (HTTP ${pullResp.status})`);
    }
    const pullJson = (await pullResp.json()) as {
      ok: boolean;
      changes: IncomingChange[];
      latestSeq: number;
    };

    let pulled = 0;
    if (Array.isArray(pullJson.changes) && pullJson.changes.length > 0) {
      const res = await applyRemoteBatch(pullJson.changes);
      pulled = res.applied;
    }

    // 2. Push local changes incrementally since last_pushed_seq
    const lastPushed = Number(peer.last_pushed_seq || 0);
    const localRows = await db.queryAll<IncomingChange>(
      `SELECT * FROM sync_changelog WHERE origin_node = ? AND id > ? ORDER BY id ASC LIMIT 500`,
      [reg.nodeId, lastPushed]
    );
    let pushed = 0;
    let nextPushedSeq = lastPushed;
    if (localRows.length > 0) {
      const pushResp = await fetch(`${base}/api/sync/changes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sync-secret': peer.sync_secret,
          'x-sync-node': reg.nodeId,
        },
        body: JSON.stringify({ changes: localRows }),
        signal: AbortSignal.timeout(12000),
      });
      if (!pushResp.ok) {
        throw new Error(`فشل الدفع إلى النظير (HTTP ${pushResp.status})`);
      }
      const pushJson = (await pushResp.json()) as { applied?: number };
      pushed = Number(pushJson.applied || 0);
      nextPushedSeq = Math.max(lastPushed, ...localRows.map((r) => Number(r.id) || 0));
    }

    await db.run(
      `UPDATE sync_peers SET status = 'online', last_sync_at = ?, last_remote_seq = ?, last_pushed_seq = ?, last_error = NULL WHERE id = ?`,
      [now, pullJson.latestSeq ?? peer.last_remote_seq, nextPushedSeq, peer.id]
    );

    return { ok: true, pulled, pushed };
  } catch (err: any) {
    const msg = String(err?.message || err);
    await db.run(
      `UPDATE sync_peers SET status = 'offline', last_error = ? WHERE id = ?`,
      [msg, peer.id]
    );
    return { ok: false, pulled: 0, pushed: 0, error: msg };
  }
}

export async function runAutoSyncCycle(): Promise<void> {
  if (syncRunning) return;
  syncRunning = true;
  try {
    const db = getActiveDb();
    const peers = await db.queryAll<{ id: number }>(`SELECT id FROM sync_peers WHERE auto_sync = 1`);
    for (const p of peers) {
      await syncWithPeer(p.id);
    }
  } catch {
    // non-fatal background sync guard
  } finally {
    syncRunning = false;
  }
}

export function startAutoSyncScheduler(): void {
  if (syncTimer) clearInterval(syncTimer);
  const reg = getRegistry();
  const ms = Math.max(15, Number(reg.autoSyncIntervalSec) || 60) * 1000;
  syncTimer = setInterval(() => {
    void runAutoSyncCycle();
  }, ms);
}

export function updateAutoSyncInterval(sec: number): void {
  const reg = getRegistry();
  reg.autoSyncIntervalSec = Math.max(15, Math.min(3600, Number(sec) || 60));
  saveRegistry(reg);
  startAutoSyncScheduler();
}
