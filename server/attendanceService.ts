import {
  addDaysStr,
  buildWorkingDayCache,
  calcLateMins,
  calcOtMins,
  dateList,
  DAY_NAMES_AR,
  dayInfo,
  fmtDT,
  fsec,
  hm,
  isWorkingDay,
  rotBounds,
  shiftSlots,
  ymd,
  type AttendanceLogLike,
  type EmployeeShiftLike,
  type ShiftLike,
  type WorkingDayCache,
} from '../src/shared/attendanceMath.ts';
import { getActiveDb } from './dbManager.ts';
import { sqlInsertIgnore } from './schema.ts';
import { broadcastEvent, recordSyncChange } from './syncEngine.ts';
import type { DbAdapter } from './types.ts';

export async function loadWorkingCache(db: DbAdapter): Promise<WorkingDayCache> {
  const [holidays, shiftDays, shifts] = await Promise.all([
    db.queryAll<{ hol_date: string; is_fixed: number; name: string; approved: number }>(
      `SELECT hol_date, is_fixed, name, approved FROM holidays`
    ),
    db.queryAll<{ shift_id: number; day_of_week: number; is_working: number }>(
      `SELECT shift_id, day_of_week, is_working FROM shift_days`
    ),
    db.queryAll<ShiftLike & { id: number }>(`SELECT * FROM shifts`),
  ]);
  return buildWorkingDayCache(holidays, shiftDays, shifts);
}

export async function loadPunchMap(
  db: DbAdapter,
  from: string,
  to: string,
  deptScope: number | null
): Promise<Record<string, string[]>> {
  const lo = `${addDaysStr(from, -1)} 00:00:00`;
  const hi = `${addDaysStr(to, 2)} 00:00:00`;
  const sql = deptScope
    ? `SELECT dp.enroll_id, dp.punch_time FROM device_punches dp JOIN employees e ON e.enroll_id = dp.enroll_id WHERE e.dept_id = ? AND dp.punch_time >= ? AND dp.punch_time < ? ORDER BY dp.punch_time`
    : `SELECT enroll_id, punch_time FROM device_punches WHERE punch_time >= ? AND punch_time < ? ORDER BY punch_time`;
  const params = deptScope ? [deptScope, lo, hi] : [lo, hi];
  const rows = await db.queryAll<{ enroll_id: string; punch_time: string }>(sql, params);
  const map: Record<string, string[]> = {};
  for (const r of rows) {
    if (!map[r.enroll_id]) map[r.enroll_id] = [];
    map[r.enroll_id].push(r.punch_time);
  }
  return map;
}

export async function loadScopedEmployees(
  db: DbAdapter,
  deptScope: number | null
): Promise<EmployeeShiftLike[]> {
  const where = deptScope ? `WHERE e.dept_id = ?` : '';
  const params = deptScope ? [deptScope] : [];
  const rows = await db.queryAll<EmployeeShiftLike>(
    `SELECT e.*, d.name AS dept_name, es.name AS status_name, s.name AS shift_name, s.start_time, s.end_time, s.shift_type,
      s.is_rotating, s.rot_on, s.rot_off, s.rot_teams, s.rot_anchor, s.rot_absent_days, s.rot_cps, s.rot_tol,
      s.grace_mins, s.ot_after_mins, s.punch_before, s.miss_policy, s.apply_holidays, sec.name AS section_name
     FROM employees e
     LEFT JOIN departments d ON e.dept_id = d.id
     LEFT JOIN employment_statuses es ON e.status_id = es.id
     LEFT JOIN shifts s ON e.shift_id = s.id
     LEFT JOIN sections sec ON e.section_id = sec.id
     ${where}
     ORDER BY e.id`,
    params
  );
  return rows.sort(
    (a, b) =>
      (Number(a.enroll_id) || 0) - (Number(b.enroll_id) || 0) ||
      String(a.enroll_id).localeCompare(String(b.enroll_id))
  );
}

