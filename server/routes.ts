import crypto from 'crypto';
import fs from 'fs';
import { Router, type Request, type Response } from 'express';
import {
  applyHolidayList,
  generateSmartReport,
  getDashboardSummary,
  getTimesheetData,
  ingestPunches,
  loadWorkingCache,
  parseICS,
  parsePunchLine,
  parsePunchObject,
} from './attendanceService.ts';
import {
  clearAllSessions,
  createAuthSession,
  extractBearerToken,
  getSetting,
  logUserOperation,
  parsePerms,
  requireAdminOnly,
  requireApiKey,
  requireAuth,
  requirePerm,
  revokeAuthSession,
  setSetting,
  userCan,
} from './authMiddleware.ts';
import {
  encryptBackupBuffer,
  generateApiKey,
  hashPassword,
  verifyPassword,
} from './cryptoUtil.ts';
import {
  cloneDatabaseBetweenProfiles,
  createOrLinkDatabaseProfile,
  createServerBackup,
  deleteServerBackup,
  getActiveDb,
  getDataDir,
  getRegistry,
  importSqliteUploadAsProfile,
  listServerBackups,
  maskProfileForClient,
  removeDatabaseProfile,
  repairDatabaseAudit,
  resolveSafeBackupPath,
  runDatabaseAudit,
  switchActiveDatabase,
  testMysqlConnection,
} from './dbManager.ts';
import { ensureDatabaseSchema } from './schema.ts';
import { buildHostingPackageZip } from './zipUtil.ts';
import {
  applyRemoteBatch,
  broadcastEvent,
  recordSyncChange,
  registerSseClient,
  runAutoSyncCycle,
  syncWithPeer,
  unregisterSseClient,
  updateAutoSyncInterval,
  validateSafeHttpUrl,
} from './syncEngine.ts';
import {
  addDaysStr,
  calcLateMins,
  calcOtMins,
  DAY_NAMES_AR,
  fsec,
  isWorkingDay,
  parseD,
  ymd,
} from '../src/shared/attendanceMath.ts';

export const apiRouter = Router();

const asyncHandler =
  (fn: (req: Request, res: Response) => Promise<any>) =>
  (req: Request, res: Response) => {
    Promise.resolve(fn(req, res)).catch((err: any) => {
      console.error('[API Error]', req.method, req.path, err);
      res.status(400).json({ error: err?.message || 'حدث خطأ غير متوقع' });
    });
  };

function deptScopeOf(req: Request): number | null {
  const d = req.authSession?.user?.dept_id;
  return d ? Number(d) : null;
}

/* ==================== HEALTH & PUBLIC ==================== */

apiRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const health = await db.healthCheck();
    const reg = getRegistry();
    res.json({
      ok: health.ok,
      version: '4.2-enterprise',
      nodeId: reg.nodeId,
      activeDb: maskProfileForClient(db.profile),
      engine: db.engine,
      dbVersion: health.version,
      latencyMs: health.latencyMs,
    });
  })
);

apiRouter.get(
  '/public',
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const reg = getRegistry();
    const userCountRow = await db.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM system_users`);
    const hasUsers = Number(userCountRow?.c || 0) > 0;
    const keys = ['app_name', 'app_sub', 'org_name', 'org_loc', 'app_logo'];
    const branding: Record<string, string> = {};
    for (const k of keys) branding[k] = await getSetting(k, '');
    res.json({
      hasUsers,
      engine: db.engine,
      activeDbId: db.profile.id,
      activeDbName: db.profile.name,
      nodeId: reg.nodeId,
      branding,
      databases: reg.profiles.map((p) => ({ id: p.id, name: p.name, engine: p.engine, locationType: p.locationType })),
    });
  })
);

/* ==================== AUTH & SETUP ==================== */

apiRouter.post(
  '/auth/setup',
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const cnt = await db.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM system_users`);
    if (Number(cnt?.c || 0) > 0) {
      return res.status(400).json({ error: 'النظام مهيأ مسبقاً ويحتوي على مستخدمين' });
    }
    const { fullName, username, password, workMinutes, monthDays, otMultiplier } = req.body || {};
    if (!fullName?.trim() || !username?.trim() || !password || String(password).length < 6) {
      return res.status(400).json({ error: 'أكمل البيانات المطلوبة (كلمة المرور 6 أحرف على الأقل)' });
    }
    const wm = Number(workMinutes) || 480;
    const md = Number(monthDays) || 30;
    const ot = Number(otMultiplier) || 1.5;

    const hashed = hashPassword(String(password));
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO system_users (username, password, full_name, role, can_add, can_edit, can_delete, is_active, sync_uid, updated_at) VALUES (?,?,?,'Admin',1,1,1,1,?,?)`,
      [username.trim(), hashed, fullName.trim(), `usr|${username.trim()}`, now]
    );
    await setSetting('work_minutes', wm);
    await setSetting('month_days', md);
    await setSetting('ot_multiplier', ot);
    await logUserOperation('INSERT', 'المصادقة', `إنشاء حساب المدير الأول: ${username.trim()}`, username.trim());

    res.json({ ok: true });
  })
);

apiRouter.post(
  '/auth/login',
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { username, password } = req.body || {};
    const u = String(username || '').trim();
    const p = String(password || '');
    if (!u || !p) {
      return res.status(400).json({ error: 'أدخل اسم المستخدم وكلمة المرور' });
    }

    const userRow = await db.queryOne<any>(`SELECT * FROM system_users WHERE username = ?`, [u]);
    if (!userRow || !verifyPassword(p, userRow.password)) {
      await logUserOperation('LOGIN_FAILED', 'المصادقة', `محاولة دخول فاشلة: ${u}`, u || 'مجهول');
      return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    }
    if (!userRow.is_active) {
      await logUserOperation('LOGIN_FAILED', 'المصادقة', `حساب معطل: ${u}`, u);
      return res.status(403).json({ error: 'هذا الحساب معطل من قبل الإدارة' });
    }

    // Upgrade legacy sha256 password hash transparently to scrypt
    if (!String(userRow.password).startsWith('scrypt$')) {
      await db.run(`UPDATE system_users SET password = ? WHERE id = ?`, [hashPassword(p), userRow.id]);
    }

    const roleRow = await db.queryOne<{ perms: string; is_admin: number }>(
      `SELECT perms, is_admin FROM roles WHERE name = ?`,
      [userRow.role]
    );
    const authUser = {
      id: Number(userRow.id),
      username: String(userRow.username),
      full_name: String(userRow.full_name),
      role: String(userRow.role),
      dept_id: userRow.dept_id ? Number(userRow.dept_id) : null,
      is_admin: Boolean(roleRow?.is_admin),
      is_active: Number(userRow.is_active),
      perms: parsePerms(roleRow?.perms),
    };

    const session = await createAuthSession(authUser, String(req.headers['user-agent'] || ''));
    await logUserOperation('LOGIN', 'المصادقة', `دخول المستخدم (${authUser.full_name})`, authUser.username);

    let deptName: string | null = null;
    if (authUser.dept_id) {
      const d = await db.queryOne<{ name: string }>(`SELECT name FROM departments WHERE id = ?`, [authUser.dept_id]);
      deptName = d?.name || null;
    }

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: { ...authUser, dept_name: deptName },
    });
  })
);

apiRouter.post(
  '/auth/logout',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.authSession!.user;
    await logUserOperation('LOGOUT', 'المصادقة', `خروج المستخدم (${user.full_name})`, user.username);
    await revokeAuthSession(extractBearerToken(req));
    res.json({ ok: true });
  })
);

apiRouter.get(
  '/auth/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const user = req.authSession!.user;
    let deptName: string | null = null;
    if (user.dept_id) {
      const d = await db.queryOne<{ name: string }>(`SELECT name FROM departments WHERE id = ?`, [user.dept_id]);
      deptName = d?.name || null;
    }
    res.json({ user: { ...user, dept_name: deptName }, dbId: req.authSession!.dbId });
  })
);

/* ==================== SSE REAL-TIME EVENTS ==================== */

apiRouter.get('/events', requireAuth, (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const clientId = registerSseClient(res, deptScopeOf(req));
  res.write(`data: ${JSON.stringify({ event: 'connected', clientId })}\n\n`);

  const keepAlive = setInterval(() => {
    res.write(`: ping\n\n`);
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unregisterSseClient(clientId);
  });
});

/* ==================== DASHBOARD ==================== */

apiRouter.get(
  '/dashboard',
  requireAuth,
  requirePerm('dashboard', 'view'),
  asyncHandler(async (req, res) => {
    const data = await getDashboardSummary(
      deptScopeOf(req),
      typeof req.query.day === 'string' ? req.query.day : undefined,
      typeof req.query.from === 'string' ? req.query.from : undefined,
      typeof req.query.to === 'string' ? req.query.to : undefined
    );
    res.json(data);
  })
);

/* ==================== TIMESHEET & PUNCHES ==================== */

apiRouter.get(
  '/timesheet',
  requireAuth,
  requirePerm('timesheet', 'view'),
  asyncHandler(async (req, res) => {
    const data = await getTimesheetData(deptScopeOf(req), {
      date: typeof req.query.date === 'string' ? req.query.date : undefined,
      deptId: typeof req.query.deptId === 'string' ? req.query.deptId : undefined,
      sectionId: typeof req.query.sectionId === 'string' ? req.query.sectionId : undefined,
      shiftId: typeof req.query.shiftId === 'string' ? req.query.shiftId : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.json(data);
  })
);

apiRouter.post(
  '/timesheet/excuse',
  requireAuth,
  requirePerm('timesheet', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const scope = deptScopeOf(req);
    const { empId, dateFrom, dateTo, timeIn, timeOut, excuseCodeId, notes } = req.body || {};
    if (!empId || !dateFrom || !dateTo || dateTo < dateFrom) {
      return res.status(400).json({ error: 'بيانات الموظف أو التاريخ غير صالحة' });
    }
    const emp = await db.queryOne<any>(`SELECT * FROM employees WHERE id = ?`, [Number(empId)]);
    if (!emp || (scope && Number(emp.dept_id) !== scope)) {
      return res.status(403).json({ error: 'الموظف غير متاح ضمن نطاق صلاحياتك' });
    }
    const shift = emp.shift_id ? await db.queryOne<any>(`SELECT * FROM shifts WHERE id = ?`, [emp.shift_id]) : null;
    const overnight = shift?.shift_type === 'Overnight';
    const fIn = fsec(timeIn);
    const fOut = fsec(timeOut);
    const codeId = excuseCodeId ? Number(excuseCodeId) : null;
    const noteText = String(notes || '').trim();
    const now = new Date().toISOString();

    let curr = parseD(dateFrom);
    const end = parseD(dateTo);
    let count = 0;

    await db.transaction(async () => {
      while (curr <= end && count < 180) {
        const dayStr = ymd(curr);
        const existing = await db.queryOne<any>(
          `SELECT * FROM attendance_logs WHERE emp_id = ? AND att_date = ?`,
          [emp.id, dayStr]
        );
        const finalIn = fIn || existing?.time_in || null;
        const finalOut = fOut || existing?.time_out || null;
        const late = finalIn ? calcLateMins(finalIn, shift?.start_time, shift?.grace_mins || 0, overnight) : 0;
        const ot = finalOut ? calcOtMins(finalOut, shift?.end_time, shift?.ot_after_mins || 0, overnight) : 0;
        const uid = `${emp.enroll_id}|${dayStr}`;

        if (existing) {
          await db.run(
            `UPDATE attendance_logs SET time_in=?, time_out=?, late_mins=?, ot_mins=?, excuse_code_id=?, notes=?, sync_uid=?, updated_at=? WHERE id=?`,
            [finalIn, finalOut, late, ot, codeId, noteText, uid, now, existing.id]
          );
        } else {
          await db.run(
            `INSERT INTO attendance_logs (emp_id, att_date, time_in, time_out, late_mins, ot_mins, excuse_code_id, notes, sync_uid, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
            [emp.id, dayStr, finalIn, finalOut, late, ot, codeId, noteText, uid, now]
          );
        }
        await recordSyncChange(db, 'attendance_logs', uid, 'UPSERT', {
          enroll_id: emp.enroll_id,
          att_date: dayStr,
          time_in: finalIn,
          time_out: finalOut,
          late_mins: late,
          ot_mins: ot,
          excuse_code_id: codeId,
          notes: noteText,
        });
        curr.setDate(curr.getDate() + 1);
        count++;
      }
    });

    await logUserOperation(
      'UPDATE',
      'ورقة الحضور والأعذار',
      `تحديث (${emp.full_name}) من ${dateFrom} إلى ${dateTo} (${count} يوم)`,
      req.authSession!.user.username
    );
    broadcastEvent('timesheet_updated', { empId: emp.id });
    res.json({ ok: true, count });
  })
);

