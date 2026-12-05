import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Clock,
  Fingerprint,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { DAY_NAMES_AR, ymd } from '../shared/attendanceMath';
import type { ModuleKey, UserProfile } from '../types';
import { AttendanceStatusTag, TableSkeleton } from './UiPrimitives';

interface DashboardData {
  day: string;
  from: string;
  to: string;
  kpis: {
    totalEmployees: number;
    totalDepts: number;
    approvedHolidays: number;
    pendingHolidays: number;
    pendingLeaves: number;
    presentTotal: number;
    onTimeCount: number;
    lateCount: number;
    absentCount: number;
    otCount: number;
    excusedCount: number;
    offCount: number;
    upcomingCount: number;
    incompleteCount: number;
    attendanceRate: number;
    rateDelta: number;
  };
  deptRates: Array<{ name: string; rate: number; present: number; total: number }>;
  trend14d: Array<{ date: string; rate: number; present: number; late: number; absent: number }>;
  periodSeries: Array<{ date: string; present: number; late: number; absent: number; excused: number }>;
  upcomingHolidays: Array<{ id: number; name: string; hol_date: string }>;
  pendingLeaves: Array<{ id: number; full_name: string; date_from: string; date_to: string; reason: string; excuse_name: string }>;
  recentLogs: Array<{ id: number; full_name: string; enroll_id: string; att_date: string; time_in: string | null; time_out: string | null; late_mins: number; excuse_name: string | null }>;
  anomalies: Array<{
    empId: number;
    enrollId: string;
    fullName: string;
    deptName: string;
    lateDays: number;
    absentDays: number;
    incompleteDays: number;
    totalLateMins: number;
  }>;
}