export function parsePunchLine(line: string): { enroll: string; date: string; time: string } | null {
  const clean = line.replace(/"/g, '');
  const m = clean.match(/^\s*(\S+?)[\t,;\s]+(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/);
  if (!m) return null;
  const time = fsec(m[3]);
  return time ? { enroll: m[1], date: m[2], time } : null;
}

export function parsePunchObject(p: { user_id?: string | number; id?: string | number; enroll_id?: string | number; time?: string; punch_time?: string; timestamp?: string }) {
  const enroll = String(p.enroll_id ?? p.user_id ?? p.id ?? '').trim();
  const rawTime = String(p.time ?? p.punch_time ?? p.timestamp ?? '');
  const m = rawTime.match(/(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/);
  if (!enroll || !m) return null;
  const time = fsec(m[2]);
  return time ? { enroll, date: m[1], time } : null;
}

async function recomputeRotating(
  db: DbAdapter,
  emp: EmployeeShiftLike,
  sh: ShiftLike,
  D: string
): Promise<boolean> {
  const { st, en } = rotBounds(sh, D);
  const lo = fmtDT(new Date(st.getTime() - 120 * 60000));
  const hi = fmtDT(new Date(en.getTime() + 120 * 60000));
  const rows = await db.queryAll<{ punch_time: string }>(
    `SELECT punch_time FROM device_punches WHERE enroll_id = ? AND punch_time BETWEEN ? AND ? ORDER BY punch_time`,
    [emp.enroll_id, lo, hi]
  );
  const P = rows.map((r) => r.punch_time);
  const a1 = fmtDT(new Date(st.getTime() - 120 * 60000));
  const a2 = fmtDT(new Date(st.getTime() + 6 * 3600000));
  const b1 = fmtDT(new Date(en.getTime() - 6 * 3600000));

  const ins = P.filter((p) => p >= a1 && p <= a2);
  const outs = P.filter((p) => p >= b1);
  const tin = ins.length ? ins[0].slice(11) : null;
  const tout = outs.length ? outs[outs.length - 1].slice(11) : null;
  if (!tin && !tout) return false;

  const late = tin ? calcLateMins(tin, sh.start_time, sh.grace_mins ?? 0, true) : 0;
  const ot = tout ? calcOtMins(tout, sh.end_time, sh.ot_after_mins ?? 0, true) : 0;
  const now = new Date().toISOString();
  const uid = `${emp.enroll_id}|${D}`;

  const ex = await db.queryOne<{ id: number }>(
    `SELECT id FROM attendance_logs WHERE emp_id = ? AND att_date = ?`,
    [emp.id, D]
  );
  if (ex) {
    await db.run(
      `UPDATE attendance_logs SET time_in=?, time_out=?, late_mins=?, ot_mins=?, sync_uid=?, updated_at=? WHERE id=?`,
      [tin, tout, late, ot, uid, now, ex.id]
    );
  } else {
    await db.run(
      `INSERT INTO attendance_logs (emp_id, att_date, time_in, time_out, late_mins, ot_mins, notes, sync_uid, updated_at) VALUES (?,?,?,?,?,?,'بصمة مناوبة',?,?)`,
      [emp.id, D, tin, tout, late, ot, uid, now]
    );
  }
  await recordSyncChange(db, 'attendance_logs', uid, 'UPSERT', {
    enroll_id: emp.enroll_id,
    att_date: D,
    time_in: tin,
    time_out: tout,
    late_mins: late,
    ot_mins: ot,
    notes: 'بصمة مناوبة',
  });
  return true;
}

export async function ingestPunches(
  deviceId: number,
  punches: Array<{ enroll: string; date: string; time: string }>,
  username: string,
  sourceLabel: string
): Promise<{ total: number; fresh: number; applied: number; unknown: string[] }> {
  const db = getActiveDb();
  const allEmps = await db.queryAll<EmployeeShiftLike>(`SELECT * FROM employees`);
  const empByEnroll = new Map<string, EmployeeShiftLike>();
  for (const e of allEmps) empByEnroll.set(e.enroll_id, e);

  const allShifts = await db.queryAll<ShiftLike & { id: number }>(`SELECT * FROM shifts`);
  const shiftMap = new Map<number, ShiftLike & { id: number }>();
  for (const s of allShifts) shiftMap.set(s.id, s);

  const unknown = new Set<string>();
  const valid: Array<{ enroll: string; date: string; time: string }> = [];
  for (const p of punches) {
    if (empByEnroll.has(p.enroll)) valid.push(p);
    else unknown.add(p.enroll);
  }

  let fresh: Array<{ enroll: string; date: string; time: string }> = [];
  const now = new Date().toISOString();

  await db.transaction(async () => {
    const insertSql = sqlInsertIgnore(db.engine, 'device_punches', [
      'device_id',
      'enroll_id',
      'punch_time',
      'sync_uid',
      'updated_at',
    ]);
    const rows = valid.map((p) => {
      const pt = `${p.date} ${p.time}`;
      return [deviceId || 0, p.enroll, pt, `${deviceId || 0}|${p.enroll}|${pt}`, now];
    });
    const changes = await db.runBatch(insertSql, rows);
    fresh = valid.filter((_, idx) => (changes[idx] || 0) > 0);
    for (const p of fresh) {
      const pt = `${p.date} ${p.time}`;
      await recordSyncChange(db, 'device_punches', `${deviceId || 0}|${p.enroll}|${pt}`, 'UPSERT', {
        device_id: deviceId || 0,
        enroll_id: p.enroll,
        punch_time: pt,
      });
    }
  });

  let applied = 0;
  if (fresh.length > 0) {
    const groups: Record<string, string[]> = {};
    const rotTodo: Record<string, { emp: EmployeeShiftLike; sh: ShiftLike; D: string }> = {};
    for (const p of fresh) {
      const emp = empByEnroll.get(p.enroll);
      const sh = emp?.shift_id ? shiftMap.get(emp.shift_id) : undefined;
      if (emp && sh && sh.is_rotating) {
        for (const D of [p.date, addDaysStr(p.date, -1)]) {
          rotTodo[`${emp.id}|${D}`] = { emp, sh, D };
        }
      } else {
        const key = `${p.enroll}|${p.date}`;
        if (!groups[key]) groups[key] = [];
        groups[key].push(p.time);
      }
    }

    const cache = await loadWorkingCache(db);
    const keys = Object.keys(groups);
    const dates = keys.map((k) => k.split('|')[1]).sort();
    const existingMap: Record<string, AttendanceLogLike> = {};
    if (dates.length > 0) {
      const exRows = await db.queryAll<AttendanceLogLike>(
        `SELECT * FROM attendance_logs WHERE att_date BETWEEN ? AND ?`,
        [dates[0], dates[dates.length - 1]]
      );
      for (const l of exRows) {
        existingMap[`${l.emp_id}|${l.att_date}`] = l;
      }
    }

    await db.transaction(async () => {
      for (const k of keys) {
        const [enroll, date] = k.split('|');
        const emp = empByEnroll.get(enroll);
        if (!emp) continue;
        const times = groups[k].sort();
        const ex = existingMap[`${emp.id}|${date}`];
        const tin = [ex?.time_in, times[0]].filter(Boolean).sort()[0] || null;
        let tout = [ex?.time_out, times[times.length - 1]].filter(Boolean).sort().pop() || null;
        if (tout === tin) tout = null;

        const sh = emp.shift_id ? shiftMap.get(emp.shift_id) : undefined;
        const overnight = sh?.shift_type === 'Overnight';
        const late = sh && tin ? calcLateMins(tin, sh.start_time, sh.grace_mins ?? 0, overnight) : 0;
        const ot = sh && tout ? calcOtMins(tout, sh.end_time, sh.ot_after_mins ?? 0, overnight) : 0;
        const uid = `${emp.enroll_id}|${date}`;

        if (ex && ex.id) {
          await db.run(
            `UPDATE attendance_logs SET time_in=?, time_out=?, late_mins=?, ot_mins=?, sync_uid=?, updated_at=? WHERE id=?`,
            [tin, tout, late, ot, uid, now, ex.id]
          );
        } else {
          await db.run(
            `INSERT INTO attendance_logs (emp_id, att_date, time_in, time_out, late_mins, ot_mins, notes, sync_uid, updated_at) VALUES (?,?,?,?,?,?,'بصمة جهاز',?,?)`,
            [emp.id, date, tin, tout, late, ot, uid, now]
          );
        }
        await recordSyncChange(db, 'attendance_logs', uid, 'UPSERT', {
          enroll_id: emp.enroll_id,
          att_date: date,
          time_in: tin,
          time_out: tout,
          late_mins: late,
          ot_mins: ot,
          notes: ex?.notes || 'بصمة جهاز',
        });
        applied++;
      }

      for (const key of Object.keys(rotTodo)) {
        const { emp, sh, D } = rotTodo[key];
        if (isWorkingDay(D, emp.shift_id, emp.rot_team, cache).working) {
          if (await recomputeRotating(db, emp, sh, D)) applied++;
        }
      }
    });
  }

  await db.run(
    `INSERT INTO user_operation_logs (timestamp, username, op_type, module, details) VALUES (?,?,?,?,?)`,
    [
      new Date().toLocaleString('sv-SE'),
      username,
      'INSERT',
      'الأجهزة',
      `${sourceLabel}: ${punches.length} حركة، جديدة ${fresh.length}، غير معرّفة ${unknown.size}`,
    ]
  );

  if (fresh.length > 0) {
    broadcastEvent('punches_ingested', { fresh: fresh.length, applied });
  }

  return {
    total: punches.length,
    fresh: fresh.length,
    applied,
    unknown: [...unknown],
  };
}

export async function getDashboardSummary(
  deptScope: number | null,
  dayStr?: string,
  fromStr?: string,
  toStr?: string
) {
  const db = getActiveDb();
  const today = ymd(new Date());
  const day = dayStr || today;
  const from = fromStr || addDaysStr(day, -6);
  const to = toStr || day;
  const lo = [from, addDaysStr(day, -13)].sort()[0];
  const hi = [to, day].sort().pop()!;

  const [emps, depts, hols, pendingLeaves, logs, punchMap, cache] = await Promise.all([
    loadScopedEmployees(db, deptScope),
    deptScope
      ? db.queryAll(`SELECT * FROM departments WHERE id = ?`, [deptScope])
      : db.queryAll(`SELECT * FROM departments`),
    db.queryAll<{ id: number; name: string; hol_date: string; approved: number }>(
      `SELECT * FROM holidays ORDER BY hol_date ASC`
    ),
    deptScope
      ? db.queryAll(
          `SELECT l.*, e.full_name, ec.name AS excuse_name FROM leaves l JOIN employees e ON l.emp_id = e.id LEFT JOIN excuse_codes ec ON l.excuse_code_id = ec.id WHERE l.status='Pending' AND e.dept_id = ? ORDER BY l.id DESC`,
          [deptScope]
        )
      : db.queryAll(
          `SELECT l.*, e.full_name, ec.name AS excuse_name FROM leaves l JOIN employees e ON l.emp_id = e.id LEFT JOIN excuse_codes ec ON l.excuse_code_id = ec.id WHERE l.status='Pending' ORDER BY l.id DESC`
        ),
    deptScope
      ? db.queryAll<AttendanceLogLike>(
          `SELECT a.*, ec.name AS excuse_name, ec.clear_late, ec.clear_absent FROM attendance_logs a JOIN employees e ON a.emp_id = e.id LEFT JOIN excuse_codes ec ON a.excuse_code_id = ec.id WHERE e.dept_id = ? AND a.att_date BETWEEN ? AND ?`,
          [deptScope, lo, hi]
        )
      : db.queryAll<AttendanceLogLike>(
          `SELECT a.*, ec.name AS excuse_name, ec.clear_late, ec.clear_absent FROM attendance_logs a LEFT JOIN excuse_codes ec ON a.excuse_code_id = ec.id WHERE a.att_date BETWEEN ? AND ?`,
          [lo, hi]
        ),
    loadPunchMap(db, lo, hi, deptScope),
    loadWorkingCache(db),
  ]);

  const lgMap: Record<string, AttendanceLogLike> = {};
  for (const l of logs) {
    lgMap[`${l.att_date}|${l.emp_id}`] = l;
  }

  const statForDay = (d: string, withDepts = false) => {
    let present = 0;
    let late = 0;
    let absent = 0;
    let excused = 0;
    let off = 0;
    let upcoming = 0;
    let otCount = 0;
    let incomplete = 0;
    const deptCounts: Record<string, { present: number; total: number }> = {};

    for (const emp of emps) {
      const lg = lgMap[`${d}|${emp.id}`];
      const info = dayInfo(emp, d, lg, punchMap, cache, today);
      if (info.status === 'present') present++;
      else if (info.status === 'late') late++;
      else if (info.status === 'absent') absent++;
      else if (info.status === 'excused') excused++;
      else if (info.status === 'off' || info.status === 'holiday') off++;
      else if (info.status === 'upcoming') upcoming++;

      if (info.ot > 0) otCount++;
      if (info.incomplete) incomplete++;

      if (withDepts && (info.status === 'present' || info.status === 'late' || info.status === 'absent')) {
        const dn = emp.dept_name || 'بدون قسم';
        if (!deptCounts[dn]) deptCounts[dn] = { present: 0, total: 0 };
        deptCounts[dn].total++;
        if (info.status !== 'absent') deptCounts[dn].present++;
      }
    }

    const base = present + late + absent;
    const rate = base > 0 ? Math.round(((present + late) / base) * 100) : 0;
    return {
      date: d,
      present,
      late,
      absent,
      excused,
      off,
      upcoming,
      otCount,
      incomplete,
      rate,
      deptRates: Object.entries(deptCounts).map(([name, val]) => ({
        name,
        rate: val.total > 0 ? Math.round((val.present / val.total) * 100) : 0,
        present: val.present,
        total: val.total,
      })),
    };
  };

  const todayStats = statForDay(day, true);
  const trendDays = Array.from({ length: 14 }, (_, i) => addDaysStr(day, i - 13)).map((d) =>
    statForDay(d, false)
  );

  const periodAll = dateList(from, to).slice(-31);
  const periodSeries = periodAll.map((d) => statForDay(d, false));

  // Smart operational anomalies over last 7 days
  const anomalyWindow = Array.from({ length: 7 }, (_, i) => addDaysStr(day, i - 6));
  const empAnomalies: Array<{
    empId: number;
    enrollId: string;
    fullName: string;
    deptName: string;
    lateDays: number;
    absentDays: number;
    incompleteDays: number;
    totalLateMins: number;
  }> = [];

  for (const emp of emps) {
    let lateDays = 0;
    let absentDays = 0;
    let incompleteDays = 0;
    let totalLateMins = 0;
    for (const d of anomalyWindow) {
      const lg = lgMap[`${d}|${emp.id}`];
      const info = dayInfo(emp, d, lg, punchMap, cache, today);
      if (info.late > 0) {
        lateDays++;
        totalLateMins += info.late;
      }
      if (info.status === 'absent') absentDays++;
      if (info.incomplete) incompleteDays++;
    }
    if (lateDays >= 2 || absentDays >= 2 || incompleteDays >= 1) {
      empAnomalies.push({
        empId: emp.id,
        enrollId: emp.enroll_id,
        fullName: emp.full_name || '',
        deptName: emp.dept_name || '-',
        lateDays,
        absentDays,
        incompleteDays,
        totalLateMins,
      });
    }
  }
  empAnomalies.sort((a, b) => b.absentDays * 3 + b.lateDays * 2 + b.incompleteDays - (a.absentDays * 3 + a.lateDays * 2 + a.incompleteDays));

  const recentLogs = await db.queryAll(
    deptScope
      ? `SELECT a.*, e.full_name, e.enroll_id, ec.name AS excuse_name FROM attendance_logs a JOIN employees e ON a.emp_id = e.id LEFT JOIN excuse_codes ec ON a.excuse_code_id = ec.id WHERE e.dept_id = ? ORDER BY a.id DESC LIMIT 8`
      : `SELECT a.*, e.full_name, e.enroll_id, ec.name AS excuse_name FROM attendance_logs a JOIN employees e ON a.emp_id = e.id LEFT JOIN excuse_codes ec ON a.excuse_code_id = ec.id ORDER BY a.id DESC LIMIT 8`,
    deptScope ? [deptScope] : []
  );

  const approvedHolidays = hols.filter((h) => h.approved !== 0);
  const pendingHolidaysCount = hols.filter((h) => h.approved === 0).length;

  return {
    day,
    from,
    to,
    kpis: {
      totalEmployees: emps.length,
      totalDepts: depts.length,
      approvedHolidays: approvedHolidays.length,
      pendingHolidays: pendingHolidaysCount,
      pendingLeaves: pendingLeaves.length,
      presentTotal: todayStats.present + todayStats.late,
      onTimeCount: todayStats.present,
      lateCount: todayStats.late,
      absentCount: todayStats.absent,
      otCount: todayStats.otCount,
      excusedCount: todayStats.excused,
      offCount: todayStats.off,
      upcomingCount: todayStats.upcoming,
      incompleteCount: todayStats.incomplete,
      attendanceRate: todayStats.rate,
      rateDelta:
        trendDays.length >= 2 ? todayStats.rate - trendDays[trendDays.length - 2].rate : 0,
    },
    todayBreakdown: todayStats,
    deptRates: todayStats.deptRates,
    trend14d: trendDays,
    periodSeries,
    upcomingHolidays: approvedHolidays.filter((h) => h.hol_date >= day).slice(0, 6),
    pendingLeaves: pendingLeaves.slice(0, 6),
    recentLogs,
    anomalies: empAnomalies.slice(0, 10),
  };
}

export async function getTimesheetData(
  deptScope: number | null,
  params: { date?: string; deptId?: string; sectionId?: string; shiftId?: string; search?: string }
) {
  const db = getActiveDb();
  const today = ymd(new Date());
  const date = params.date || today;
  const [allEmps, logs, punchMap, cache] = await Promise.all([
    loadScopedEmployees(db, deptScope),
    deptScope
      ? db.queryAll<AttendanceLogLike>(
          `SELECT a.*, ec.name AS excuse_name, ec.is_paid, ec.clear_late, ec.clear_absent FROM attendance_logs a JOIN employees e ON a.emp_id = e.id LEFT JOIN excuse_codes ec ON a.excuse_code_id = ec.id WHERE e.dept_id = ? AND a.att_date = ?`,
          [deptScope, date]
        )
      : db.queryAll<AttendanceLogLike>(
          `SELECT a.*, ec.name AS excuse_name, ec.is_paid, ec.clear_late, ec.clear_absent FROM attendance_logs a LEFT JOIN excuse_codes ec ON a.excuse_code_id = ec.id WHERE a.att_date = ?`,
          [date]
        ),
    loadPunchMap(db, date, date, deptScope),
    loadWorkingCache(db),
  ]);

  const lgMap: Record<number, AttendanceLogLike> = {};
  for (const l of logs) lgMap[l.emp_id] = l;

  const q = (params.search || '').trim().toLowerCase();
  const filtered = allEmps.filter((e) => {
    if (params.deptId && String(e.dept_id) !== params.deptId) return false;
    if (params.sectionId && String(e.section_id) !== params.sectionId) return false;
    if (params.shiftId && String(e.shift_id) !== params.shiftId) return false;
    if (q && !(e.full_name || '').toLowerCase().includes(q) && !e.enroll_id.toLowerCase().includes(q)) return false;
    return true;
  });

  const counts = { all: 0, present: 0, late: 0, absent: 0, excused: 0, off: 0, missing: 0 };
  let lateSum = 0;
  let otSum = 0;

  const rows = filtered.map((emp) => {
    const lg = lgMap[emp.id];
    const info = dayInfo(emp, date, lg, punchMap, cache, today);
    counts.all++;
    if (info.status === 'present' || info.status === 'late') counts.present++;
    if (info.status === 'late') {
      counts.late++;
      lateSum += info.late;
    }
    if (info.status === 'absent') counts.absent++;
    if (info.status === 'excused') counts.excused++;
    if (info.status === 'off' || info.status === 'holiday') counts.off++;
    if (info.incomplete) counts.missing++;
    otSum += info.ot;

    return {
      emp: {
        id: emp.id,
        enroll_id: emp.enroll_id,
        full_name: emp.full_name,
        dept_id: emp.dept_id,
        dept_name: emp.dept_name || '-',
        section_name: emp.section_name || '-',
        status_name: emp.status_name || '-',
        shift_name: emp.shift_name || '-',
        is_rotating: Boolean(emp.is_rotating),
        rot_team: emp.rot_team || 1,
      },
      log: lg || null,
      info,
      dayName: DAY_NAMES_AR[new Date(`${date}T12:00:00`).getDay()],
      workedText: info.worked ? hm(info.worked) : '-',
    };
  });

  const base = counts.all - counts.off - counts.excused;
  const rate = base > 0 ? Math.round((counts.present / base) * 100) : 0;

  return {
    date,
    dayName: DAY_NAMES_AR[new Date(`${date}T12:00:00`).getDay()],
    counts,
    rate,
    lateSum,
    otSum,
    rows,
  };
}

export async function generateSmartReport(
  deptScope: number | null,
  params: {
    type: string;
    from: string;
    to: string;
    deptId?: string;
    sectionId?: string;
    shiftId?: string;
    empId?: string;
  }
) {
  const db = getActiveDb();
  const today = ymd(new Date());
  const { type, from, to } = params;
  if (!from || !to || to < from) throw new Error('نطاق التاريخ غير صحيح');
  const days = dateList(from, to);
  if (days.length > 366) throw new Error('الحد الأقصى لنطاق التقرير 366 يوماً');

  const allEmps = await loadScopedEmployees(db, deptScope);
  const emps = allEmps.filter((e) => {
    if (params.deptId && String(e.dept_id) !== params.deptId) return false;
    if (params.sectionId && String(e.section_id) !== params.sectionId) return false;
    if (params.shiftId && String(e.shift_id) !== params.shiftId) return false;
    if (params.empId && String(e.id) !== params.empId) return false;
    return true;
  });

  if (type === 'individual' && emps.length === 0) {
    throw new Error('اختر موظفاً لعرض التقرير الفردي');
  }

  const targetEmps = type === 'individual' ? [emps[0]] : emps;
  const needPunches =
    type !== 'payroll' || targetEmps.some((e) => e.miss_policy === 'absent' && shiftSlots(e).length > 0);

  const [logs, punchMap, cache, settingsRows] = await Promise.all([
    deptScope
      ? db.queryAll<AttendanceLogLike>(
          `SELECT a.*, ec.name AS excuse_name, ec.is_paid, ec.clear_late, ec.clear_absent FROM attendance_logs a JOIN employees e ON a.emp_id = e.id LEFT JOIN excuse_codes ec ON a.excuse_code_id = ec.id WHERE e.dept_id = ? AND a.att_date BETWEEN ? AND ?`,
          [deptScope, from, to]
        )
      : db.queryAll<AttendanceLogLike>(
          `SELECT a.*, ec.name AS excuse_name, ec.is_paid, ec.clear_late, ec.clear_absent FROM attendance_logs a LEFT JOIN excuse_codes ec ON a.excuse_code_id = ec.id WHERE a.att_date BETWEEN ? AND ?`,
          [from, to]
        ),
    needPunches ? loadPunchMap(db, from, to, deptScope) : Promise.resolve(null),
    loadWorkingCache(db),
    db.queryAll<{ key: string; value: string }>(`SELECT * FROM app_settings`),
  ]);

  const cfg: Record<string, string> = {};
  for (const s of settingsRows) cfg[s.key] = s.value;
  const WM = Math.max(1, Number(cfg.work_minutes) || 480);
  const MD = Math.max(1, Number(cfg.month_days) || 30);
  const OTM = Math.max(1, Number(cfg.ot_multiplier) || 1.5);

  const lgMap: Record<string, AttendanceLogLike> = {};
  for (const l of logs) lgMap[`${l.emp_id}|${l.att_date}`] = l;

  const summary = {
    present: 0,
    late: 0,
    lateMins: 0,
    early: 0,
    absent: 0,
    excused: 0,
    otMins: 0,
    missing: 0,
    netPayroll: 0,
  };

  let columns: string[] = [];
  const rows: Array<Record<string, any>> = [];

  if (type === 'payroll') {
    columns = [
      'رقم البصمة',
      'الموظف',
      'القسم',
      'الشعبة',
      'صفة العمل',
      'حضور / متوقع',
      'أعذار',
      'غياب',
      'تأخير (د)',
      'أوفر (د)',
      'الأساسي',
      'الاستقطاعات',
      'إضافي OT',
      'الصافي',
    ];

    for (const emp of targetEmps) {
      let exp = 0;
      let pres = 0;
      let exc = 0;
      let unp = 0;
      let lm = 0;
      let om = 0;

      for (const d of days) {
        const lg = lgMap[`${emp.id}|${d}`];
        const i = dayInfo(emp, d, lg, punchMap, cache, today);
        if (i.wd.working) exp++;
        if (i.status === 'present' || i.status === 'late') {
          if (i.wd.working) pres++;
          lm += i.late;
          om += i.ot;
        } else if (i.status === 'excused') {
          if (i.wd.working) exc++;
          if (lg && !lg.is_paid) unp++;
        }
      }

      const absent = Math.max(exp - pres - exc, 0);
      const monthly = (emp.pay_type || 'monthly') === 'monthly';
      const absF = emp.is_rotating ? emp.rot_absent_days || 1 : 1;
      const sal = Number(emp.salary) || 0;
      const rate =
        emp.pay_type === 'daily'
          ? sal
          : emp.pay_type === 'hourly'
          ? sal * (WM / 60)
          : sal / MD;
      const base = monthly ? sal : (pres + exc - unp) * rate;
      const ded = Math.round((monthly ? (absent * absF + unp) * rate : 0) + (lm / WM) * rate);
      const otp = Math.round((om / WM) * rate * OTM);
      const net = Math.max(Math.round(base - ded + otp), 0);

      summary.lateMins += lm;
      summary.otMins += om;
      summary.netPayroll += net;
      summary.absent += absent;

      rows.push({
        enroll_id: emp.enroll_id,
        full_name: emp.full_name,
        dept_name: emp.dept_name || '-',
        section_name: emp.section_name || '-',
        status_name: emp.status_name || '-',
        attendance_ratio: `${pres} / ${exp}`,
        excused: exc,
        absent,
        late_mins: lm,
        ot_mins: om,
        base: Math.round(base),
        deductions: ded,
        overtime_pay: otp,
        net,
      });
    }
  } else {
    for (const emp of targetEmps) {
      for (const d of days) {
        const lg = lgMap[`${emp.id}|${d}`];
        const i = dayInfo(emp, d, lg, punchMap, cache, today);
        if (i.status === 'present' || i.status === 'late') summary.present++;
        if (i.late > 0) {
          summary.late++;
          summary.lateMins += i.late;
        }
        if (i.early > 0) summary.early++;
        if (i.status === 'absent') summary.absent++;
        if (i.status === 'excused') summary.excused++;
        summary.otMins += i.ot;
        if (i.incomplete) summary.missing++;

        const includeDaily =
          (type === 'daily' || type === 'individual') &&
          (Boolean(lg) || i.wd.working || type === 'individual' || Boolean(i.ev && i.ev.punches.length));
        const include =
          includeDaily ||
          (type === 'late' && i.late > 0) ||
          (type === 'early' && i.early > 0) ||
          (type === 'absent' && (i.status === 'absent' || i.status === 'excused')) ||
          (type === 'overtime' && i.ot > 0) ||
          (type === 'missing' && i.incomplete);

        if (include && rows.length < 10000) {
          rows.push({
            date: d,
            dayName: DAY_NAMES_AR[new Date(`${d}T12:00:00`).getDay()],
            enroll_id: emp.enroll_id,
            full_name: emp.full_name,
            dept_name: emp.dept_name || '-',
            section_name: emp.section_name || '-',
            shift_name: emp.shift_name || '-',
            start_time: emp.start_time || '-',
            end_time: emp.end_time || '-',
            time_in: lg?.time_in || '--:--:--',
            time_out: lg?.time_out || '--:--:--',
            worked: i.worked ? hm(i.worked) : '-',
            late_mins: i.late,
            early_mins: i.early,
            ot_mins: i.ot,
            status: i.status,
            incomplete: i.incomplete,
            excuse_name: lg?.excuse_name || null,
            notes: lg?.notes || null,
            wd: i.wd,
            ev: i.ev,
          });
        }
      }
    }
  }

  // Grouped leave summary for daily & individual reports
  let leavePeriods: Array<{
    enroll_id: string;
    full_name: string;
    excuse_name: string;
    is_paid: number;
    from: string;
    to: string;
    days: number;
    notes: string;
  }> = [];

  if (type === 'daily' || type === 'individual') {
    const empById = new Map<number, EmployeeShiftLike>();
    for (const e of targetEmps) empById.set(e.id, e);
    const excRows = await db.queryAll<{
      emp_id: number;
      att_date: string;
      notes: string | null;
      excuse_code_id: number;
      excuse_name: string;
      is_paid: number;
    }>(
      `SELECT a.emp_id, a.att_date, a.notes, a.excuse_code_id, ec.name AS excuse_name, ec.is_paid
       FROM attendance_logs a JOIN excuse_codes ec ON a.excuse_code_id = ec.id
       WHERE a.att_date BETWEEN ? AND ?
       ORDER BY a.emp_id, a.excuse_code_id, a.att_date`,
      [from, to]
    );
    let cur: any = null;
    for (const r of excRows) {
      const emp = empById.get(r.emp_id);
      if (!emp) continue;
      const isNext =
        cur &&
        cur.emp_id === r.emp_id &&
        cur.excuse_code_id === r.excuse_code_id &&
        addDaysStr(cur.to, 1) === r.att_date;
      if (isNext) {
        cur.to = r.att_date;
        cur.days++;
        if (r.notes && !cur.notesArr.includes(r.notes)) cur.notesArr.push(r.notes);
      } else {
        cur = {
          emp_id: r.emp_id,
          enroll_id: emp.enroll_id,
          full_name: emp.full_name || '',
          excuse_code_id: r.excuse_code_id,
          excuse_name: r.excuse_name,
          is_paid: r.is_paid,
          from: r.att_date,
          to: r.att_date,
          days: 1,
          notesArr: r.notes ? [r.notes] : [],
        };
        leavePeriods.push(cur);
      }
    }
    leavePeriods = leavePeriods.map((p: any) => ({
      enroll_id: p.enroll_id,
      full_name: p.full_name,
      excuse_name: p.excuse_name,
      is_paid: p.is_paid,
      from: p.from,
      to: p.to,
      days: p.days,
      notes: p.notesArr.join(' — ') || '-',
    }));
  }

  return {
    type,
    from,
    to,
    columns,
    summary,
    rows,
    employeeProfile:
      type === 'individual' && targetEmps[0]
        ? {
            ...targetEmps[0],
            slots: shiftSlots(targetEmps[0]),
          }
        : null,
    leavePeriods,
  };
}

export function parseICS(text: string, years: number[]): Array<{ date: string; name: string }> {
  const out: Array<{ date: string; name: string }> = [];
  const lines = text.replace(/\r/g, '').replace(/\n[ \t]/g, '').split('\n');
  const unesc = (v: string) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
  const dt = (v: string) => {
    const m = /(\d{4})(\d{2})(\d{2})/.exec(v);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  };
  let ev: { s?: string | null; e?: string | null; n?: string; r?: string } | null = null;
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') {
      ev = {};
      continue;
    }
    if (l === 'END:VEVENT') {
      if (ev && ev.s && ev.n) {
        const end = ev.e && ev.e > ev.s ? ev.e : addDaysStr(ev.s, 1);
        const len = Math.min(
          Math.max(1, Math.round((new Date(`${end}T12:00:00`).getTime() - new Date(`${ev.s}T12:00:00`).getTime()) / 86400000)),
          31
        );
        const targetYears = /FREQ=YEARLY/i.test(ev.r || '') ? years : [null];
        for (const yy of targetYears) {
          const start = yy === null ? ev.s : `${yy}${ev.s.slice(4)}`;
          for (let k = 0; k < len; k++) out.push({ date: addDaysStr(start, k), name: ev.n });
        }
      }
      ev = null;
      continue;
    }
    if (!ev) continue;
    const i = l.indexOf(':');
    if (i < 0) continue;
    const key = l.slice(0, i).split(';')[0].toUpperCase();
    const val = l.slice(i + 1);
    if (key === 'DTSTART') ev.s = dt(val);
    else if (key === 'DTEND') ev.e = dt(val);
    else if (key === 'SUMMARY') ev.n = unesc(val);
    else if (key === 'RRULE') ev.r = val;
  }
  return out;
}

export async function applyHolidayList(
  db: DbAdapter,
  list: Array<{ date: string; name: string }>,
  years: number[]
): Promise<number> {
  const skipSetting = await db.queryOne<{ value: string }>(
    `SELECT value FROM app_settings WHERE ${db.engine === 'mysql' ? '`key`' : 'key'} = ?`,
    ['hol_skip']
  );
  let skip = new Set<string>();
  try {
    skip = new Set(JSON.parse(skipSetting?.value || '[]'));
  } catch {
    skip = new Set();
  }

  const fixedRows = await db.queryAll<{ hol_date: string }>(
    `SELECT hol_date FROM holidays WHERE is_fixed = 1`
  );
  const fixed = new Set(fixedRows.map((r) => r.hol_date.slice(5)));

  const map: Record<string, string[]> = {};
  for (const h of list) {
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(h.date) &&
      years.includes(Number(h.date.slice(0, 4))) &&
      h.name &&
      !skip.has(h.date) &&
      !fixed.has(h.date.slice(5))
    ) {
      if (!map[h.date]) map[h.date] = [];
      map[h.date].push(h.name);
    }
  }

  let added = 0;
  await db.transaction(async () => {
    for (const y of years) {
      if (list.some((h) => h.date.startsWith(`${y}-`))) {
        await db.run(`DELETE FROM holidays WHERE source = 'auto' AND approved = 0 AND hol_date LIKE ?`, [
          `${y}-%`,
        ]);
      }
    }
    const existing = await db.queryAll<{ hol_date: string }>(`SELECT hol_date FROM holidays`);
    const have = new Set(existing.map((r) => r.hol_date));
    const now = new Date().toISOString();
    for (const d of Object.keys(map)) {
      if (have.has(d)) continue;
      const mergedName = [...new Set(map[d])].join(' / ');
      await db.run(
        `INSERT INTO holidays (name, hol_date, source, is_fixed, approved, sync_uid, updated_at) VALUES (?, ?, 'auto', 0, 0, ?, ?)`,
        [mergedName, d, `hol|${d}`, now]
      );
      added++;
    }
  });

  return added;
}
