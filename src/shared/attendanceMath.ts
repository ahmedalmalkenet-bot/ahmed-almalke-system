export const DAY_NAMES_AR = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseD(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDaysStr(d: string, n: number): string {
  const x = parseD(d);
  x.setDate(x.getDate() + n);
  return ymd(x);
}

export function dateList(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = from;
  let guard = 0;
  while (cur <= to && guard++ < 400) {
    out.push(cur);
    cur = addDaysStr(cur, 1);
  }
  return out;
}

export function fmtDT(d: Date): string {
  return `${ymd(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function fsec(t?: string | null): string | null {
  if (!t) return null;
  const clean = t.trim();
  return clean.length === 5 ? `${clean}:00` : clean;
}

export function toMin(t?: string | null): number | null {
  if (!t) return null;
  const parts = t.split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return null;
  return parts[0] * 60 + parts[1];
}

export function toSec(t: string): number {
  const parts = t.split(':').map(Number);
  return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
}

export function hm(mins: number): string {
  const rounded = Math.max(0, Math.round(mins));
  return `${Math.floor(rounded / 60)}:${pad2(rounded % 60)}`;
}

export function calcLateMins(
  actualIn: string | null | undefined,
  shiftStart: string | null | undefined,
  grace = 0,
  overnight = false
): number {
  const a = toMin(actualIn);
  const s = toMin(shiftStart);
  if (a === null || s === null) return 0;
  let diff = a - s;
  if (overnight && diff < -720) diff += 1440;
  if (diff < 0) diff = 0;
  return diff > grace ? diff : 0;
}

export function calcOtMins(
  actualOut: string | null | undefined,
  shiftEnd: string | null | undefined,
  otAfter = 0,
  overnight = false
): number {
  const a = toMin(actualOut);
  const e = toMin(shiftEnd);
  if (a === null || e === null) return 0;
  let diff = a - e;
  if (overnight && diff < -720) diff += 1440;
  if (diff < 0) return 0;
  return diff >= otAfter ? diff : 0;
}

export interface ShiftLike {
  id?: number;
  start_time?: string | null;
  end_time?: string | null;
  shift_type?: string | null;
  grace_mins?: number | null;
  ot_after_mins?: number | null;
  is_rotating?: number | boolean | null;
  rot_on?: number | null;
  rot_off?: number | null;
  rot_teams?: number | null;
  rot_anchor?: string | null;
  rot_absent_days?: number | null;
  rot_tol?: number | null;
  rot_cps?: string | string[] | null;
  apply_holidays?: number | null;
  punch_before?: number | null;
  miss_policy?: string | null;
}

export interface EmployeeShiftLike extends ShiftLike {
  id: number;
  enroll_id: string;
  full_name?: string;
  dept_id?: number | null;
  dept_name?: string | null;
  section_id?: number | null;
  section_name?: string | null;
  status_id?: number | null;
  status_name?: string | null;
  shift_id?: number | null;
  shift_name?: string | null;
  pay_type?: string | null;
  salary?: number | null;
  rot_team?: number | null;
}

export interface AttendanceLogLike {
  id?: number;
  emp_id: number;
  att_date: string;
  time_in?: string | null;
  time_out?: string | null;
  late_mins?: number | null;
  ot_mins?: number | null;
  excuse_code_id?: number | null;
  excuse_name?: string | null;
  is_paid?: number | null;
  clear_late?: number | null;
  clear_absent?: number | null;
  notes?: string | null;
}

export interface WorkingDayCache {
  hol: Record<string, string>;
  fix: Record<string, string>;
  pend: Record<string, string>;
  days: Record<string, number>;
  sh: Record<number, ShiftLike>;
}

export interface WorkingDayResult {
  working: boolean;
  reason: 'work' | 'holiday' | 'off';
  name?: string;
  pend?: string;
}

export function shiftSlots(sh: ShiftLike | null | undefined): string[] {
  if (!sh || !sh.rot_cps) return [];
  if (Array.isArray(sh.rot_cps)) return sh.rot_cps;
  try {
    const parsed = JSON.parse(String(sh.rot_cps).replace(/&quot;/g, '"'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function rotWorking(team: number | null | undefined, sh: ShiftLike, d: string): boolean {
  const on = Number(sh.rot_on) || 1;
  const off = Number(sh.rot_off) || 1;
  const cyc = on + off;
  if (!sh.rot_anchor) return true;
  const a = parseD(sh.rot_anchor);
  const x = parseD(d);
  const diff = Math.round(
    (Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) -
      Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) /
      86400000
  );
  const o = (Math.max(1, Number(team) || 1) - 1) % cyc;
  return ((((diff - o) % cyc) + cyc) % cyc) < on;
}

export function buildWorkingDayCache(
  holidays: Array<{ hol_date: string; is_fixed: number; name: string; approved: number }>,
  shiftDays: Array<{ shift_id: number; day_of_week: number; is_working: number }>,
  shifts: Array<ShiftLike & { id: number }>
): WorkingDayCache {
  const c: WorkingDayCache = { hol: {}, fix: {}, pend: {}, days: {}, sh: {} };
  for (const r of holidays) {
    if (r.approved === 0) c.pend[r.hol_date] = r.name;
    else {
      c.hol[r.hol_date] = r.name;
      if (r.is_fixed) c.fix[r.hol_date.slice(5)] = r.name;
    }
  }
  for (const d of shiftDays) {
    c.days[`${d.shift_id}_${d.day_of_week}`] = d.is_working;
  }
  for (const s of shifts) {
    c.sh[s.id] = s;
  }
  return c;
}

export function isWorkingDay(
  dateStr: string,
  shiftId: number | null | undefined,
  team: number | null | undefined,
  c: WorkingDayCache
): WorkingDayResult {
  const sh = shiftId ? c.sh[shiftId] : undefined;
  const hn = c.hol[dateStr] !== undefined ? c.hol[dateStr] : c.fix[dateStr.slice(5)];
  if (hn !== undefined && (!sh || sh.apply_holidays !== 0)) {
    return { working: false, reason: 'holiday', name: hn };
  }
  const pend = c.pend[dateStr];
  const work: WorkingDayResult =
    pend === undefined ? { working: true, reason: 'work' } : { working: true, reason: 'work', pend };
  if (!shiftId) return work;
  if (sh && sh.is_rotating) {
    return rotWorking(team, sh, dateStr) ? work : { working: false, reason: 'off' };
  }
  const v = c.days[`${shiftId}_${parseD(dateStr).getDay()}`];
  return v === undefined || v === 1 ? work : { working: false, reason: 'off' };
}

function hms(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export interface SlotEvalResult {
  slots: Array<{ t: string; hit: string | null; due: boolean }>;
  total: number;
  missed: number;
  hits: number;
  punches: Array<{ label: string; ok: boolean | null }>;
}

export function slotEval(
  emp: EmployeeShiftLike,
  D: string,
  punchMap: Record<string, string[]>,
  lg: AttendanceLogLike | undefined,
  todayStr: string,
  nowMs = Date.now()
): SlotEvalResult {
  const slots = shiftSlots(emp);
  const wrap = Boolean(emp.is_rotating || emp.shift_type === 'Overnight');
  const day0 = parseD(D).getTime();
  const pb = (emp.punch_before == null ? 30 : Number(emp.punch_before)) * 60000;
  const pa = (emp.rot_tol == null ? 30 : Number(emp.rot_tol)) * 60000;
  const sm = toMin(emp.start_time) ?? 0;

  let lo = day0;
  let hi = day0 + 86400000;
  if (emp.is_rotating) {
    lo = day0 + sm * 60000 - 7200000;
    hi = lo + 86400000 + 14400000;
  } else if (wrap) {
    lo = day0 + 43200000;
    hi = lo + 86400000;
  }

  const seen = new Set<number>();
  const P: number[] = [];
  const add = (ms: number) => {
    if (ms >= lo && ms < hi && !seen.has(ms)) {
      seen.add(ms);
      P.push(ms);
    }
  };

  const rawList = punchMap[emp.enroll_id] || [];
  for (const pStr of rawList) {
    const ms = new Date(pStr.replace(' ', 'T')).getTime();
    if (!Number.isNaN(ms)) add(ms);
  }

  if (lg && lg.time_in) {
    const tin = day0 + toSec(lg.time_in) * 1000;
    add(tin);
    if (lg.time_out) {
      const tInM = toMin(lg.time_in) ?? 0;
      const tOutM = toMin(lg.time_out) ?? 0;
      const nd = tOutM < tInM || (Boolean(emp.is_rotating) && tOutM <= sm + 180);
      add(day0 + toSec(lg.time_out) * 1000 + (nd ? 86400000 : 0));
    }
  }

  P.sort((a, b) => a - b);
  const used = new Set<number>();
  let prev = -1;

  const res = slots.map((t, i) => {
    const tMin = toMin(t) ?? 0;
    let at: number;
    if (wrap) {
      let o = (tMin - sm + 1440) % 1440;
      if (i > 0 && o <= prev) o += 1440;
      prev = o;
      at = day0 + (sm + o) * 60000;
    } else {
      at = day0 + tMin * 60000;
    }

    let best = -1;
    let bd = Infinity;
    P.forEach((p, k) => {
      if (!used.has(k) && p >= at - pb && p <= at + pa && Math.abs(p - at) < bd) {
        best = k;
        bd = Math.abs(p - at);
      }
    });
    if (best >= 0) used.add(best);
    return {
      t,
      hit: best >= 0 ? hms(P[best]) : null,
      due: D < todayStr || at + pa < nowMs,
    };
  });

  return {
    slots: res,
    total: slots.length,
    missed: res.filter((s) => !s.hit && s.due).length,
    hits: res.filter((s) => s.hit).length,
    punches: P.map((p, k) => ({
      label: hms(p) + (p >= day0 + 86400000 ? ' (+1)' : ''),
      ok: slots.length ? used.has(k) : null,
    })),
  };
}

export type AttendanceStatusKey =
  | 'present'
  | 'late'
  | 'absent'
  | 'excused'
  | 'off'
  | 'holiday'
  | 'upcoming';

export interface DayInfoResult {
  wd: WorkingDayResult;
  status: AttendanceStatusKey;
  late: number;
  ot: number;
  early: number;
  worked: number;
  ev: SlotEvalResult | null;
  incomplete: boolean;
}

export function notStartedYet(emp: EmployeeShiftLike, dateStr: string, todayStr: string): boolean {
  if (dateStr !== todayStr || !emp.start_time || emp.is_rotating) return false;
  const sm = toMin(emp.start_time);
  if (sm === null) return false;
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes() < sm + (Number(emp.grace_mins) || 0);
}

export function dayInfo(
  emp: EmployeeShiftLike,
  dateStr: string,
  log: AttendanceLogLike | undefined,
  punchMap: Record<string, string[]> | null,
  cache: WorkingDayCache,
  todayStr: string
): DayInfoResult {
  const wd = isWorkingDay(dateStr, emp.shift_id, emp.rot_team, cache);
  const exc = Boolean(log && log.excuse_code_id);
  const ev = punchMap ? slotEval(emp, dateStr, punchMap, log, todayStr) : null;

  let status: AttendanceStatusKey;
  let late = 0;
  let ot = 0;
  let early = 0;
  let worked = 0;

  if (exc && log?.clear_absent) {
    status = 'excused';
  } else if (log && log.time_in) {
    late = exc && log.clear_late ? 0 : log.late_mins || 0;
    ot = log.ot_mins || 0;
    status = late > 0 ? 'late' : 'present';
    if (log.time_out) {
      const a = toMin(log.time_in) ?? 0;
      const b = toMin(log.time_out) ?? 0;
      worked = b >= a ? b - a : b + 1440 - a;
      const endM = toMin(emp.end_time);
      if (endM !== null && emp.shift_type !== 'Overnight') {
        early = Math.max(endM - b, 0);
      }
    }
  } else if (exc) {
    status = 'excused';
  } else if (!wd.working) {
    status = wd.reason === 'holiday' ? 'holiday' : 'off';
  } else {
    status = notStartedYet(emp, dateStr, todayStr) ? 'upcoming' : 'absent';
  }

  if (ev && ev.total > 0 && wd.working && !exc && ev.missed > 0 && emp.miss_policy === 'absent') {
    status = 'absent';
    late = 0;
    ot = 0;
  }

  let incomplete = false;
  if (!exc && wd.working && dateStr <= todayStr) {
    if (ev && ev.total > 0) incomplete = ev.missed > 0;
    else if (log) {
      incomplete = Boolean((log.time_in && !log.time_out && dateStr < todayStr) || (!log.time_in && log.time_out));
    }
  }

  return { wd, status, late, ot, early, worked, ev, incomplete };
}

export function rotBounds(sh: ShiftLike, D: string): { st: Date; en: Date } {
  const [h, m] = (sh.start_time || '08:00').split(':').map(Number);
  const st = parseD(D);
  st.setHours(h || 0, m || 0, 0, 0);
  return { st, en: new Date(st.getTime() + 86400000) };
}