export function DashboardView({
  user,
  refreshKey,
  onNavigate,
  onOpenTimesheetStatus,
  onOpenManualPunch,
  onOpenIndividualReport,
  onToast,
}: {
  user: UserProfile;
  refreshKey: number;
  onNavigate: (tab: ModuleKey) => void;
  onOpenTimesheetStatus: (status: string, date: string) => void;
  onOpenManualPunch: () => void;
  onOpenIndividualReport: (empId: number) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}) {
  const today = ymd(new Date());
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return ymd(d);
  });
  const [to, setTo] = useState(today);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ day, from, to });
      const res = await apiFetch<DashboardData>(`/api/dashboard?${q}`);
      setData(res);
    } catch (err: any) {
      onToast(err?.message || 'تعذر تحميل لوحة التحكم', 'error');
    } finally {
      setLoading(false);
    }
  }, [day, from, to, onToast]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const handleMonthChange = (val: string) => {
    setMonth(val);
    if (!val) return;
    const [y, m] = val.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    setFrom(`${val}-01`);
    setTo(`${val}-${String(lastDay).padStart(2, '0')}`);
  };

  const handleDayChange = (val: string) => {
    setDay(val);
    if (val) {
      setFrom(val);
      setTo(val);
    }
  };

  const k = data?.kpis;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'صباح الخير' : 'مساء الخير';
  const dayName = DAY_NAMES_AR[new Date(`${day}T12:00:00`).getDay()] || '';

  // Donut segments calculation
  const totalDist = k
    ? Math.max(k.onTimeCount + k.lateCount + k.absentCount + k.excusedCount + k.offCount + k.upcomingCount, 1)
    : 1;
  const distSegments = k
    ? [
        { label: 'حاضر بالوقت', value: k.onTimeCount, color: '#16A34A' },
        { label: 'متأخر', value: k.lateCount, color: '#D97706' },
        { label: 'غائب', value: k.absentCount, color: '#DC2626' },
        { label: 'عذر / إجازة', value: k.excusedCount, color: '#7C3AED' },
        { label: 'راحة / عطلة', value: k.offCount, color: '#94A3B8' },
        { label: 'لم يبدأ دوامه', value: k.upcomingCount, color: '#0EA5E9' },
      ]
    : [];

  let cumulativeOffset = 25;
  const sparkPoints = (() => {
    if (!data?.trend14d?.length) return '';
    const vals = data.trend14d.map((d) => d.rate);
    const w = 140;
    const h = 36;
    const max = Math.max(...vals, 100);
    const min = Math.min(...vals, 0);
    return vals
      .map(
        (v, idx) =>
          `${((idx / Math.max(vals.length - 1, 1)) * w).toFixed(1)},${(
            h -
            4 -
            ((v - min) / Math.max(max - min, 1)) * (h - 8)
          ).toFixed(1)}`
      )
      .join(' ');
  })();

  return (
    <div className="space-y-5">
      {/* Greeting & Quick Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
            {greeting}، {user.full_name}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-2">
            <span>{dayName}</span>
            <span className="font-mono">{day}</span>
            {user.dept_name && (
              <>
                <span>·</span>
                <span>قسم {user.dept_name}</span>
              </>
            )}
            <span>·</span>
            <span className="font-mono">{k?.totalEmployees ?? 0} موظف</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenManualPunch}
            className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Fingerprint className="w-4 h-4" />
            <span>بصمة يدوية</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTimesheetStatus('all', day)}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Clock className="w-4 h-4" />
            <span>ورقة حضور اليوم</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ArrowUpRight className="w-4 h-4" />
            <span>التقارير والرواتب</span>
          </button>
        </div>
      </div>

      {/* Period Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">الشهر</label>
          <input
            type="month"
            value={month}
            onChange={(e) => handleMonthChange(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">يوم الرصد</label>
          <input
            type="date"
            value={day}
            onChange={(e) => handleDayChange(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">الفترة من</label>
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">إلى</label>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث الإحصائيات</span>
        </button>
      </div>

      {/* Primary KPI Grid (Single-Elevation, Zero Thick Left Border) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <button
          type="button"
          onClick={() => onOpenTimesheetStatus('present', day)}
          className="text-right bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>نسبة الحضور</span>
            {k && k.rateDelta >= 0 ? (
              <TrendingUp className="w-4 h-4 text-emerald-600" />
            ) : (
              <TrendingDown className="w-4 h-4 text-rose-600" />
            )}
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-extrabold font-mono text-slate-900 dark:text-white">
              {k ? `${k.attendanceRate}%` : '—'}
            </span>
            {sparkPoints && (
              <svg viewBox="0 0 140 36" className="w-20 h-7 overflow-visible" aria-hidden="true">
                <polyline
                  fill="none"
                  stroke={k && k.rateDelta >= 0 ? '#16A34A' : '#DC2626'}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={sparkPoints}
                />
              </svg>
            )}
          </div>
          <div className="mt-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 font-mono">
            {k ? `${k.rateDelta >= 0 ? '+' : ''}${k.rateDelta}% عن الأمس` : ''}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenTimesheetStatus('present', day)}
          className="text-right bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-400 rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>الحاضرون اليوم</span>
            <UserCheck className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-extrabold font-mono text-emerald-600 dark:text-emerald-400">
            {k?.presentTotal ?? 0}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            من إجمالي <span className="font-mono font-bold">{k?.totalEmployees ?? 0}</span> موظف
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenTimesheetStatus('late', day)}
          className="text-right bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-400 rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>حالات التأخير</span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-extrabold font-mono text-amber-600 dark:text-amber-400">
            {k?.lateCount ?? 0}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            اضغط لعرض المتأخرين
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenTimesheetStatus('absent', day)}
          className="text-right bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-rose-400 rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>الغائبون</span>
            <UserMinus className="w-4 h-4 text-rose-600" />
          </div>
          <div className="mt-2 text-2xl font-extrabold font-mono text-rose-600 dark:text-rose-400">
            {k?.absentCount ?? 0}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            بصمات ناقصة: <span className="font-mono font-bold">{k?.incompleteCount ?? 0}</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('leaves')}
          className="text-right bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-400 rounded-xl p-4 transition-colors col-span-2 sm:col-span-1"
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>طلبات بالانتظار</span>
            <Calendar className="w-4 h-4 text-violet-600" />
          </div>
          <div className="mt-2 text-2xl font-extrabold font-mono text-violet-600 dark:text-violet-400">
            {k?.pendingLeaves ?? 0}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            أوفر تايم اليوم: <span className="font-mono font-bold">{k?.otCount ?? 0}</span>
          </div>
        </button>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Donut Breakdown */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">توزيع الحضور ليوم {day}</h3>
            <span className="text-xs text-slate-500 font-mono">{k?.totalEmployees ?? 0} موظف</span>
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-6">
            <svg width="148" height="148" viewBox="0 0 36 36" className="shrink-0">
              <circle cx="18" cy="18" r="15.9155" fill="transparent" stroke="currentColor" strokeWidth="3.5" className="text-slate-100 dark:text-slate-800" />
              {distSegments.map((seg) => {
                const pct = (seg.value / totalDist) * 100;
                const offset = cumulativeOffset;
                cumulativeOffset -= pct;
                if (pct <= 0) return null;
                return (
                  <circle
                    key={seg.label}
                    cx="18"
                    cy="18"
                    r="15.9155"
                    fill="transparent"
                    stroke={seg.color}
                    strokeWidth="3.8"
                    strokeDasharray={`${pct} ${100 - pct}`}
                    strokeDashoffset={offset}
                  />
                );
              })}
              <text
                x="18"
                y="19.5"
                textAnchor="middle"
                fontSize="6.5"
                fontWeight="800"
                className="fill-slate-900 dark:fill-white font-mono"
              >
                {k ? `${k.attendanceRate}%` : '0%'}
              </text>
            </svg>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 flex-1 w-full">
              {distSegments.map((seg) => (
                <div key={seg.label} className="flex items-center justify-between text-xs border-b border-slate-100 dark:border-slate-800 pb-1.5">
                  <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300 font-semibold">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: seg.color }} />
                    {seg.label}
                  </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">{seg.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Period Stacked Bar Chart */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">ملخص الفترة ({from} ← {to})</h3>
            <div className="flex items-center gap-3 text-[11px] font-semibold">
              <span className="flex items-center gap-1 text-emerald-600"><i className="w-2 h-2 rounded-full bg-emerald-600 inline-block" /> حاضر</span>
              <span className="flex items-center gap-1 text-amber-600"><i className="w-2 h-2 rounded-full bg-amber-500 inline-block" /> متأخر</span>
              <span className="flex items-center gap-1 text-rose-600"><i className="w-2 h-2 rounded-full bg-rose-600 inline-block" /> غائب</span>
            </div>
          </div>
          {!data?.periodSeries?.length ? (
            <div className="h-36 flex items-center justify-center text-xs text-slate-400">لا توجد بيانات للفترة</div>
          ) : (
            <div className="h-40 flex items-end gap-1.5 pt-4 overflow-x-auto">
              {data.periodSeries.map((pt) => {
                const maxDay = Math.max(
                  ...data.periodSeries.map((x) => x.present + x.late + x.absent + x.excused),
                  1
                );
                const hPres = (pt.present / maxDay) * 110;
                const hLate = (pt.late / maxDay) * 110;
                const hAbs = (pt.absent / maxDay) * 110;
                return (
                  <div key={pt.date} className="flex-1 min-w-[20px] flex flex-col items-center group" title={`${pt.date}: حاضر ${pt.present} | متأخر ${pt.late} | غائب ${pt.absent}`}>
                    <div className="w-full max-w-[22px] flex flex-col-reverse rounded-t overflow-hidden bg-slate-100 dark:bg-slate-800">
                      <div style={{ height: `${hPres}px` }} className="bg-emerald-500" />
                      <div style={{ height: `${hLate}px` }} className="bg-amber-500" />
                      <div style={{ height: `${hAbs}px` }} className="bg-rose-500" />
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 mt-1.5">{pt.date.slice(5)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Department Comparison */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">التزام الحضور حسب القسم</h3>
            <span className="text-xs text-slate-500">{data?.deptRates?.length ?? 0} أقسام</span>
          </div>
          <div className="space-y-3">
            {data?.deptRates?.length ? (
              data.deptRates.map((d) => (
                <div key={d.name}>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-bold text-slate-700 dark:text-slate-200">{d.name}</span>
                    <span className="font-mono text-slate-600 dark:text-slate-300">
                      {d.present}/{d.total} ({d.rate}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        d.rate >= 85 ? 'bg-emerald-500' : d.rate >= 65 ? 'bg-amber-500' : 'bg-rose-500'
                      }`}
                      style={{ width: `${d.rate}%` }}
                    />
                  </div>
                </div>
              ))
            ) : (
              <div className="py-8 text-center text-xs text-slate-400">لا توجد بيانات أقسام لهذا اليوم</div>
            )}
          </div>
        </div>

        {/* Smart Anomalies / Supervisor Attention */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              <span>تنبيهات الانضباط الذكية (آخر 7 أيام)</span>
            </h3>
            <span className="text-xs text-slate-500">اضغط لعرض سجل الموظف</span>
          </div>
          {loading && !data ? (
            <TableSkeleton rows={4} cols={4} />
          ) : data?.anomalies?.length ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
              {data.anomalies.map((a) => (
                <button
                  key={a.empId}
                  type="button"
                  onClick={() => onOpenIndividualReport(a.empId)}
                  className="w-full py-2.5 px-2 flex items-center justify-between text-right hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-lg transition-colors"
                >
                  <div>
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      <span className="font-mono text-blue-600 dark:text-blue-400 ml-1.5">#{a.enrollId}</span>
                      {a.fullName}
                    </div>
                    <div className="text-[11px] text-slate-500">{a.deptName}</div>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-mono">
                    {a.absentDays > 0 && <span className="text-rose-600 font-bold">غياب {a.absentDays}</span>}
                    {a.lateDays > 0 && (
                      <span className="text-amber-600 font-bold">تأخير {a.lateDays} ({a.totalLateMins}د)</span>
                    )}
                    {a.incompleteDays > 0 && <span className="text-sky-600 font-bold">ناقص {a.incompleteDays}</span>}
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex flex-col items-center gap-2">
              <CheckCircle2 className="w-6 h-6" />
              <span>لا توجد مخالفات دوام أو بصمات ناقصة متكررة خلال آخر 7 أيام</span>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Operational Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Pending Leaves */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-slate-800 dark:text-slate-100">طلبات الإجازة بالانتظار</h3>
            <button
              type="button"
              onClick={() => onNavigate('leaves')}
              className="text-xs font-bold text-blue-600 hover:underline"
            >
              إدارة الكل
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3 text-right">الموظف</th>
                  <th className="py-2.5 px-3 text-right">النوع</th>
                  <th className="py-2.5 px-3 text-right">الفترة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data?.pendingLeaves?.length ? (
                  data.pendingLeaves.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3 font-semibold">{l.full_name}</td>
                      <td className="py-2.5 px-3 text-slate-500">{l.excuse_name}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">{l.date_from} → {l.date_to}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-400">لا توجد طلبات معلقة</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Upcoming Holidays */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-slate-800 dark:text-slate-100">العطل الرسمية القادمة</h3>
            <button
              type="button"
              onClick={() => onNavigate('leaves')}
              className="text-xs font-bold text-blue-600 hover:underline"
            >
              عرض الجدول
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3 text-right">المناسبة</th>
                  <th className="py-2.5 px-3 text-right">التاريخ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data?.upcomingHolidays?.length ? (
                  data.upcomingHolidays.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3 font-semibold">{h.name}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-500">{h.hol_date}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={2} className="py-6 text-center text-slate-400">لا توجد عطل قادمة مسجلة</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Recent Attendance Logs */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-slate-800 dark:text-slate-100">أحدث حركات الحضور</h3>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3 text-right">الموظف</th>
                  <th className="py-2.5 px-3 text-right">التاريخ والدخول</th>
                  <th className="py-2.5 px-3 text-right">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data?.recentLogs?.length ? (
                  data.recentLogs.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3 font-semibold">{r.full_name}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                        {r.att_date} {r.time_in || ''}
                      </td>
                      <td className="py-2.5 px-3">
                        <AttendanceStatusTag
                          status={r.excuse_name ? 'excused' : r.late_mins > 0 ? 'late' : 'present'}
                        />
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-400">لا توجد حركات مسجلة بعد</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