apiRouter.post(
  '/timesheet/punch',
  requireAuth,
  requirePerm('timesheet', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const scope = deptScopeOf(req);
    const { empId, date, time } = req.body || {};
    const emp = await db.queryOne<any>(`SELECT * FROM employees WHERE id = ?`, [Number(empId)]);
    if (!emp || (scope && Number(emp.dept_id) !== scope)) {
      return res.status(403).json({ error: 'الموظف غير متاح ضمن نطاق صلاحياتك' });
    }
    const now = new Date();
    const dStr = date || ymd(now);
    const tStr = fsec(time) || now.toTimeString().slice(0, 8);
    const result = await ingestPunches(
      0,
      [{ enroll: emp.enroll_id, date: dStr, time: tStr }],
      req.authSession!.user.username,
      'بصمة يدوية'
    );
    res.json({ ...result, empName: emp.full_name, date: dStr, time: tStr });
  })
);

/* ==================== EMPLOYEES ==================== */

apiRouter.get(
  '/employees',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const scope = deptScopeOf(req);
    const rows = await db.queryAll<any>(
      `SELECT e.*, d.name AS dept_name, es.name AS status_name, s.name AS shift_name, s.is_rotating AS is_rot, sec.name AS section_name
       FROM employees e
       LEFT JOIN sections sec ON e.section_id = sec.id
       LEFT JOIN departments d ON e.dept_id = d.id
       LEFT JOIN employment_statuses es ON e.status_id = es.id
       LEFT JOIN shifts s ON e.shift_id = s.id
       ${scope ? 'WHERE e.dept_id = ?' : ''}
       ORDER BY e.id`,
      scope ? [scope] : []
    );
    rows.sort(
      (a, b) =>
        (Number(a.enroll_id) || 0) - (Number(b.enroll_id) || 0) ||
        String(a.enroll_id).localeCompare(String(b.enroll_id))
    );
    res.json(rows);
  })
);

apiRouter.post(
  '/employees',
  requireAuth,
  requirePerm('employees', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const scope = deptScopeOf(req);
    const { enroll_id, full_name, dept_id, status_id, shift_id, pay_type, salary, section_id, rot_team } =
      req.body || {};
    if (!enroll_id?.trim() || !full_name?.trim() || !(Number(salary) >= 0)) {
      return res.status(400).json({ error: 'أدخل رقم البصمة والاسم والراتب بشكل صحيح' });
    }
    const finalDept = scope || (dept_id ? Number(dept_id) : null);
    const uid = `emp|${enroll_id.trim()}`;
    const now = new Date().toISOString();

    const r = await db.run(
      `INSERT INTO employees (enroll_id, full_name, dept_id, status_id, shift_id, pay_type, salary, section_id, rot_team, sync_uid, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        enroll_id.trim(),
        full_name.trim(),
        finalDept,
        status_id ? Number(status_id) : null,
        shift_id ? Number(shift_id) : null,
        pay_type || 'monthly',
        Number(salary) || 0,
        section_id ? Number(section_id) : null,
        Number(rot_team) || 1,
        uid,
        now,
      ]
    );
    await recordSyncChange(db, 'employees', uid, 'UPSERT', {
      enroll_id: enroll_id.trim(),
      full_name: full_name.trim(),
      dept_id: finalDept,
      status_id: status_id ? Number(status_id) : null,
      shift_id: shift_id ? Number(shift_id) : null,
      pay_type: pay_type || 'monthly',
      salary: Number(salary) || 0,
      section_id: section_id ? Number(section_id) : null,
      rot_team: Number(rot_team) || 1,
    });
    await logUserOperation('INSERT', 'إدارة الموظفين', `إضافة موظف: ${full_name.trim()} (${enroll_id.trim()})`, req.authSession!.user.username);
    broadcastEvent('employees_updated');
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.put(
  '/employees/:id',
  requireAuth,
  requirePerm('employees', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const scope = deptScopeOf(req);
    const existing = await db.queryOne<any>(`SELECT * FROM employees WHERE id = ?`, [id]);
    if (!existing || (scope && Number(existing.dept_id) !== scope)) {
      return res.status(403).json({ error: 'الموظف غير متاح ضمن نطاق صلاحياتك' });
    }
    const { enroll_id, full_name, dept_id, status_id, shift_id, pay_type, salary, section_id, rot_team } =
      req.body || {};
    if (!enroll_id?.trim() || !full_name?.trim() || !(Number(salary) >= 0)) {
      return res.status(400).json({ error: 'بيانات الموظف غير صالحة' });
    }
    const finalDept = scope || (dept_id ? Number(dept_id) : null);
    const uid = existing.sync_uid || `emp|${enroll_id.trim()}`;
    const now = new Date().toISOString();

    await db.run(
      `UPDATE employees SET enroll_id=?, full_name=?, dept_id=?, status_id=?, shift_id=?, pay_type=?, salary=?, section_id=?, rot_team=?, sync_uid=?, updated_at=? WHERE id=?`,
      [
        enroll_id.trim(),
        full_name.trim(),
        finalDept,
        status_id ? Number(status_id) : null,
        shift_id ? Number(shift_id) : null,
        pay_type || 'monthly',
        Number(salary) || 0,
        section_id ? Number(section_id) : null,
        Number(rot_team) || 1,
        uid,
        now,
        id,
      ]
    );
    await recordSyncChange(db, 'employees', uid, 'UPSERT', {
      enroll_id: enroll_id.trim(),
      full_name: full_name.trim(),
      dept_id: finalDept,
      status_id: status_id ? Number(status_id) : null,
      shift_id: shift_id ? Number(shift_id) : null,
      pay_type: pay_type || 'monthly',
      salary: Number(salary) || 0,
      section_id: section_id ? Number(section_id) : null,
      rot_team: Number(rot_team) || 1,
    });
    await logUserOperation('UPDATE', 'إدارة الموظفين', `تعديل الموظف: ${full_name.trim()}`, req.authSession!.user.username);
    broadcastEvent('employees_updated');
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/employees/:id',
  requireAuth,
  requirePerm('employees', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const scope = deptScopeOf(req);
    const existing = await db.queryOne<any>(`SELECT * FROM employees WHERE id = ?`, [id]);
    if (!existing || (scope && Number(existing.dept_id) !== scope)) {
      return res.status(403).json({ error: 'الموظف غير متاح' });
    }
    await db.transaction(async () => {
      await db.run(`DELETE FROM attendance_logs WHERE emp_id = ?`, [id]);
      await db.run(`DELETE FROM leaves WHERE emp_id = ?`, [id]);
      await db.run(`DELETE FROM employees WHERE id = ?`, [id]);
      await recordSyncChange(db, 'employees', existing.sync_uid || `emp|${existing.enroll_id}`, 'DELETE', {
        enroll_id: existing.enroll_id,
      });
    });
    await logUserOperation('DELETE', 'إدارة الموظفين', `حذف الموظف: ${existing.full_name}`, req.authSession!.user.username);
    broadcastEvent('employees_updated');
    res.json({ ok: true });
  })
);

/* ==================== DEPARTMENTS, SECTIONS, STATUSES ==================== */

apiRouter.get(
  '/departments',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const scope = deptScopeOf(req);
    const depts = await db.queryAll(
      `SELECT d.*, (SELECT COUNT(*) FROM employees e WHERE e.dept_id = d.id) AS emp_count FROM departments d ${
        scope ? 'WHERE d.id = ?' : ''
      } ORDER BY d.name`,
      scope ? [scope] : []
    );
    const sections = await db.queryAll(
      `SELECT s.*, d.name AS dept_name, (SELECT COUNT(*) FROM employees e WHERE e.section_id = s.id) AS emp_count
       FROM sections s JOIN departments d ON d.id = s.dept_id ${scope ? 'WHERE s.dept_id = ?' : ''} ORDER BY d.name, s.name`,
      scope ? [scope] : []
    );
    const statuses = await db.queryAll(
      `SELECT es.*, (SELECT COUNT(*) FROM employees e WHERE e.status_id = es.id) AS emp_count FROM employment_statuses es ORDER BY es.id`
    );
    res.json({ departments: depts, sections, statuses });
  })
);

apiRouter.post(
  '/departments',
  requireAuth,
  requirePerm('depts_statuses', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { code, name } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'اسم القسم مطلوب' });
    const uid = `dept|${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const r = await db.run(
      `INSERT INTO departments (code, name, sync_uid, updated_at) VALUES (?,?,?,?)`,
      [String(code || '').trim(), name.trim(), uid, now]
    );
    await recordSyncChange(db, 'departments', uid, 'UPSERT', { code: String(code || '').trim(), name: name.trim() });
    await logUserOperation('INSERT', 'الأقسام', `إضافة قسم: ${name.trim()}`, req.authSession!.user.username);
    broadcastEvent('depts_updated');
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.put(
  '/departments/:id',
  requireAuth,
  requirePerm('depts_statuses', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const { code, name } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'اسم القسم مطلوب' });
    const ex = await db.queryOne<any>(`SELECT * FROM departments WHERE id = ?`, [id]);
    if (!ex) return res.status(404).json({ error: 'القسم غير موجود' });
    const uid = ex.sync_uid || `dept|${id}`;
    await db.run(`UPDATE departments SET code=?, name=?, sync_uid=?, updated_at=? WHERE id=?`, [
      String(code || '').trim(),
      name.trim(),
      uid,
      new Date().toISOString(),
      id,
    ]);
    await recordSyncChange(db, 'departments', uid, 'UPSERT', { code: String(code || '').trim(), name: name.trim() });
    await logUserOperation('UPDATE', 'الأقسام', `تعديل القسم: ${name.trim()}`, req.authSession!.user.username);
    broadcastEvent('depts_updated');
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/departments/:id',
  requireAuth,
  requirePerm('depts_statuses', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const cnt = await db.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM employees WHERE dept_id = ?`, [id]);
    if (Number(cnt?.c || 0) > 0) return res.status(400).json({ error: 'لا يمكن حذف قسم يحتوي على موظفين' });
    const ex = await db.queryOne<any>(`SELECT * FROM departments WHERE id = ?`, [id]);
    await db.run(`DELETE FROM sections WHERE dept_id = ?`, [id]);
    await db.run(`DELETE FROM departments WHERE id = ?`, [id]);
    if (ex?.sync_uid) await recordSyncChange(db, 'departments', ex.sync_uid, 'DELETE', { name: ex.name });
    await logUserOperation('DELETE', 'الأقسام', `حذف القسم: ${ex?.name || id}`, req.authSession!.user.username);
    broadcastEvent('depts_updated');
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/sections',
  requireAuth,
  requirePerm('depts_statuses', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { dept_id, code, name } = req.body || {};
    if (!dept_id || !name?.trim()) return res.status(400).json({ error: 'اختر القسم وأدخل اسم الشعبة' });
    const uid = `sec|${crypto.randomUUID()}`;
    const cleanCode = String(code || '').trim();
    const r = await db.run(
      `INSERT INTO sections (dept_id, code, name, sync_uid, updated_at) VALUES (?,?,?,?,?)`,
      [Number(dept_id), cleanCode, name.trim(), uid, new Date().toISOString()]
    );
    await recordSyncChange(db, 'sections', uid, 'UPSERT', { dept_id: Number(dept_id), code: cleanCode, name: name.trim() });
    await logUserOperation('INSERT', 'الشعب', `إضافة الشعبة: ${name.trim()}`, req.authSession!.user.username);
    broadcastEvent('depts_updated');
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.put(
  '/sections/:id',
  requireAuth,
  requirePerm('depts_statuses', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const { dept_id, code, name } = req.body || {};
    if (!dept_id || !name?.trim()) return res.status(400).json({ error: 'اختر القسم وأدخل اسم الشعبة' });
    const ex = await db.queryOne<any>(`SELECT * FROM sections WHERE id = ?`, [id]);
    if (!ex) return res.status(404).json({ error: 'الشعبة غير موجودة' });
    const uid = ex.sync_uid || `sec|${id}`;
    const cleanCode = code !== undefined ? String(code || '').trim() : String(ex.code || '');
    await db.run(`UPDATE sections SET dept_id=?, code=?, name=?, sync_uid=?, updated_at=? WHERE id=?`, [
      Number(dept_id),
      cleanCode,
      name.trim(),
      uid,
      new Date().toISOString(),
      id,
    ]);
    await recordSyncChange(db, 'sections', uid, 'UPSERT', { dept_id: Number(dept_id), code: cleanCode, name: name.trim() });
    await logUserOperation('UPDATE', 'الشعب', `تعديل الشعبة: ${name.trim()}`, req.authSession!.user.username);
    broadcastEvent('depts_updated');
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/sections/:id',
  requireAuth,
  requirePerm('depts_statuses', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const cnt = await db.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM employees WHERE section_id = ?`, [id]);
    if (Number(cnt?.c || 0) > 0) return res.status(400).json({ error: 'لا يمكن حذف شعبة فيها موظفون' });
    const ex = await db.queryOne<any>(`SELECT * FROM sections WHERE id = ?`, [id]);
    await db.run(`DELETE FROM sections WHERE id = ?`, [id]);
    if (ex?.sync_uid) await recordSyncChange(db, 'sections', ex.sync_uid, 'DELETE', { name: ex.name });
    await logUserOperation('DELETE', 'الشعب', `حذف الشعبة ${ex?.name || id}`, req.authSession!.user.username);
    broadcastEvent('depts_updated');
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/statuses',
  requireAuth,
  requirePerm('depts_statuses', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { name, pay_rule } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'اسم الصفة مطلوب' });
    const uid = `st|${crypto.randomUUID()}`;
    const rule = pay_rule || 'monthly';
    const r = await db.run(
      `INSERT INTO employment_statuses (name, pay_rule, sync_uid, updated_at) VALUES (?,?,?,?)`,
      [name.trim(), rule, uid, new Date().toISOString()]
    );
    await recordSyncChange(db, 'employment_statuses', uid, 'UPSERT', { name: name.trim(), pay_rule: rule });
    await logUserOperation('INSERT', 'صفات العمل', `إضافة: ${name.trim()}`, req.authSession!.user.username);
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.put(
  '/statuses/:id',
  requireAuth,
  requirePerm('depts_statuses', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const { name, pay_rule } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'اسم الصفة مطلوب' });
    const ex = await db.queryOne<any>(`SELECT * FROM employment_statuses WHERE id = ?`, [id]);
    if (!ex) return res.status(404).json({ error: 'الصفة غير موجودة' });
    const uid = ex.sync_uid || `st|${id}`;
    const rule = pay_rule || 'monthly';
    await db.run(`UPDATE employment_statuses SET name=?, pay_rule=?, sync_uid=?, updated_at=? WHERE id=?`, [
      name.trim(),
      rule,
      uid,
      new Date().toISOString(),
      id,
    ]);
    await recordSyncChange(db, 'employment_statuses', uid, 'UPSERT', { name: name.trim(), pay_rule: rule });
    await logUserOperation('UPDATE', 'صفات العمل', `تعديل: ${name.trim()}`, req.authSession!.user.username);
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/statuses/:id',
  requireAuth,
  requirePerm('depts_statuses', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const cnt = await db.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM employees WHERE status_id = ?`, [id]);
    if (Number(cnt?.c || 0) > 0) return res.status(400).json({ error: 'لا يمكن حذف صفة مرتبطة بموظفين' });
    const ex = await db.queryOne<any>(`SELECT * FROM employment_statuses WHERE id = ?`, [id]);
    await db.run(`DELETE FROM employment_statuses WHERE id = ?`, [id]);
    if (ex?.sync_uid) await recordSyncChange(db, 'employment_statuses', ex.sync_uid, 'DELETE', { name: ex.name });
    await logUserOperation('DELETE', 'صفات العمل', `حذف صفة ${ex?.name || id}`, req.authSession!.user.username);
    res.json({ ok: true });
  })
);

/* ==================== SHIFTS ==================== */

apiRouter.get(
  '/shifts',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const shifts = await db.queryAll<any>(
      `SELECT s.*, (SELECT COUNT(*) FROM employees e WHERE e.shift_id = s.id) AS emp_count FROM shifts s ORDER BY s.id`
    );
    const days = await db.queryAll<{ shift_id: number; day_of_week: number; is_working: number }>(
      `SELECT shift_id, day_of_week, is_working FROM shift_days ORDER BY day_of_week`
    );
    const daysByShift: Record<number, number[]> = {};
    for (const d of days) {
      if (!daysByShift[d.shift_id]) daysByShift[d.shift_id] = [];
      if (d.is_working === 1) daysByShift[d.shift_id].push(d.day_of_week);
    }
    res.json(
      shifts.map((s) => ({
        ...s,
        workingDays: daysByShift[s.id] || [0, 1, 2, 3, 4],
      }))
    );
  })
);

apiRouter.post(
  '/shifts',
  requireAuth,
  requirePerm('shifts', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const b = req.body || {};
    if (!b.name?.trim() || !b.start_time || !b.end_time) {
      return res.status(400).json({ error: 'أكمل اسم الوردية ووقت البداية والنهاية' });
    }
    const uid = `sh|${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const slots = Array.isArray(b.rot_cps) ? b.rot_cps : [];
    const workingDays: number[] = b.is_rotating ? [0, 1, 2, 3, 4, 5, 6] : Array.isArray(b.workingDays) ? b.workingDays : [0, 1, 2, 3, 4];

    let shiftId = 0;
    const shiftPayload = {
      name: b.name.trim(),
      shift_type: b.shift_type || 'Normal',
      start_time: b.start_time,
      end_time: b.end_time,
      grace_mins: Number(b.grace_mins ?? 15),
      ot_after_mins: Number(b.ot_after_mins ?? 30),
      is_rotating: b.is_rotating ? 1 : 0,
      rot_on: Number(b.rot_on || 2),
      rot_off: Number(b.rot_off || 2),
      rot_teams: Number(b.rot_teams || 4),
      rot_anchor: b.rot_anchor || null,
      rot_absent_days: Number(b.rot_absent_days || 4),
      rot_tol: Number(b.rot_tol ?? 30),
      rot_cps: JSON.stringify(slots),
      apply_holidays: b.apply_holidays === false || b.apply_holidays === 0 ? 0 : 1,
      punch_before: Number(b.punch_before ?? 30),
      miss_policy: b.miss_policy || 'flag',
    };

    await db.transaction(async () => {
      const r = await db.run(
        `INSERT INTO shifts (name, shift_type, start_time, end_time, grace_mins, ot_after_mins, is_rotating, rot_on, rot_off, rot_teams, rot_anchor, rot_absent_days, rot_tol, rot_cps, apply_holidays, punch_before, miss_policy, sync_uid, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          shiftPayload.name,
          shiftPayload.shift_type,
          shiftPayload.start_time,
          shiftPayload.end_time,
          shiftPayload.grace_mins,
          shiftPayload.ot_after_mins,
          shiftPayload.is_rotating,
          shiftPayload.rot_on,
          shiftPayload.rot_off,
          shiftPayload.rot_teams,
          shiftPayload.rot_anchor,
          shiftPayload.rot_absent_days,
          shiftPayload.rot_tol,
          shiftPayload.rot_cps,
          shiftPayload.apply_holidays,
          shiftPayload.punch_before,
          shiftPayload.miss_policy,
          uid,
          now,
        ]
      );
      shiftId = r.lastInsertRowid;
      for (let i = 0; i < 7; i++) {
        await db.run(
          `INSERT INTO shift_days (shift_id, day_of_week, is_working, sync_uid, updated_at) VALUES (?,?,?,?,?)`,
          [shiftId, i, workingDays.includes(i) ? 1 : 0, `sd|${shiftId}|${i}`, now]
        );
      }
      await recordSyncChange(db, 'shifts', uid, 'UPSERT', shiftPayload);
    });
    await logUserOperation('INSERT', 'إدارة الدوام', `إضافة وردية: ${b.name.trim()}`, req.authSession!.user.username);
    broadcastEvent('shifts_updated');
    res.json({ id: shiftId });
  })
);

apiRouter.put(
  '/shifts/:id',
  requireAuth,
  requirePerm('shifts', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const b = req.body || {};
    if (!b.name?.trim() || !b.start_time || !b.end_time) {
      return res.status(400).json({ error: 'أكمل الحقول المطلوبة' });
    }
    const ex = await db.queryOne<any>(`SELECT sync_uid FROM shifts WHERE id = ?`, [id]);
    if (!ex) return res.status(404).json({ error: 'الوردية غير موجودة' });
    const uid = ex.sync_uid || `sh|${id}`;
    const slots = Array.isArray(b.rot_cps) ? b.rot_cps : [];
    const workingDays: number[] = b.is_rotating ? [0, 1, 2, 3, 4, 5, 6] : Array.isArray(b.workingDays) ? b.workingDays : [0, 1, 2, 3, 4];
    const now = new Date().toISOString();

    const shiftPayload = {
      name: b.name.trim(),
      shift_type: b.shift_type || 'Normal',
      start_time: b.start_time,
      end_time: b.end_time,
      grace_mins: Number(b.grace_mins ?? 15),
      ot_after_mins: Number(b.ot_after_mins ?? 30),
      is_rotating: b.is_rotating ? 1 : 0,
      rot_on: Number(b.rot_on || 2),
      rot_off: Number(b.rot_off || 2),
      rot_teams: Number(b.rot_teams || 4),
      rot_anchor: b.rot_anchor || null,
      rot_absent_days: Number(b.rot_absent_days || 4),
      rot_tol: Number(b.rot_tol ?? 30),
      rot_cps: JSON.stringify(slots),
      apply_holidays: b.apply_holidays === false || b.apply_holidays === 0 ? 0 : 1,
      punch_before: Number(b.punch_before ?? 30),
      miss_policy: b.miss_policy || 'flag',
    };

    await db.transaction(async () => {
      await db.run(
        `UPDATE shifts SET name=?, shift_type=?, start_time=?, end_time=?, grace_mins=?, ot_after_mins=?, is_rotating=?, rot_on=?, rot_off=?, rot_teams=?, rot_anchor=?, rot_absent_days=?, rot_tol=?, rot_cps=?, apply_holidays=?, punch_before=?, miss_policy=?, sync_uid=?, updated_at=? WHERE id=?`,
        [
          shiftPayload.name,
          shiftPayload.shift_type,
          shiftPayload.start_time,
          shiftPayload.end_time,
          shiftPayload.grace_mins,
          shiftPayload.ot_after_mins,
          shiftPayload.is_rotating,
          shiftPayload.rot_on,
          shiftPayload.rot_off,
          shiftPayload.rot_teams,
          shiftPayload.rot_anchor,
          shiftPayload.rot_absent_days,
          shiftPayload.rot_tol,
          shiftPayload.rot_cps,
          shiftPayload.apply_holidays,
          shiftPayload.punch_before,
          shiftPayload.miss_policy,
          uid,
          now,
          id,
        ]
      );
      await db.run(`DELETE FROM shift_days WHERE shift_id = ?`, [id]);
      for (let i = 0; i < 7; i++) {
        await db.run(
          `INSERT INTO shift_days (shift_id, day_of_week, is_working, sync_uid, updated_at) VALUES (?,?,?,?,?)`,
          [id, i, workingDays.includes(i) ? 1 : 0, `sd|${id}|${i}`, now]
        );
      }
      await recordSyncChange(db, 'shifts', uid, 'UPSERT', shiftPayload);
    });
    await logUserOperation('UPDATE', 'إدارة الدوام', `تعديل الوردية: ${b.name.trim()}`, req.authSession!.user.username);
    broadcastEvent('shifts_updated');
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/shifts/:id',
  requireAuth,
  requirePerm('shifts', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const ex = await db.queryOne<any>(`SELECT sync_uid, name FROM shifts WHERE id = ?`, [id]);
    await db.transaction(async () => {
      await db.run(`UPDATE employees SET shift_id = NULL WHERE shift_id = ?`, [id]);
      await db.run(`DELETE FROM shift_days WHERE shift_id = ?`, [id]);
      await db.run(`DELETE FROM shifts WHERE id = ?`, [id]);
      if (ex?.sync_uid) await recordSyncChange(db, 'shifts', ex.sync_uid, 'DELETE', { name: ex.name });
    });
    await logUserOperation('DELETE', 'إدارة الدوام', `حذف الوردية ${ex?.name || id}`, req.authSession!.user.username);
    broadcastEvent('shifts_updated');
    res.json({ ok: true });
  })
);

/* ==================== EXCUSE CODES ==================== */

apiRouter.get(
  '/excuse-codes',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    res.json(await db.queryAll(`SELECT * FROM excuse_codes ORDER BY id`));
  })
);

apiRouter.post(
  '/excuse-codes',
  requireAuth,
  requirePerm('excuse_codes', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { code, name, is_paid, clear_late, clear_absent } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'اسم نوع الإجازة أو العذر مطلوب' });
    const finalCode = String(code || '').trim() || `EX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const uid = `ec|${crypto.randomUUID()}`;
    const paid = is_paid ? 1 : 0;
    const cl = clear_late ? 1 : 0;
    const ca = clear_absent ? 1 : 0;
    const r = await db.run(
      `INSERT INTO excuse_codes (code, name, is_paid, clear_late, clear_absent, sync_uid, updated_at) VALUES (?,?,?,?,?,?,?)`,
      [finalCode, name.trim(), paid, cl, ca, uid, new Date().toISOString()]
    );
    await recordSyncChange(db, 'excuse_codes', uid, 'UPSERT', {
      code: finalCode,
      name: name.trim(),
      is_paid: paid,
      clear_late: cl,
      clear_absent: ca,
    });
    await logUserOperation('INSERT', 'أنواع الإجازات والأعذار', `إضافة: ${name.trim()}`, req.authSession!.user.username);
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.put(
  '/excuse-codes/:id',
  requireAuth,
  requirePerm('excuse_codes', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const { code, name, is_paid, clear_late, clear_absent } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'اسم نوع الإجازة أو العذر مطلوب' });
    const ex = await db.queryOne<any>(`SELECT * FROM excuse_codes WHERE id = ?`, [id]);
    if (!ex) return res.status(404).json({ error: 'النوع غير موجود' });
    const finalCode = String(code || '').trim() || String(ex.code || '') || `EX-${id}`;
    const uid = ex.sync_uid || `ec|${id}`;
    const paid = is_paid ? 1 : 0;
    const cl = clear_late ? 1 : 0;
    const ca = clear_absent ? 1 : 0;
    await db.run(
      `UPDATE excuse_codes SET code=?, name=?, is_paid=?, clear_late=?, clear_absent=?, sync_uid=?, updated_at=? WHERE id=?`,
      [finalCode, name.trim(), paid, cl, ca, uid, new Date().toISOString(), id]
    );
    await recordSyncChange(db, 'excuse_codes', uid, 'UPSERT', {
      code: finalCode,
      name: name.trim(),
      is_paid: paid,
      clear_late: cl,
      clear_absent: ca,
    });
    await logUserOperation('UPDATE', 'أنواع الإجازات والأعذار', `تعديل: ${name.trim()}`, req.authSession!.user.username);
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/excuse-codes/:id',
  requireAuth,
  requirePerm('excuse_codes', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const ex = await db.queryOne<any>(`SELECT sync_uid, name FROM excuse_codes WHERE id = ?`, [id]);
    await db.run(`DELETE FROM excuse_codes WHERE id = ?`, [id]);
    if (ex?.sync_uid) await recordSyncChange(db, 'excuse_codes', ex.sync_uid, 'DELETE', { name: ex.name });
    await logUserOperation('DELETE', 'أنواع الإجازات والأعذار', `حذف النوع ${ex?.name || id}`, req.authSession!.user.username);
    res.json({ ok: true });
  })
);

/* ==================== LEAVES & REQUESTS ==================== */

apiRouter.get(
  '/leaves',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const scope = deptScopeOf(req);
    const rows = await db.queryAll(
      `SELECT l.*, e.full_name, e.enroll_id, e.dept_id, ec.name AS excuse_name, ec.is_paid
       FROM leaves l
       JOIN employees e ON l.emp_id = e.id
       JOIN excuse_codes ec ON l.excuse_code_id = ec.id
       ${scope ? 'WHERE e.dept_id = ?' : ''}
       ORDER BY l.id DESC LIMIT 500`,
      scope ? [scope] : []
    );
    res.json(rows);
  })
);

apiRouter.post(
  '/leaves',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.authSession!.user;
    if (!userCan(user, 'leaves', 'add') && !userCan(user, 'leave_requests', 'add')) {
      return res.status(403).json({ error: 'ليس لديك صلاحية تقديم طلب إجازة' });
    }
    const db = getActiveDb();
    const scope = deptScopeOf(req);
    const { emp_id, excuse_code_id, date_from, date_to, reason } = req.body || {};
    if (!emp_id || !excuse_code_id || !date_from || !date_to || date_to < date_from) {
      return res.status(400).json({ error: 'بيانات طلب الإجازة غير صالحة' });
    }
    const emp = await db.queryOne<any>(`SELECT * FROM employees WHERE id = ?`, [Number(emp_id)]);
    if (!emp || (scope && Number(emp.dept_id) !== scope)) {
      return res.status(403).json({ error: 'الموظف غير متاح ضمن نطاق صلاحياتك' });
    }
    const overlap = await db.queryOne<{ id: number }>(
      `SELECT id FROM leaves WHERE emp_id = ? AND status IN ('Pending','Approved') AND date_from <= ? AND date_to >= ?`,
      [emp.id, date_to, date_from]
    );
    if (overlap) {
      return res.status(400).json({ error: 'يوجد طلب إجازة متداخل مع هذه الفترة لنفس الموظف' });
    }
    const nowStr = new Date().toLocaleString('sv-SE');
    const uid = `lv|${crypto.randomUUID()}`;
    const r = await db.run(
      `INSERT INTO leaves (emp_id, excuse_code_id, date_from, date_to, reason, status, requested_by, requested_at, sync_uid, updated_at) VALUES (?,?,?,?,?,'Pending',?,?,?,?)`,
      [emp.id, Number(excuse_code_id), date_from, date_to, String(reason || '').trim(), user.username, nowStr, uid, new Date().toISOString()]
    );
    await recordSyncChange(db, 'leaves', uid, 'UPSERT', {
      emp_id: emp.id,
      excuse_code_id: Number(excuse_code_id),
      date_from,
      date_to,
      reason: String(reason || '').trim(),
      status: 'Pending',
      requested_by: user.username,
      requested_at: nowStr,
    });
    const ec = await db.queryOne<{ name: string }>(`SELECT name FROM excuse_codes WHERE id = ?`, [Number(excuse_code_id)]);
    await db.run(
      `INSERT INTO notifications (title, body, level, tab, is_read, created_at) VALUES (?,?,?,?,0,?)`,
      ['طلب إجازة جديد', `${emp.full_name} — ${ec?.name || ''} (${date_from} → ${date_to})`, 'warning', 'leaves', nowStr]
    );
    await logUserOperation('INSERT', 'الإجازات', `طلب إجازة للموظف ${emp.full_name} من ${date_from} إلى ${date_to}`, user.username);
    broadcastEvent('leaves_updated');
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.post(
  '/leaves/:id/approve',
  requireAuth,
  requirePerm('leaves', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const scope = deptScopeOf(req);
    const lv = await db.queryOne<any>(
      `SELECT l.*, e.dept_id, e.full_name, e.enroll_id FROM leaves l JOIN employees e ON l.emp_id = e.id WHERE l.id = ?`,
      [id]
    );
    if (!lv) return res.status(404).json({ error: 'الطلب غير موجود' });
    if (scope && Number(lv.dept_id) !== scope) return res.status(403).json({ error: 'خارج نطاق صلاحياتك' });

    const nowStr = new Date().toLocaleString('sv-SE');
    const nowIso = new Date().toISOString();
    const lvUid = lv.sync_uid || `lv|${id}`;

    await db.transaction(async () => {
      await db.run(`UPDATE leaves SET status='Approved', decided_by=?, decided_at=?, sync_uid=?, updated_at=? WHERE id=?`, [
        req.authSession!.user.username,
        nowStr,
        lvUid,
        nowIso,
        id,
      ]);
      await recordSyncChange(db, 'leaves', lvUid, 'UPSERT', {
        emp_id: lv.emp_id,
        excuse_code_id: lv.excuse_code_id,
        date_from: lv.date_from,
        date_to: lv.date_to,
        reason: lv.reason,
        status: 'Approved',
        decided_by: req.authSession!.user.username,
        decided_at: nowStr,
      });
      let curr = parseD(lv.date_from);
      const end = parseD(lv.date_to);
      let guard = 0;
      while (curr <= end && guard++ < 180) {
        const dStr = ymd(curr);
        const uid = `${lv.enroll_id}|${dStr}`;
        const ex = await db.queryOne<any>(
          `SELECT * FROM attendance_logs WHERE emp_id = ? AND att_date = ?`,
          [lv.emp_id, dStr]
        );
        if (ex) {
          await db.run(`UPDATE attendance_logs SET excuse_code_id=?, notes=?, sync_uid=?, updated_at=? WHERE id=?`, [
            lv.excuse_code_id,
            lv.reason || 'إجازة معتمدة',
            uid,
            nowIso,
            ex.id,
          ]);
        } else {
          await db.run(
            `INSERT INTO attendance_logs (emp_id, att_date, excuse_code_id, notes, sync_uid, updated_at) VALUES (?,?,?,?,?,?)`,
            [lv.emp_id, dStr, lv.excuse_code_id, lv.reason || 'إجازة معتمدة', uid, nowIso]
          );
        }
        await recordSyncChange(db, 'attendance_logs', uid, 'UPSERT', {
          enroll_id: lv.enroll_id,
          att_date: dStr,
          time_in: ex?.time_in ?? null,
          time_out: ex?.time_out ?? null,
          late_mins: ex?.late_mins ?? 0,
          ot_mins: ex?.ot_mins ?? 0,
          excuse_code_id: lv.excuse_code_id,
          notes: lv.reason || 'إجازة معتمدة',
        });
        curr.setDate(curr.getDate() + 1);
      }
      await db.run(
        `INSERT INTO notifications (title, body, level, tab, is_read, created_at, for_dept) VALUES (?,?,?,?,0,?,?)`,
        ['تمت الموافقة على طلب الإجازة', `${lv.full_name} — ${lv.date_from} → ${lv.date_to}`, 'success', 'leave_requests', nowStr, lv.dept_id]
      );
    });

    await logUserOperation('UPDATE', 'الإجازات', `الموافقة على طلب إجازة ${id}`, req.authSession!.user.username);
    broadcastEvent('leaves_updated');
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/leaves/:id/reject',
  requireAuth,
  requirePerm('leaves', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const lv = await db.queryOne<any>(
      `SELECT l.*, e.dept_id, e.full_name FROM leaves l JOIN employees e ON l.emp_id = e.id WHERE l.id = ?`,
      [id]
    );
    if (!lv) return res.status(404).json({ error: 'الطلب غير موجود' });
    const nowStr = new Date().toLocaleString('sv-SE');
    const lvUid = lv.sync_uid || `lv|${id}`;
    await db.run(`UPDATE leaves SET status='Rejected', decided_by=?, decided_at=?, sync_uid=?, updated_at=? WHERE id=?`, [
      req.authSession!.user.username,
      nowStr,
      lvUid,
      new Date().toISOString(),
      id,
    ]);
    await recordSyncChange(db, 'leaves', lvUid, 'UPSERT', {
      emp_id: lv.emp_id,
      excuse_code_id: lv.excuse_code_id,
      date_from: lv.date_from,
      date_to: lv.date_to,
      status: 'Rejected',
      decided_by: req.authSession!.user.username,
      decided_at: nowStr,
    });
    await db.run(
      `INSERT INTO notifications (title, body, level, tab, is_read, created_at, for_dept) VALUES (?,?,?,?,0,?,?)`,
      ['تم رفض طلب الإجازة', `${lv.full_name} — ${lv.date_from} → ${lv.date_to}`, 'danger', 'leave_requests', nowStr, lv.dept_id]
    );
    await logUserOperation('UPDATE', 'الإجازات', `رفض طلب إجازة ${id}`, req.authSession!.user.username);
    broadcastEvent('leaves_updated');
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/leaves/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const lv = await db.queryOne<any>(`SELECT * FROM leaves WHERE id = ?`, [id]);
    if (!lv || lv.status !== 'Pending') return res.status(400).json({ error: 'لا يمكن إلغاء طلب تمت معالجته' });
    const user = req.authSession!.user;
    if (!user.is_admin && lv.requested_by !== user.username) {
      return res.status(403).json({ error: 'لا تملك صلاحية إلغاء هذا الطلب' });
    }
    await db.run(`DELETE FROM leaves WHERE id = ? AND status = 'Pending'`, [id]);
    if (lv.sync_uid) await recordSyncChange(db, 'leaves', lv.sync_uid, 'DELETE', { id });
    await logUserOperation('DELETE', 'الإجازات', `إلغاء طلب إجازة ${id}`, user.username);
    broadcastEvent('leaves_updated');
    res.json({ ok: true });
  })
);

apiRouter.get(
  '/leaves/:id/document',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const mode = req.query.mode === 'order' ? 'order' : 'form';
    const l = await db.queryOne<any>(`SELECT * FROM leaves WHERE id = ?`, [id]);
    if (!l) return res.status(404).json({ error: 'الطلب غير موجود' });
    if (mode === 'order' && l.status !== 'Approved') {
      return res.status(400).json({ error: 'يُطبع الأمر الإداري للطلبات الموافق عليها فقط' });
    }
    const e = await db.queryOne<any>(
      `SELECT e.*, d.name AS dept_name, sec.name AS section_name, es.name AS status_name, s.name AS shift_name
       FROM employees e LEFT JOIN departments d ON e.dept_id=d.id LEFT JOIN sections sec ON e.section_id=sec.id
       LEFT JOIN employment_statuses es ON e.status_id=es.id LEFT JOIN shifts s ON e.shift_id=s.id WHERE e.id = ?`,
      [l.emp_id]
    );
    const ec = await db.queryOne<any>(`SELECT * FROM excuse_codes WHERE id = ?`, [l.excuse_code_id]);
    if (!e || !ec) return res.status(404).json({ error: 'بيانات الموظف أو نوع الإجازة غير مكتملة' });

    const cache = await loadWorkingCache(db);
    let days = 0;
    let workDays = 0;
    for (let d = l.date_from; d <= l.date_to; d = addDaysStr(d, 1)) {
      days++;
      if (isWorkingDay(d, e.shift_id, e.rot_team, cache).working) workDays++;
    }
    let ret = addDaysStr(l.date_to, 1);
    let guard = 0;
    while (guard++ < 60 && !isWorkingDay(ret, e.shift_id, e.rot_team, cache).working) {
      ret = addDaysStr(ret, 1);
    }

    if (mode === 'order' && !l.order_no) {
      const y = new Date().getFullYear();
      const seq = Number(await getSetting(`order_seq_${y}`, '0')) + 1;
      await setSetting(`order_seq_${y}`, seq);
      l.order_no = `${seq}/${y}`;
      l.order_date = ymd(new Date());
      await db.run(`UPDATE leaves SET order_no = ?, order_date = ? WHERE id = ?`, [l.order_no, l.order_date, id]);
    }

    const reqUser = l.requested_by
      ? await db.queryOne<{ full_name: string }>(`SELECT full_name FROM system_users WHERE username = ?`, [l.requested_by])
      : null;

    const printSettings = {
      app_name: await getSetting('app_name', 'نظام إدارة الحضور والانصراف'),
      org_name: await getSetting('org_name', ''),
      org_loc: await getSetting('org_loc', ''),
      app_logo: await getSetting('app_logo', ''),
      order_signer: await getSetting('order_signer', ''),
      order_title: await getSetting('order_title', 'المدير المسؤول'),
      order_cc: await getSetting('order_cc', 'القسم المعني، الشعبة، الملف الشخصي'),
      order_text:
        (await getSetting('order_text', '')) ||
        'استناداً إلى الصلاحيات المخولة وبناءً على طلب رئيس القسم وموافقة الإدارة، تقرر منح الموظف ({name}) المنتسب إلى ({dept} - {section}) إجازة ({type}) لمدة ({days}) يوماً اعتباراً من {from} ولغاية {to}، على أن يباشر عمله بتاريخ {return}. وينفذ هذا الأمر من تاريخ صدوره.',
    };

    res.json({
      leave: l,
      employee: e,
      excuseCode: ec,
      days,
      workDays,
      returnDate: ret,
      returnDayName: DAY_NAMES_AR[parseD(ret).getDay()],
      requesterName: reqUser?.full_name || l.requested_by || '-',
      printSettings,
    });
  })
);

/* ==================== HOLIDAYS ==================== */

apiRouter.get(
  '/holidays',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    res.json(await db.queryAll(`SELECT * FROM holidays ORDER BY approved ASC, hol_date DESC`));
  })
);

apiRouter.post(
  '/holidays',
  requireAuth,
  requirePerm('leaves', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { name, hol_date, is_fixed } = req.body || {};
    if (!name?.trim() || !hol_date) return res.status(400).json({ error: 'اسم العطلة والتاريخ مطلوبان' });
    const uid = `hol|${hol_date}`;
    const r = await db.run(
      `INSERT INTO holidays (name, hol_date, is_fixed, source, approved, sync_uid, updated_at) VALUES (?,?,?,'manual',1,?,?)`,
      [name.trim(), hol_date, is_fixed ? 1 : 0, uid, new Date().toISOString()]
    );
    await recordSyncChange(db, 'holidays', uid, 'UPSERT', {
      name: name.trim(),
      hol_date,
      is_fixed: is_fixed ? 1 : 0,
      source: 'manual',
      approved: 1,
    });
    await logUserOperation('INSERT', 'العطل', `إضافة: ${name.trim()} (${hol_date})`, req.authSession!.user.username);
    broadcastEvent('holidays_updated');
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.post(
  '/holidays/:id/toggle-fixed',
  requireAuth,
  requirePerm('leaves', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const h = await db.queryOne<any>(`SELECT * FROM holidays WHERE id = ?`, [id]);
    if (!h) return res.status(404).json({ error: 'العطلة غير موجودة' });
    const nextFixed = h.is_fixed ? 0 : 1;
    const uid = h.sync_uid || `hol|${h.hol_date}`;
    await db.run(`UPDATE holidays SET is_fixed = ?, source = 'manual', sync_uid = ?, updated_at = ? WHERE id = ?`, [
      nextFixed,
      uid,
      new Date().toISOString(),
      id,
    ]);
    await recordSyncChange(db, 'holidays', uid, 'UPSERT', {
      name: h.name,
      hol_date: h.hol_date,
      is_fixed: nextFixed,
      source: 'manual',
      approved: h.approved ?? 1,
    });
    broadcastEvent('holidays_updated');
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/holidays/:id/approve',
  requireAuth,
  requirePerm('leaves', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const h = await db.queryOne<any>(`SELECT * FROM holidays WHERE id = ?`, [id]);
    const uid = h?.sync_uid || `hol|${h?.hol_date || id}`;
    await db.run(`UPDATE holidays SET approved = 1, source = 'manual', sync_uid = ?, updated_at = ? WHERE id = ?`, [
      uid,
      new Date().toISOString(),
      id,
    ]);
    if (h) {
      await recordSyncChange(db, 'holidays', uid, 'UPSERT', {
        name: h.name,
        hol_date: h.hol_date,
        is_fixed: h.is_fixed ?? 0,
        source: 'manual',
        approved: 1,
      });
    }
    broadcastEvent('holidays_updated');
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/holidays/approve-all',
  requireAuth,
  requirePerm('leaves', 'edit'),
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    await db.run(`UPDATE holidays SET approved = 1, source = 'manual', updated_at = ? WHERE approved = 0`, [
      new Date().toISOString(),
    ]);
    broadcastEvent('holidays_updated');
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/holidays/:id',
  requireAuth,
  requirePerm('leaves', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const h = await db.queryOne<any>(`SELECT * FROM holidays WHERE id = ?`, [id]);
    if (h && h.source === 'auto') {
      let skip: string[] = [];
      try {
        skip = JSON.parse(await getSetting('hol_skip', '[]'));
      } catch {
        skip = [];
      }
      if (!skip.includes(h.hol_date)) skip.push(h.hol_date);
      await setSetting('hol_skip', JSON.stringify(skip));
    }
    await db.run(`DELETE FROM holidays WHERE id = ?`, [id]);
    if (h?.sync_uid) await recordSyncChange(db, 'holidays', h.sync_uid, 'DELETE', { hol_date: h.hol_date });
    await logUserOperation('DELETE', 'العطل', `حذف عطلة ${h?.name || id}`, req.authSession!.user.username);
    broadcastEvent('holidays_updated');
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/holidays/import-ics',
  requireAuth,
  requirePerm('leaves', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { text, filename } = req.body || {};
    if (!text || typeof text !== 'string') return res.status(400).json({ error: 'محتوى ملف ICS مطلوب' });
    const y = new Date().getFullYear();
    const years = [y - 1, y, y + 1, y + 2];
    const list = parseICS(text, years);
    if (!list.length) return res.status(400).json({ error: 'لم يُعثر على أحداث في ملف ICS' });
    const added = await applyHolidayList(db, list, years);
    await logUserOperation('INSERT', 'العطل', `استيراد ICS (${filename || 'file'}): ${added} عطلة`, req.authSession!.user.username);
    broadcastEvent('holidays_updated');
    res.json({ added, totalParsed: list.length });
  })
);

apiRouter.post(
  '/holidays/sync',
  requireAuth,
  requirePerm('settings', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const url = String(req.body?.url || (await getSetting('hol_url', ''))).trim();
    if (!url) return res.status(400).json({ error: 'أدخل رابط تقويم ICS للعطل الرسمية' });
    const safeUrl = validateSafeHttpUrl(url);
    const resp = await fetch(safeUrl.toString(), { signal: AbortSignal.timeout(15000) });
    if (!resp.ok) return res.status(502).json({ error: `فشل جلب التقويم (HTTP ${resp.status})` });
    const text = await resp.text();
    if (!text.includes('BEGIN:VCALENDAR')) return res.status(400).json({ error: 'الرابط لا يعيد ملف ICS صالح' });
    const y = new Date().getFullYear();
    const years = [y, y + 1];
    const list = parseICS(text, years);
    const added = await applyHolidayList(db, list, years);
    const msg = `تم جلب ${added} عطلة مقترحة جديدة للسنوات ${years.join('، ')}`;
    await setSetting('hol_status', `✅ ${new Date().toLocaleString('sv-SE')} — ${msg}`);
    broadcastEvent('holidays_updated');
    res.json({ added, totalParsed: list.length, message: msg });
  })
);

/* ==================== DEVICES & PUNCH INGESTION ==================== */

apiRouter.get(
  '/devices',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    res.json(await db.queryAll(`SELECT * FROM devices ORDER BY id`));
  })
);

apiRouter.post(
  '/devices',
  requireAuth,
  requirePerm('devices', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { name, model, ip_address, port, location } = req.body || {};
    if (!name?.trim() || !/^[\w.\-]+$/.test(String(ip_address || '').trim())) {
      return res.status(400).json({ error: 'تحقق من اسم الجهاز وعنوان IP' });
    }
    const uid = `dev|${crypto.randomUUID()}`;
    const r = await db.run(
      `INSERT INTO devices (name, model, ip_address, port, location, status, sync_uid, updated_at) VALUES (?,?,?,?,?,'Unknown',?,?)`,
      [name.trim(), model || 'ZKTeco', ip_address.trim(), Number(port) || 4370, String(location || '').trim(), uid, new Date().toISOString()]
    );
    await recordSyncChange(db, 'devices', uid, 'UPSERT', {
      name: name.trim(),
      model: model || 'ZKTeco',
      ip_address: ip_address.trim(),
      port: Number(port) || 4370,
      location: String(location || '').trim(),
      status: 'Unknown',
    });
    await logUserOperation('INSERT', 'الأجهزة', `إضافة جهاز: ${name.trim()}`, req.authSession!.user.username);
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.delete(
  '/devices/:id',
  requireAuth,
  requirePerm('devices', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const ex = await db.queryOne<any>(`SELECT sync_uid, name FROM devices WHERE id = ?`, [id]);
    await db.run(`DELETE FROM devices WHERE id = ?`, [id]);
    if (ex?.sync_uid) await recordSyncChange(db, 'devices', ex.sync_uid, 'DELETE', { name: ex.name });
    await logUserOperation('DELETE', 'الأجهزة', `حذف جهاز ${ex?.name || id}`, req.authSession!.user.username);
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/devices/:id/status',
  requireAuth,
  requirePerm('devices', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { status, last_sync } = req.body || {};
    await db.run(`UPDATE devices SET status = ?, last_sync = COALESCE(?, last_sync) WHERE id = ?`, [
      status || 'Online',
      last_sync || null,
      Number(req.params.id),
    ]);
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/devices/ingest',
  requireAuth,
  requirePerm('devices', 'add'),
  asyncHandler(async (req, res) => {
    const { deviceId, rawText, punches, sourceLabel } = req.body || {};
    let parsed: Array<{ enroll: string; date: string; time: string }> = [];
    if (typeof rawText === 'string') {
      parsed = rawText
        .split(/\r?\n/)
        .map(parsePunchLine)
        .filter((x): x is { enroll: string; date: string; time: string } => Boolean(x));
    } else if (Array.isArray(punches)) {
      parsed = punches
        .map(parsePunchObject)
        .filter((x): x is { enroll: string; date: string; time: string } => Boolean(x));
    }
    if (!parsed.length) {
      return res.status(400).json({ error: 'لم يُعثر على حركات بصمة صالحة' });
    }
    const result = await ingestPunches(
      Number(deviceId) || 0,
      parsed,
      req.authSession!.user.username,
      sourceLabel || 'استيراد بصمات'
    );
    if (Number(deviceId) > 0) {
      const db = getActiveDb();
      await db.run(`UPDATE devices SET status='Online', last_sync=? WHERE id=?`, [
        new Date().toLocaleString('sv-SE'),
        Number(deviceId),
      ]);
    }
    res.json(result);
  })
);

/* ==================== REPORTS ==================== */

apiRouter.get(
  '/reports',
  requireAuth,
  requirePerm('reports', 'view'),
  asyncHandler(async (req, res) => {
    const data = await generateSmartReport(deptScopeOf(req), {
      type: String(req.query.type || 'daily'),
      from: String(req.query.from || ymd(new Date())),
      to: String(req.query.to || ymd(new Date())),
      deptId: typeof req.query.deptId === 'string' ? req.query.deptId : undefined,
      sectionId: typeof req.query.sectionId === 'string' ? req.query.sectionId : undefined,
      shiftId: typeof req.query.shiftId === 'string' ? req.query.shiftId : undefined,
      empId: typeof req.query.empId === 'string' ? req.query.empId : undefined,
    });
    res.json(data);
  })
);

/* ==================== USERS, ROLES, LOGS, SESSIONS ==================== */

apiRouter.get(
  '/users',
  requireAuth,
  requirePerm('users_logs', 'view'),
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const users = await db.queryAll(
      `SELECT u.id, u.username, u.full_name, u.role, u.can_add, u.can_edit, u.can_delete, u.is_active, u.dept_id,
        (SELECT MAX(login_at) FROM login_sessions s WHERE s.username = u.username) AS last_login,
        (SELECT name FROM departments d WHERE d.id = u.dept_id) AS dept_name
       FROM system_users u ORDER BY u.id`
    );
    res.json(users);
  })
);

apiRouter.post(
  '/users',
  requireAuth,
  requirePerm('users_logs', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { username, password, full_name, role, dept_id, can_add, can_edit, can_delete, is_active } = req.body || {};
    if (!username?.trim() || !full_name?.trim() || !password || String(password).length < 6) {
      return res.status(400).json({ error: 'أكمل البيانات المطلوبة (كلمة المرور 6 أحرف على الأقل)' });
    }
    const hashed = hashPassword(String(password));
    const uid = `usr|${username.trim()}`;
    const r = await db.run(
      `INSERT INTO system_users (username, password, full_name, role, can_add, can_edit, can_delete, is_active, dept_id, sync_uid, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        username.trim(),
        hashed,
        full_name.trim(),
        role || 'Admin',
        can_add ? 1 : 0,
        can_edit ? 1 : 0,
        can_delete ? 1 : 0,
        is_active === false ? 0 : 1,
        dept_id ? Number(dept_id) : null,
        uid,
        new Date().toISOString(),
      ]
    );
    await recordSyncChange(db, 'system_users', uid, 'UPSERT', {
      username: username.trim(),
      password: hashed,
      full_name: full_name.trim(),
      role: role || 'Admin',
      can_add: can_add ? 1 : 0,
      can_edit: can_edit ? 1 : 0,
      can_delete: can_delete ? 1 : 0,
      is_active: is_active === false ? 0 : 1,
      dept_id: dept_id ? Number(dept_id) : null,
    });
    await logUserOperation('INSERT', 'المستخدمون', `إضافة مستخدم: ${username.trim()}`, req.authSession!.user.username);
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.put(
  '/users/:id',
  requireAuth,
  requirePerm('users_logs', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const { username, password, full_name, role, dept_id, can_add, can_edit, can_delete, is_active } = req.body || {};
    if (!username?.trim() || !full_name?.trim()) {
      return res.status(400).json({ error: 'اسم المستخدم والاسم الكامل مطلوبان' });
    }
    if (password && String(password).length < 6) {
      return res.status(400).json({ error: 'كلمة المرور 6 أحرف على الأقل' });
    }
    const me = req.authSession!.user;
    if (id === me.id && is_active === false) {
      return res.status(400).json({ error: 'لا يمكنك تعطيل حسابك الحالي' });
    }
    const existingUser = await db.queryOne<any>(`SELECT * FROM system_users WHERE id = ?`, [id]);
    if (!existingUser) return res.status(404).json({ error: 'المستخدم غير موجود' });
    const uid = existingUser.sync_uid || `usr|${username.trim()}`;
    const finalPassword = password ? hashPassword(String(password)) : existingUser.password;

    await db.run(
      `UPDATE system_users SET username=?, password=?, full_name=?, role=?, can_add=?, can_edit=?, can_delete=?, is_active=?, dept_id=?, sync_uid=?, updated_at=? WHERE id=?`,
      [
        username.trim(),
        finalPassword,
        full_name.trim(),
        role,
        can_add ? 1 : 0,
        can_edit ? 1 : 0,
        can_delete ? 1 : 0,
        is_active === false ? 0 : 1,
        dept_id ? Number(dept_id) : null,
        uid,
        new Date().toISOString(),
        id,
      ]
    );
    await recordSyncChange(db, 'system_users', uid, 'UPSERT', {
      username: username.trim(),
      password: finalPassword,
      full_name: full_name.trim(),
      role,
      can_add: can_add ? 1 : 0,
      can_edit: can_edit ? 1 : 0,
      can_delete: can_delete ? 1 : 0,
      is_active: is_active === false ? 0 : 1,
      dept_id: dept_id ? Number(dept_id) : null,
    });
    await logUserOperation('UPDATE', 'المستخدمون', `تعديل مستخدم: ${username.trim()}`, me.username);
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/users/:id',
  requireAuth,
  requirePerm('users_logs', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    if (id === req.authSession!.user.id) {
      return res.status(400).json({ error: 'لا يمكن حذف المستخدم الحالي' });
    }
    const admins = await db.queryOne<{ c: number }>(
      `SELECT COUNT(*) AS c FROM system_users u JOIN roles r ON r.name = u.role WHERE u.is_active=1 AND u.id <> ? AND r.is_admin=1`,
      [id]
    );
    if (!Number(admins?.c || 0)) {
      return res.status(400).json({ error: 'لا يمكن حذف آخر مدير نظام مفعّل' });
    }
    const ex = await db.queryOne<any>(`SELECT sync_uid, username FROM system_users WHERE id = ?`, [id]);
    await db.run(`DELETE FROM system_users WHERE id = ?`, [id]);
    if (ex?.sync_uid) await recordSyncChange(db, 'system_users', ex.sync_uid, 'DELETE', { username: ex.username });
    await logUserOperation('DELETE', 'المستخدمون', `حذف مستخدم ${ex?.username || id}`, req.authSession!.user.username);
    res.json({ ok: true });
  })
);

apiRouter.get(
  '/roles',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const roles = await db.queryAll(
      `SELECT r.*, (SELECT COUNT(*) FROM system_users u WHERE u.role = r.name) AS user_count FROM roles r ORDER BY r.id`
    );
    res.json(roles);
  })
);

apiRouter.post(
  '/roles',
  requireAuth,
  requirePerm('roles', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { name, description, perms } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'اسم الدور مطلوب' });
    const uid = `role|${crypto.randomUUID()}`;
    const permsStr = JSON.stringify(perms || {});
    const r = await db.run(
      `INSERT INTO roles (name, description, perms, is_admin, sync_uid, updated_at) VALUES (?,?,?,0,?,?)`,
      [name.trim(), String(description || '').trim(), permsStr, uid, new Date().toISOString()]
    );
    await recordSyncChange(db, 'roles', uid, 'UPSERT', {
      name: name.trim(),
      description: String(description || '').trim(),
      perms: permsStr,
      is_admin: 0,
    });
    await logUserOperation('INSERT', 'الأدوار', `إضافة الدور: ${name.trim()}`, req.authSession!.user.username);
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.put(
  '/roles/:id',
  requireAuth,
  requirePerm('roles', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const old = await db.queryOne<any>(`SELECT * FROM roles WHERE id = ?`, [id]);
    if (!old) return res.status(404).json({ error: 'الدور غير موجود' });
    const { name, description, perms } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'اسم الدور مطلوب' });
    const uid = old.sync_uid || `role|${id}`;
    const permsStr = old.is_admin ? '{}' : JSON.stringify(perms || {});
    await db.run(`UPDATE roles SET name=?, description=?, perms=?, sync_uid=?, updated_at=? WHERE id=?`, [
      name.trim(),
      String(description || '').trim(),
      permsStr,
      uid,
      new Date().toISOString(),
      id,
    ]);
    if (old.name !== name.trim()) {
      await db.run(`UPDATE system_users SET role = ? WHERE role = ?`, [name.trim(), old.name]);
    }
    await recordSyncChange(db, 'roles', uid, 'UPSERT', {
      name: name.trim(),
      description: String(description || '').trim(),
      perms: permsStr,
      is_admin: old.is_admin ? 1 : 0,
    });
    await logUserOperation('UPDATE', 'الأدوار', `تعديل الدور: ${name.trim()}`, req.authSession!.user.username);
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/roles/:id',
  requireAuth,
  requirePerm('roles', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const r = await db.queryOne<any>(`SELECT * FROM roles WHERE id = ?`, [id]);
    if (!r || r.is_admin) return res.status(400).json({ error: 'لا يمكن حذف دور مدير النظام' });
    const cnt = await db.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM system_users WHERE role = ?`, [r.name]);
    if (Number(cnt?.c || 0) > 0) return res.status(400).json({ error: 'لا يمكن حذف دور مرتبط بمستخدمين' });
    await db.run(`DELETE FROM roles WHERE id = ?`, [id]);
    if (r.sync_uid) await recordSyncChange(db, 'roles', r.sync_uid, 'DELETE', { name: r.name });
    res.json({ ok: true });
  })
);

apiRouter.get(
  '/logs',
  requireAuth,
  requirePerm('users_logs', 'view'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const filter = String(req.query.type || 'ALL');
    let where = '';
    let params: any[] = [];
    if (filter === 'AUTH') {
      where = `WHERE op_type IN ('LOGIN','LOGOUT','LOGIN_FAILED')`;
    } else if (filter !== 'ALL') {
      where = `WHERE op_type = ?`;
      params = [filter];
    }
    const logs = await db.queryAll(`SELECT * FROM user_operation_logs ${where} ORDER BY id DESC LIMIT 300`, params);
    const sessions = await db.queryAll(
      `SELECT ls.*, u.full_name FROM login_sessions ls LEFT JOIN system_users u ON u.username = ls.username ORDER BY ls.id DESC LIMIT 100`
    );
    res.json({ logs, sessions });
  })
);

/* ==================== NOTES & NOTIFICATIONS ==================== */

apiRouter.get(
  '/notifications',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const scope = deptScopeOf(req);
    const user = req.authSession!.user;
    const notifs = await db.queryAll(
      scope
        ? `SELECT * FROM notifications WHERE for_dept IN (0, ?) ORDER BY id DESC LIMIT 100`
        : `SELECT * FROM notifications ORDER BY id DESC LIMIT 100`,
      scope ? [scope] : []
    );
    const notes = await db.queryAll(
      scope
        ? `SELECT * FROM notes WHERE created_by = ? ORDER BY pinned DESC, id DESC`
        : `SELECT * FROM notes ORDER BY pinned DESC, id DESC`,
      scope ? [user.username] : []
    );
    res.json({ notifications: notifs, notes });
  })
);

apiRouter.post(
  '/notifications/read-all',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const scope = deptScopeOf(req);
    await db.run(
      scope ? `UPDATE notifications SET is_read = 1 WHERE for_dept IN (0, ?)` : `UPDATE notifications SET is_read = 1`,
      scope ? [scope] : []
    );
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/notifications/:id/read',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    await db.run(`UPDATE notifications SET is_read = 1 WHERE id = ?`, [Number(req.params.id)]);
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/notifications/announce',
  requireAuth,
  requirePerm('notifications', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { title, body, level, for_dept } = req.body || {};
    if (!title?.trim()) return res.status(400).json({ error: 'عنوان الإعلان مطلوب' });
    await db.run(
      `INSERT INTO notifications (title, body, level, is_read, created_at, for_dept) VALUES (?,?,?,0,?,?)`,
      [title.trim(), String(body || '').trim(), level || 'info', new Date().toLocaleString('sv-SE'), for_dept === '' || for_dept === null || for_dept === undefined ? null : Number(for_dept)]
    );
    broadcastEvent('notification');
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/notes',
  requireAuth,
  requirePerm('notifications', 'add'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { title, body, color, pinned } = req.body || {};
    if (!body?.trim()) return res.status(400).json({ error: 'نص الملاحظة مطلوب' });
    const uid = `note|${crypto.randomUUID()}`;
    const createdStr = new Date().toLocaleString('sv-SE');
    const r = await db.run(
      `INSERT INTO notes (title, body, color, pinned, created_by, created_at, sync_uid, updated_at) VALUES (?,?,?,?,?,?,?,?)`,
      [
        String(title || '').trim(),
        body.trim(),
        color || 'yellow',
        pinned ? 1 : 0,
        req.authSession!.user.username,
        createdStr,
        uid,
        new Date().toISOString(),
      ]
    );
    await recordSyncChange(db, 'notes', uid, 'UPSERT', {
      title: String(title || '').trim(),
      body: body.trim(),
      color: color || 'yellow',
      pinned: pinned ? 1 : 0,
      created_by: req.authSession!.user.username,
      created_at: createdStr,
    });
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.put(
  '/notes/:id',
  requireAuth,
  requirePerm('notifications', 'edit'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const { title, body, color, pinned } = req.body || {};
    if (!body?.trim()) return res.status(400).json({ error: 'نص الملاحظة مطلوب' });
    const ex = await db.queryOne<any>(`SELECT * FROM notes WHERE id = ?`, [id]);
    const uid = ex?.sync_uid || `note|${id}`;
    await db.run(`UPDATE notes SET title=?, body=?, color=?, pinned=?, sync_uid=?, updated_at=? WHERE id=?`, [
      String(title || '').trim(),
      body.trim(),
      color || 'yellow',
      pinned ? 1 : 0,
      uid,
      new Date().toISOString(),
      id,
    ]);
    await recordSyncChange(db, 'notes', uid, 'UPSERT', {
      title: String(title || '').trim(),
      body: body.trim(),
      color: color || 'yellow',
      pinned: pinned ? 1 : 0,
      created_by: ex?.created_by || req.authSession!.user.username,
      created_at: ex?.created_at || new Date().toLocaleString('sv-SE'),
    });
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/notes/:id',
  requireAuth,
  requirePerm('notifications', 'delete'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const id = Number(req.params.id);
    const ex = await db.queryOne<any>(`SELECT sync_uid FROM notes WHERE id = ?`, [id]);
    await db.run(`DELETE FROM notes WHERE id = ?`, [id]);
    if (ex?.sync_uid) await recordSyncChange(db, 'notes', ex.sync_uid, 'DELETE', { id });
    res.json({ ok: true });
  })
);

/* ==================== SETTINGS ==================== */

apiRouter.get(
  '/settings',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const rows = await db.queryAll<{ key: string; value: string }>(`SELECT * FROM app_settings`);
    const map: Record<string, string> = {};
    for (const r of rows) map[r.key] = r.value;
    res.json(map);
  })
);

apiRouter.post(
  '/settings',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.authSession!.user;
    if (!userCan(user, 'settings', 'edit') && !userCan(user, 'database', 'edit')) {
      return res.status(403).json({ error: 'ليس لديك صلاحية تعديل الإعدادات' });
    }
    const db = getActiveDb();
    const entries = req.body && typeof req.body === 'object' ? Object.entries(req.body) : [];
    for (const [k, v] of entries) {
      const val = v === null || v === undefined ? '' : String(v);
      await setSetting(k, val);
      await recordSyncChange(db, 'app_settings', `set|${k}`, 'UPSERT', { key: k, value: val });
    }
    await logUserOperation('UPDATE', 'الإعدادات', `تحديث الإعدادات (${entries.length} حقل)`, user.username);
    broadcastEvent('settings_updated');
    res.json({ ok: true });
  })
);

/* ==================== MULTI-DATABASE, AUDIT & BACKUPS ==================== */

apiRouter.get(
  '/databases',
  requireAuth,
  requirePerm('database', 'view'),
  asyncHandler(async (_req, res) => {
    const reg = getRegistry();
    const active = getActiveDb();
    const health = await active.healthCheck();
    res.json({
      nodeId: reg.nodeId,
      activeDbId: reg.activeDbId,
      autoSyncIntervalSec: reg.autoSyncIntervalSec,
      health,
      profiles: reg.profiles.map(maskProfileForClient),
      backups: listServerBackups(),
    });
  })
);

apiRouter.post(
  '/databases/test-mysql',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const result = await testMysqlConnection(req.body || {});
    res.json(result);
  })
);

apiRouter.post(
  '/databases',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const prof = await createOrLinkDatabaseProfile(req.body || {});
    await logUserOperation('INSERT', 'قاعدة البيانات', `إنشاء/ربط قاعدة: ${prof.name} (${prof.engine})`, req.authSession!.user.username);
    res.json({ profile: maskProfileForClient(prof) });
  })
);

apiRouter.post(
  '/databases/import-sqlite',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const { name, base64Data, decryptPassword } = req.body || {};
    if (!base64Data) return res.status(400).json({ error: 'ملف SQLite مطلوب' });
    const buf = Buffer.from(String(base64Data), 'base64');
    const result = await importSqliteUploadAsProfile(buf, String(name || 'قاعدة مستوردة'), decryptPassword);
    await logUserOperation('INSERT', 'قاعدة البيانات', `استيراد ملف SQLite: ${result.profile.name}`, req.authSession!.user.username);
    res.json({ profile: maskProfileForClient(result.profile), counts: result.counts });
  })
);

apiRouter.post(
  '/databases/switch',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const { profileId } = req.body || {};
    if (!profileId) return res.status(400).json({ error: 'معرف القاعدة مطلوب' });
    const next = await switchActiveDatabase(String(profileId));
    clearAllSessions();
    broadcastEvent('db_switched', { profileId: next.profile.id });
    res.json({ ok: true, profile: maskProfileForClient(next.profile), requireRelogin: true });
  })
);

apiRouter.post(
  '/databases/clone',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const { sourceId, targetId } = req.body || {};
    const counts = await cloneDatabaseBetweenProfiles(String(sourceId), String(targetId));
    await logUserOperation('UPDATE', 'قاعدة البيانات', `نسخ قاعدة البيانات من ${sourceId} إلى ${targetId}`, req.authSession!.user.username);
    res.json({ ok: true, counts });
  })
);

apiRouter.delete(
  '/databases/:id',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    await removeDatabaseProfile(req.params.id);
    res.json({ ok: true });
  })
);

apiRouter.get(
  '/databases/audit',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (_req, res) => {
    const results = await runDatabaseAudit();
    res.json({ results, checkedAt: new Date().toISOString() });
  })
);

apiRouter.post(
  '/databases/repair',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const onlyId = typeof req.body?.onlyId === 'string' ? req.body.onlyId : undefined;
    const out = await repairDatabaseAudit(onlyId);
    await logUserOperation('UPDATE', 'قاعدة البيانات', `إصلاح تلقائي لـ ${out.fixedCount} بند (نسخة: ${out.backupFile})`, req.authSession!.user.username);
    res.json(out);
  })
);

apiRouter.post(
  '/databases/backups',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const { label, encryptPassword } = req.body || {};
    const bk = await createServerBackup(label || 'manual', encryptPassword || undefined);
    await setSetting('bk_last_at', new Date().toLocaleString('sv-SE'));
    await logUserOperation('INSERT', 'النسخ الاحتياطي', `نسخة: ${bk.fileName}`, req.authSession!.user.username);
    res.json(bk);
  })
);

apiRouter.get(
  '/databases/backups/export',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const raw = await db.exportSqliteBytes();
    if (!raw) return res.status(500).json({ error: 'تعذر التصدير' });
    const pw = typeof req.query.password === 'string' ? req.query.password : '';
    const out = pw ? encryptBackupBuffer(raw, pw) : Buffer.from(raw);
    const filename = `tcms_${db.profile.id}_${ymd(new Date())}${pw ? '.sqlite.enc' : '.sqlite'}`;
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(out);
  })
);

apiRouter.get(
  '/databases/backups/download/:fileName',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const full = resolveSafeBackupPath(req.params.fileName);
    if (!fs.existsSync(full)) return res.status(404).json({ error: 'النسخة غير موجودة' });
    res.download(full, req.params.fileName);
  })
);

apiRouter.delete(
  '/databases/backups/:fileName',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    deleteServerBackup(req.params.fileName);
    res.json({ ok: true });
  })
);

apiRouter.get(
  '/system/hosting-package',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const includeData = req.query.includeData === '1' || req.query.includeData === 'true';
    const { buffer, fileCount } = buildHostingPackageZip({
      rootDir: process.cwd(),
      dataDir: getDataDir(),
      includeData,
    });
    const filename = includeData
      ? `tcms-hosting-with-data-${ymd(new Date())}.zip`
      : `tcms-hosting-package-${ymd(new Date())}.zip`;
    await logUserOperation(
      'EXPORT',
      'حزمة الاستضافة',
      `تصدير حزمة الاستضافة (${fileCount} ملف${includeData ? ' + قاعدة البيانات' : ''})`,
      req.authSession!.user.username
    );
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  })
);

/* ==================== MULTI-SERVER SYNC ==================== */

apiRouter.get(
  '/sync/status',
  requireAuth,
  requirePerm('database', 'view'),
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const reg = getRegistry();
    const peers = await db.queryAll(
      `SELECT id, name, server_type, base_url, auto_sync, interval_sec, status, last_sync_at, last_remote_seq, last_error, created_at FROM sync_peers ORDER BY id DESC`
    );
    const recentChanges = await db.queryAll(`SELECT id, table_name, record_uid, operation, origin_node, updated_at FROM sync_changelog ORDER BY id DESC LIMIT 30`);
    const totalPendingRow = await db.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM sync_changelog`);
    res.json({
      nodeId: reg.nodeId,
      autoSyncIntervalSec: reg.autoSyncIntervalSec,
      totalChangelog: Number(totalPendingRow?.c || 0),
      peers,
      recentChanges,
    });
  })
);

apiRouter.post(
  '/sync/peers',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { name, server_type, base_url, sync_secret, auto_sync } = req.body || {};
    if (!name?.trim() || !base_url?.trim() || !sync_secret?.trim()) {
      return res.status(400).json({ error: 'أدخل اسم الخادم وعنوانه ومفتاح المزامنة المشترك' });
    }
    const cleanUrl = validateSafeHttpUrl(base_url).toString().replace(/\/+$/, '');
    const r = await db.run(
      `INSERT INTO sync_peers (name, server_type, base_url, sync_secret, auto_sync, created_at) VALUES (?,?,?,?,?,?)`,
      [name.trim(), server_type || 'vps', cleanUrl, sync_secret.trim(), auto_sync === false ? 0 : 1, new Date().toISOString()]
    );
    await logUserOperation('INSERT', 'المزامنة', `إضافة خادم مزامنة: ${name.trim()} (${cleanUrl})`, req.authSession!.user.username);
    res.json({ id: r.lastInsertRowid });
  })
);

apiRouter.delete(
  '/sync/peers/:id',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    await db.run(`DELETE FROM sync_peers WHERE id = ?`, [Number(req.params.id)]);
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/sync/peers/:id/sync',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const result = await syncWithPeer(Number(req.params.id));
    res.json(result);
  })
);

apiRouter.post(
  '/sync/run-all',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (_req, res) => {
    await runAutoSyncCycle();
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/sync/interval',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    updateAutoSyncInterval(Number(req.body?.intervalSec) || 60);
    res.json({ ok: true, intervalSec: getRegistry().autoSyncIntervalSec });
  })
);

// Peer-to-Peer server sync endpoints
async function verifyPeerSyncAuth(req: Request, res: Response): Promise<boolean> {
  const secret = String(req.headers['x-sync-secret'] || '').trim();
  const envSecret = process.env.TCMS_SYNC_SECRET?.trim();
  if (envSecret && secret === envSecret) return true;
  if (!secret) {
    res.status(401).json({ error: 'Missing sync secret' });
    return false;
  }
  const db = getActiveDb();
  const match = await db.queryOne(`SELECT id FROM sync_peers WHERE sync_secret = ?`, [secret]);
  if (!match) {
    res.status(403).json({ error: 'Invalid sync secret' });
    return false;
  }
  return true;
}

apiRouter.get(
  '/sync/changes',
  asyncHandler(async (req, res) => {
    if (!(await verifyPeerSyncAuth(req, res))) return;
    const db = getActiveDb();
    const since = Number(req.query.since) || 0;
    const changes = await db.queryAll<{ id: number }>(
      `SELECT * FROM sync_changelog WHERE id > ? ORDER BY id ASC LIMIT 500`,
      [since]
    );
    const maxRow = await db.queryOne<{ m: number }>(`SELECT COALESCE(MAX(id), 0) AS m FROM sync_changelog`);
    res.json({ ok: true, changes, latestSeq: Number(maxRow?.m || 0) });
  })
);

apiRouter.post(
  '/sync/changes',
  asyncHandler(async (req, res) => {
    if (!(await verifyPeerSyncAuth(req, res))) return;
    const changes = Array.isArray(req.body?.changes) ? req.body.changes : [];
    const result = await applyRemoteBatch(changes);
    res.json({ ok: true, ...result });
  })
);

/* ==================== API KEYS & EXTERNAL INTEGRATION API v1 ==================== */

apiRouter.get(
  '/integrations/keys',
  requireAuth,
  requirePerm('integrations', 'view'),
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const keys = await db.queryAll(
      `SELECT id, name, key_prefix, scopes, is_active, created_by, created_at, last_used_at, expires_at FROM api_keys ORDER BY id DESC`
    );
    res.json(keys);
  })
);

apiRouter.post(
  '/integrations/keys',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { name, scopes, expires_at } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'اسم المفتاح مطلوب' });
    const { rawKey, keyPrefix, keyHash } = generateApiKey();
    const r = await db.run(
      `INSERT INTO api_keys (name, key_prefix, key_hash, scopes, is_active, created_by, created_at, expires_at) VALUES (?,?,?,?,1,?,?,?)`,
      [
        name.trim(),
        keyPrefix,
        keyHash,
        String(scopes || 'read,write'),
        req.authSession!.user.username,
        new Date().toISOString(),
        expires_at || null,
      ]
    );
    await logUserOperation('INSERT', 'التكامل البرمجي', `إنشاء مفتاح API: ${name.trim()}`, req.authSession!.user.username);
    res.json({ id: r.lastInsertRowid, apiKey: rawKey, prefix: keyPrefix });
  })
);

apiRouter.delete(
  '/integrations/keys/:id',
  requireAuth,
  requireAdminOnly,
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    await db.run(`DELETE FROM api_keys WHERE id = ?`, [Number(req.params.id)]);
    res.json({ ok: true });
  })
);

/* ---- External REST API (/api/v1/*) ---- */

apiRouter.get('/v1/docs', (_req, res) => {
  res.json({
    service: 'TCMS Enterprise Administrative Integration API',
    version: '1.0.0',
    auth: 'Pass X-API-Key: <your_api_key> or Authorization: Bearer <your_api_key>',
    endpoints: [
      { method: 'GET', path: '/api/v1/employees', scope: 'read', description: 'قائمة الموظفين مع الأقسام والورديات' },
      { method: 'POST', path: '/api/v1/employees', scope: 'write', description: 'إضافة أو مزامنة موظف من نظام الموارد البشرية' },
      { method: 'GET', path: '/api/v1/departments', scope: 'read', description: 'الأقسام والشعب' },
      { method: 'GET', path: '/api/v1/shifts', scope: 'read', description: 'الورديات والمناوبات' },
      { method: 'GET', path: '/api/v1/attendance?from=YYYY-MM-DD&to=YYYY-MM-DD&dept_id=', scope: 'read', description: 'بيانات الحضور اليومي والتأخير والأوفر تايم' },
      { method: 'POST', path: '/api/v1/punches', scope: 'write', description: 'إرسال بصمات فورية من أجهزة أو أنظمة خارجية' },
      { method: 'GET', path: '/api/v1/leaves', scope: 'read', description: 'طلبات الإجازة وحالاتها' },
      { method: 'GET', path: '/api/v1/reports/payroll?from=YYYY-MM-DD&to=YYYY-MM-DD', scope: 'read', description: 'خلاصة كشف الرواتب والاستقطاعات والإضافي' },
    ],
  });
});

apiRouter.get(
  '/v1/employees',
  requireApiKey('read'),
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const rows = await db.queryAll(
      `SELECT e.id, e.enroll_id, e.full_name, e.dept_id, d.name AS dept_name, e.section_id, sec.name AS section_name,
       e.shift_id, s.name AS shift_name, e.pay_type, e.salary, e.rot_team
       FROM employees e LEFT JOIN departments d ON e.dept_id=d.id LEFT JOIN sections sec ON e.section_id=sec.id LEFT JOIN shifts s ON e.shift_id=s.id`
    );
    res.json({ ok: true, count: rows.length, data: rows });
  })
);

apiRouter.post(
  '/v1/employees',
  requireApiKey('write'),
  asyncHandler(async (req, res) => {
    const db = getActiveDb();
    const { enroll_id, full_name, dept_id, shift_id, pay_type, salary } = req.body || {};
    if (!enroll_id || !full_name) return res.status(400).json({ error: 'enroll_id and full_name are required' });
    const now = new Date().toISOString();
    const existing = await db.queryOne<{ id: number }>(`SELECT id FROM employees WHERE enroll_id = ?`, [String(enroll_id)]);
    if (existing) {
      await db.run(
        `UPDATE employees SET full_name=?, dept_id=COALESCE(?, dept_id), shift_id=COALESCE(?, shift_id), pay_type=COALESCE(?, pay_type), salary=COALESCE(?, salary), updated_at=? WHERE id=?`,
        [full_name, dept_id ?? null, shift_id ?? null, pay_type ?? null, salary ?? null, now, existing.id]
      );
      return res.json({ ok: true, action: 'updated', id: existing.id });
    }
    const r = await db.run(
      `INSERT INTO employees (enroll_id, full_name, dept_id, shift_id, pay_type, salary, sync_uid, updated_at) VALUES (?,?,?,?,?,?,?,?)`,
      [String(enroll_id), String(full_name), dept_id ?? null, shift_id ?? null, pay_type || 'monthly', Number(salary) || 750000, `emp|${enroll_id}`, now]
    );
    res.json({ ok: true, action: 'created', id: r.lastInsertRowid });
  })
);

apiRouter.get(
  '/v1/departments',
  requireApiKey('read'),
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const departments = await db.queryAll(`SELECT id, code, name FROM departments ORDER BY name`);
    const sections = await db.queryAll(`SELECT id, dept_id, code, name FROM sections ORDER BY name`);
    res.json({ ok: true, departments, sections });
  })
);

apiRouter.get(
  '/v1/shifts',
  requireApiKey('read'),
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const shifts = await db.queryAll(`SELECT * FROM shifts ORDER BY id`);
    res.json({ ok: true, data: shifts });
  })
);

apiRouter.get(
  '/v1/attendance',
  requireApiKey('read'),
  asyncHandler(async (req, res) => {
    const today = ymd(new Date());
    const data = await generateSmartReport(null, {
      type: 'daily',
      from: String(req.query.from || today),
      to: String(req.query.to || today),
      deptId: typeof req.query.dept_id === 'string' ? req.query.dept_id : undefined,
      empId: typeof req.query.emp_id === 'string' ? req.query.emp_id : undefined,
    });
    res.json({ ok: true, from: data.from, to: data.to, summary: data.summary, records: data.rows });
  })
);

apiRouter.post(
  '/v1/punches',
  requireApiKey('write'),
  asyncHandler(async (req, res) => {
    const { deviceId, punches } = req.body || {};
    if (!Array.isArray(punches) || punches.length === 0) {
      return res.status(400).json({ error: 'punches array is required' });
    }
    const parsed = punches
      .map(parsePunchObject)
      .filter((x): x is { enroll: string; date: string; time: string } => Boolean(x));
    if (!parsed.length) return res.status(400).json({ error: 'No valid punches found' });
    const result = await ingestPunches(
      Number(deviceId) || 0,
      parsed,
      `api:${req.apiKeyInfo?.name || 'external'}`,
      `API Webhook (${req.apiKeyInfo?.name || 'external'})`
    );
    res.json({ ok: true, ...result });
  })
);

apiRouter.get(
  '/v1/leaves',
  requireApiKey('read'),
  asyncHandler(async (_req, res) => {
    const db = getActiveDb();
    const rows = await db.queryAll(
      `SELECT l.id, l.emp_id, e.enroll_id, e.full_name, ec.code AS excuse_code, ec.name AS excuse_name, l.date_from, l.date_to, l.status, l.reason, l.order_no
       FROM leaves l JOIN employees e ON l.emp_id=e.id JOIN excuse_codes ec ON l.excuse_code_id=ec.id ORDER BY l.id DESC LIMIT 250`
    );
    res.json({ ok: true, data: rows });
  })
);

apiRouter.get(
  '/v1/reports/payroll',
  requireApiKey('read'),
  asyncHandler(async (req, res) => {
    const today = ymd(new Date());
    const data = await generateSmartReport(null, {
      type: 'payroll',
      from: String(req.query.from || `${today.slice(0, 7)}-01`),
      to: String(req.query.to || today),
      deptId: typeof req.query.dept_id === 'string' ? req.query.dept_id : undefined,
    });
    res.json({ ok: true, from: data.from, to: data.to, summary: data.summary, payroll: data.rows });
  })
);
