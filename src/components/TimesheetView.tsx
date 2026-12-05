import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Edit3, Fingerprint, Plus, Printer, Search } from 'lucide-react';
import { apiFetch } from '../api/client';
import { addDaysStr, ymd } from '../shared/attendanceMath';
import type { UserProfile } from '../types';
import { AttendanceStatusTag, EmptyState, Modal, SearchableSelect, TableSkeleton } from './UiPrimitives';

interface TimesheetRow {
  emp: {
    id: number;
    enroll_id: string;
    full_name: string;
    dept_id: number | null;
    dept_name: string;
    section_name: string;
    status_name: string;
    shift_name: string;
    is_rotating: boolean;
    rot_team: number;
  };
  log: {
    time_in?: string | null;
    time_out?: string | null;
    excuse_code_id?: number | null;
    excuse_name?: string | null;
    notes?: string | null;
  } | null;
  info: {
    wd: { working: boolean; reason: 'work' | 'holiday' | 'off'; name?: string; pend?: string };
    status: string;
    late: number;
    ot: number;
    early: number;
    worked: number;
    incomplete: boolean;
    ev: {
      slots: Array<{ t: string; hit: string | null; due: boolean }>;
      total: number;
      missed: number;
      hits: number;
      punches: Array<{ label: string; ok: boolean | null }>;
    } | null;
  };
  dayName: string;
  workedText: string;
}

export function TimesheetView({
  user,
  initialDate,
  initialStatus,
  refreshKey,
  onToast,
}: {
  user: UserProfile;
  initialDate?: string;
  initialStatus?: string;
  refreshKey: number;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}) {
  const today = ymd(new Date());
  const [date, setDate] = useState(initialDate || today);
  const [statusFilter, setStatusFilter] = useState(initialStatus || 'all');
  const [search, setSearch] = useState('');
  const [deptId, setDeptId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<{
    date: string;
    dayName: string;
    counts: Record<string, number>;
    rate: number;
    lateSum: number;
    otSum: number;
    rows: TimesheetRow[];
  } | null>(null);

  const [depts, setDepts] = useState<Array<{ id: number; name: string }>>([]);
  const [sections, setSections] = useState<Array<{ id: number; dept_id: number; name: string }>>([]);
  const [shifts, setShifts] = useState<Array<{ id: number; name: string }>>([]);
  const [excuseCodes, setExcuseCodes] = useState<Array<{ id: number; code?: string; name: string }>>([]);
  const [employees, setEmployees] = useState<Array<{ id: number; enroll_id: string; full_name: string }>>([]);
  const [branding, setBranding] = useState<Record<string, string>>({});

  // Excuse / Edit Log Modal
  const [excuseOpen, setExcuseOpen] = useState(false);
  const [exEmpId, setExEmpId] = useState('');
  const [exRangeType, setExRangeType] = useState<'single' | 'range'>('single');
  const [exFrom, setExFrom] = useState(date);
  const [exTo, setExTo] = useState(date);
  const [exTimeIn, setExTimeIn] = useState('');
  const [exTimeOut, setExTimeOut] = useState('');
  const [exCodeId, setExCodeId] = useState('');
  const [exNotes, setExNotes] = useState('');
  const [savingExcuse, setSavingExcuse] = useState(false);

  useEffect(() => {
    if (initialDate) setDate(initialDate);
  }, [initialDate]);
  useEffect(() => {
    if (initialStatus) setStatusFilter(initialStatus);
  }, [initialStatus]);

  const canEdit = user.is_admin || Boolean(user.perms?.timesheet?.edit);

  const loadMeta = useCallback(async () => {
    try {
      const [dRes, shRes, ecRes, empRes, stRes] = await Promise.all([
        apiFetch('/api/departments'),
        apiFetch('/api/shifts'),
        apiFetch('/api/excuse-codes'),
        apiFetch('/api/employees'),
        apiFetch('/api/settings').catch(() => ({})),
      ]);
      setDepts(dRes.departments || []);
      setSections(dRes.sections || []);
      setShifts(shRes || []);
      setExcuseCodes(ecRes || []);
      setEmployees(empRes || []);
      setBranding(stRes || {});
    } catch {
      // non-fatal
    }
  }, []);

  const loadSheet = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ date });
      if (deptId) q.set('deptId', deptId);
      if (sectionId) q.set('sectionId', sectionId);
      if (shiftId) q.set('shiftId', shiftId);
      if (search.trim()) q.set('search', search.trim());
      const res = await apiFetch(`/api/timesheet?${q}`);
      setData(res);
    } catch (err: any) {
      onToast(err?.message || 'تعذر تحميل ورقة الحضور', 'error');
    } finally {
      setLoading(false);
    }
  }, [date, deptId, sectionId, shiftId, search, onToast]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta, refreshKey]);

  useEffect(() => {
    void loadSheet();
  }, [loadSheet, refreshKey]);

  const filteredRows = useMemo(() => {
    if (!data?.rows) return [];
    return data.rows.filter((r) => {
      if (statusFilter === 'all') return true;
      if (statusFilter === 'present') return r.info.status === 'present' || r.info.status === 'late';
      if (statusFilter === 'off') return r.info.status === 'off' || r.info.status === 'holiday';
      if (statusFilter === 'missing') return r.info.incomplete;
      return r.info.status === statusFilter;
    });
  }, [data, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / perPage));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filteredRows.slice((currentPage - 1) * perPage, currentPage * perPage);

  const openExcuseModal = (row?: TimesheetRow) => {
    if (!canEdit) {
      onToast('ليس لديك صلاحية التعديل في ورقة الحضور', 'warning');
      return;
    }
    setExEmpId(row ? String(row.emp.id) : '');
    setExRangeType('single');
    setExFrom(date);
    setExTo(date);
    setExTimeIn(row?.log?.time_in || '');
    setExTimeOut(row?.log?.time_out || '');
    setExCodeId(row?.log?.excuse_code_id ? String(row.log.excuse_code_id) : '');
    setExNotes(row?.log?.notes || '');
    setExcuseOpen(true);
  };

  async function saveExcuse(e: React.FormEvent) {
    e.preventDefault();
    if (!exEmpId) {
      onToast('اختر الموظف أولاً', 'warning');
      return;
    }
    setSavingExcuse(true);
    try {
      await apiFetch('/api/timesheet/excuse', {
        method: 'POST',
        body: JSON.stringify({
          empId: Number(exEmpId),
          dateFrom: exFrom,
          dateTo: exRangeType === 'range' ? exTo : exFrom,
          timeIn: exTimeIn || null,
          timeOut: exTimeOut || null,
          excuseCodeId: exCodeId ? Number(exCodeId) : null,
          notes: exNotes,
        }),
      });
      onToast('تم حفظ تعديل الحضور / العذر بنجاح', 'success');
      setExcuseOpen(false);
      await loadSheet();
    } catch (err: any) {
      onToast(err?.message || 'فشل الحفظ', 'error');
    } finally {
      setSavingExcuse(false);
    }
  }

  const chips = [
    { key: 'all', label: 'الكل', count: data?.counts?.all ?? 0 },
    { key: 'present', label: 'حاضر', count: data?.counts?.present ?? 0 },
    { key: 'late', label: 'متأخر', count: data?.counts?.late ?? 0 },
    { key: 'absent', label: 'غائب', count: data?.counts?.absent ?? 0 },
    { key: 'excused', label: 'عذر', count: data?.counts?.excused ?? 0 },
    { key: 'off', label: 'راحة / عطلة', count: data?.counts?.off ?? 0 },
    { key: 'missing', label: 'بصمات ناقصة', count: data?.counts?.missing ?? 0 },
  ];

  const visibleSections = deptId ? sections.filter((s) => String(s.dept_id) === deptId) : sections;

  return (
    <div className="space-y-4">
      {/* Formal Print-Only A4 Daily Header */}
      <div className="print-only space-y-3 mb-4 text-slate-900">
        <div className="flex items-center justify-between border-b-2 border-slate-800 pb-3">
          <div>
            <div className="text-base font-extrabold">{branding.org_name || branding.app_name || 'إدارة البصمة والحضور'}</div>
            {branding.org_loc && <div className="text-xs text-slate-600">{branding.org_loc}</div>}
          </div>
          {branding.app_logo && (
            <img src={branding.app_logo} alt="شعار المؤسسة" className="h-12 object-contain" />
          )}
          <div className="text-left text-xs font-mono space-y-0.5">
            <div className="font-bold">ورقة الحضور اليومية</div>
            <div>{data?.dayName || ''} — {date}</div>
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2 text-xs border border-slate-300 rounded-lg p-2 bg-slate-50">
          <div>الإجمالي: <b className="font-mono">{data?.counts?.all ?? 0}</b></div>
          <div>حاضر: <b className="font-mono">{data?.counts?.present ?? 0}</b> · متأخر: <b className="font-mono">{data?.counts?.late ?? 0}</b></div>
          <div>غائب: <b className="font-mono">{data?.counts?.absent ?? 0}</b> · عذر: <b className="font-mono">{data?.counts?.excused ?? 0}</b></div>
          <div>نسبة الحضور: <b className="font-mono">{data?.rate ?? 0}%</b></div>
        </div>
      </div>

      {/* Header & Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
            <span>ورقة الحضور والأعذار اليومية</span>
            <span className="text-xs font-semibold text-slate-500 font-mono">
              {data?.dayName || ''} · {date}
            </span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            نسبة الحضور: <b className="font-mono text-slate-800 dark:text-slate-200">{data?.rate ?? 0}%</b> · إجمالي التأخير:{' '}
            <b className="font-mono text-amber-600">{data?.lateSum ?? 0} د</b> · إجمالي الأوفر تايم:{' '}
            <b className="font-mono text-emerald-600">{data?.otSum ?? 0} د</b>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center border border-slate-300 dark:border-slate-700 rounded-lg overflow-hidden bg-white dark:bg-slate-950">
            <button
              type="button"
              onClick={() => {
                setDate(addDaysStr(date, -1));
                setPage(1);
              }}
              className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="اليوم السابق"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setPage(1);
              }}
              className="px-2 py-1.5 text-xs font-mono bg-transparent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                setDate(addDaysStr(date, 1));
                setPage(1);
              }}
              className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="اليوم التالي"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setDate(today);
              setPage(1);
            }}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            اليوم
          </button>
          {filteredRows.length > 0 && (
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              title="طباعة ورقة الحضور"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة A4</span>
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => openExcuseModal()}
              className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>إدخال عذر / تعديل بصمة</span>
            </button>
          )}
        </div>
      </div>

      {/* Status Segmented Tabs & Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 no-print">
        <div className="flex flex-wrap gap-2">
          {chips.map((c) => {
            const active = statusFilter === c.key;
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => {
                  setStatusFilter(c.key);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors flex items-center gap-2 whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span>{c.label}</span>
                <span className="font-mono text-[11px] opacity-80">{c.count}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="ابحث بالاسم أو رقم البصمة..."
              className="w-full pr-9 pl-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <select
            value={deptId}
            onChange={(e) => {
              setDeptId(e.target.value);
              setSectionId('');
              setPage(1);
            }}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">كل الأقسام</option>
            {depts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            value={sectionId}
            onChange={(e) => {
              setSectionId(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">كل الشعب</option>
            {visibleSections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={shiftId}
            onChange={(e) => {
              setShiftId(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">كل الورديات</option>
            {shifts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Screen Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden no-print">
        {loading ? (
          <TableSkeleton rows={8} cols={9} />
        ) : pageRows.length === 0 ? (
          <EmptyState
            icon={Calendar}
            title="لا توجد سجلات مطابقة"
            description="جرّب تغيير التاريخ أو توسيع فلاتر القسم والوردية والحالة."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-3 text-right">رقم البصمة</th>
                  <th className="py-3 px-3 text-right">الموظف</th>
                  <th className="py-3 px-3 text-right">القسم والشعبة</th>
                  <th className="py-3 px-3 text-right">الوردية</th>
                  <th className="py-3 px-3 text-right">نوع اليوم</th>
                  <th className="py-3 px-3 text-right">دخول</th>
                  <th className="py-3 px-3 text-right">خروج</th>
                  <th className="py-3 px-3 text-right">البصمات المطلوبة</th>
                  <th className="py-3 px-3 text-right">ساعات العمل</th>
                  <th className="py-3 px-3 text-right">تأخير / OT</th>
                  <th className="py-3 px-3 text-right">الحالة</th>
                  <th className="py-3 px-3 text-right">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pageRows.map((row) => {
                  const { emp, log, info } = row;
                  const ev = info.ev;
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-white">{emp.enroll_id}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900 dark:text-slate-100">{emp.full_name}</div>
                        <div className="text-[11px] text-slate-500">{emp.status_name}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div>{emp.dept_name}</div>
                        {emp.section_name !== '-' && (
                          <div className="text-[11px] text-slate-500">{emp.section_name}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {emp.shift_name}
                        {emp.is_rotating && <span className="text-slate-500"> · نوبة {emp.rot_team}</span>}
                      </td>
                      <td className="py-2.5 px-3">
                        {info.wd.working ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            دوام{info.wd.pend ? ` (عطلة مقترحة: ${info.wd.pend})` : ''}
                          </span>
                        ) : info.wd.reason === 'holiday' ? (
                          <span className="text-sky-700 dark:text-sky-400 font-semibold">
                            عطلة: {info.wd.name}
                          </span>
                        ) : (
                          <span className="text-slate-500">راحة</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono">{log?.time_in || '--:--:--'}</td>
                      <td className="py-2.5 px-3 font-mono">{log?.time_out || '--:--:--'}</td>
                      <td className="py-2.5 px-3">
                        {ev && ev.total > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            <span className={`font-mono font-bold ${ev.missed ? 'text-rose-600' : 'text-emerald-600'}`}>
                              {ev.hits}/{ev.total}
                            </span>
                            {ev.slots.map((s) => (
                              <span
                                key={s.t}
                                className={`font-mono text-[10.5px] px-1.5 py-0.5 rounded border ${
                                  s.hit
                                    ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
                                    : s.due
                                    ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300'
                                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                                }`}
                              >
                                {s.t} {s.hit ? `✔ ${s.hit}` : s.due ? '✘' : '⏳'}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono">{row.workedText}</td>
                      <td className="py-2.5 px-3 font-mono">
                        <span className={info.late > 0 ? 'text-amber-600 font-bold' : 'text-slate-400'}>
                          {info.late}د
                        </span>
                        {' / '}
                        <span className={info.ot > 0 ? 'text-emerald-600 font-bold' : 'text-slate-400'}>
                          {info.ot}د
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1">
                          <AttendanceStatusTag
                            status={info.status}
                            extra={info.status === 'late' ? `${info.late}د` : undefined}
                          />
                          {info.incomplete && (
                            <span className="text-[10.5px] font-bold text-amber-600">· ناقصة</span>
                          )}
                          {log?.excuse_name && (
                            <span className="text-[11px] text-slate-600 dark:text-slate-400">{log.excuse_name}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() => openExcuseModal(row)}
                            className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>تعديل</span>
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 no-print">
          <div className="flex items-center gap-2">
            <span>
              عرض{' '}
              <b className="font-mono text-slate-800 dark:text-slate-200">
                {filteredRows.length ? (currentPage - 1) * perPage + 1 : 0}–
                {Math.min(currentPage * perPage, filteredRows.length)}
              </b>{' '}
              من <b className="font-mono text-slate-800 dark:text-slate-200">{filteredRows.length}</b>
            </span>
            <select
              value={perPage}
              onChange={(e) => {
                setPerPage(Number(e.target.value));
                setPage(1);
              }}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              السابق
            </button>
            <span className="font-mono font-bold">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              التالي
            </button>
          </div>
        </div>
      </div>

      {/* Print-Only Full A4 Table (renders all filtered rows with clean white A4 formatting) */}
      {filteredRows.length > 0 && (
        <div className="print-only text-slate-900">
          <table className="w-full text-[11px] border-collapse border border-slate-400">
            <thead className="bg-slate-100 text-slate-900">
              <tr>
                <th className="border border-slate-400 py-1.5 px-2 text-right">#</th>
                <th className="border border-slate-400 py-1.5 px-2 text-right">الموظف</th>
                <th className="border border-slate-400 py-1.5 px-2 text-right">القسم / الشعبة</th>
                <th className="border border-slate-400 py-1.5 px-2 text-right">الوردية</th>
                <th className="border border-slate-400 py-1.5 px-2 text-right">دخول</th>
                <th className="border border-slate-400 py-1.5 px-2 text-right">خروج</th>
                <th className="border border-slate-400 py-1.5 px-2 text-right">العمل</th>
                <th className="border border-slate-400 py-1.5 px-2 text-right">تأخير / OT</th>
                <th className="border border-slate-400 py-1.5 px-2 text-right">الحالة والملاحظات</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => {
                const { emp, log, info } = row;
                const statusLabel =
                  info.status === 'present'
                    ? 'حاضر'
                    : info.status === 'late'
                    ? `متأخر (${info.late}د)`
                    : info.status === 'absent'
                    ? 'غائب'
                    : info.status === 'excused'
                    ? log?.excuse_name || 'عذر / إجازة'
                    : info.status === 'holiday'
                    ? `عطلة: ${info.wd.name || ''}`
                    : info.status === 'off'
                    ? 'راحة'
                    : info.status;
                return (
                  <tr key={emp.id}>
                    <td className="border border-slate-300 py-1 px-2 font-mono">{emp.enroll_id}</td>
                    <td className="border border-slate-300 py-1 px-2 font-bold">{emp.full_name}</td>
                    <td className="border border-slate-300 py-1 px-2">
                      {emp.dept_name}
                      {emp.section_name && emp.section_name !== '-' ? ` / ${emp.section_name}` : ''}
                    </td>
                    <td className="border border-slate-300 py-1 px-2">{emp.shift_name}</td>
                    <td className="border border-slate-300 py-1 px-2 font-mono">{log?.time_in || '--:--'}</td>
                    <td className="border border-slate-300 py-1 px-2 font-mono">{log?.time_out || '--:--'}</td>
                    <td className="border border-slate-300 py-1 px-2 font-mono">{row.workedText}</td>
                    <td className="border border-slate-300 py-1 px-2 font-mono">
                      {info.late}د / {info.ot}د
                    </td>
                    <td className="border border-slate-300 py-1 px-2">
                      <span className="font-semibold">{statusLabel}</span>
                      {info.incomplete ? ' · بصمة ناقصة' : ''}
                      {log?.notes ? ` (${log.notes})` : ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-6 pt-3 flex justify-between text-xs text-slate-700">
            <div>تاريخ الطباعة: <span className="font-mono">{ymd(new Date())}</span></div>
            <div className="font-bold">توقيع المشرف المسؤول: ______________________</div>
          </div>
        </div>
      )}

      {/* Excuse / Edit Record Modal */}
      <Modal open={excuseOpen} title="تعديل البصمة أو تسجيل عذر" onClose={() => setExcuseOpen(false)}>
        <form onSubmit={saveExcuse} className="space-y-3.5">
          <div>
            <label className="block text-xs font-bold mb-1">الموظف</label>
            <SearchableSelect
              options={employees.map((e) => ({
                value: String(e.id),
                label: `${e.enroll_id} — ${e.full_name}`,
              }))}
              value={exEmpId}
              onChange={setExEmpId}
              placeholder="ابحث بالاسم أو رقم البصمة..."
              emptyLabel="— اختر موظفاً —"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">النطاق</label>
              <select
                value={exRangeType}
                onChange={(e) => setExRangeType(e.target.value as 'single' | 'range')}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="single">يوم واحد</option>
                <option value="range">نطاق عدة أيام</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">
                {exRangeType === 'range' ? 'من تاريخ' : 'التاريخ'}
              </label>
              <input
                type="date"
                required
                value={exFrom}
                onChange={(e) => setExFrom(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            {exRangeType === 'range' && (
              <div>
                <label className="block text-xs font-bold mb-1">إلى تاريخ</label>
                <input
                  type="date"
                  required
                  value={exTo}
                  onChange={(e) => setExTo(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">وقت الدخول (اختياري)</label>
              <input
                type="time"
                step="1"
                value={exTimeIn}
                onChange={(e) => setExTimeIn(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">وقت الخروج (اختياري)</label>
              <input
                type="time"
                step="1"
                value={exTimeOut}
                onChange={(e) => setExTimeOut(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">نوع الإجازة / العذر</label>
            <select
              value={exCodeId}
              onChange={(e) => setExCodeId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">-- بدون عذر (دوام / بصمة عادية) --</option>
              {excuseCodes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">ملاحظات</label>
            <textarea
              rows={2}
              value={exNotes}
              onChange={(e) => setExNotes(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              placeholder="سبب التعديل أو تفاصيل العذر..."
            />
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setExcuseOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={savingExcuse}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-60"
            >
              {savingExcuse ? 'جاري الحفظ...' : 'حفظ السجل'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ManualPunchModal({
  open,
  onClose,
  onSuccess,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}) {
  const [employees, setEmployees] = useState<Array<{ id: number; enroll_id: string; full_name: string }>>([]);
  const [empId, setEmpId] = useState('');
  const [date, setDate] = useState(ymd(new Date()));
  const [time, setTime] = useState('');
  const [feedback, setFeedback] = useState('جاهز لتسجيل بصمة');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    apiFetch('/api/employees')
      .then((rows) => setEmployees(rows || []))
      .catch(() => {});
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!empId) {
      onToast('اختر الموظف أولاً', 'warning');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch('/api/timesheet/punch', {
        method: 'POST',
        body: JSON.stringify({ empId: Number(empId), date, time: time || null }),
      });
      setFeedback(
        res.fresh
          ? `✅ تم تسجيل بصمة ${res.empName} (${res.date} ${res.time})`
          : `ℹ️ البصمة مسجلة مسبقاً (${res.time})`
      );
      setTime('');
      onSuccess();
    } catch (err: any) {
      onToast(err?.message || 'فشل تسجيل البصمة', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="تسجيل بصمة يدوية فورية" onClose={onClose} maxWidth="max-w-md">
      <form onSubmit={submit} className="space-y-4">
        <div className="flex flex-col items-center py-3">
          <div className="w-16 h-16 rounded-2xl border-2 border-dashed border-blue-500/60 bg-blue-50 dark:bg-blue-950/30 flex items-center justify-center text-blue-600">
            <Fingerprint className="w-8 h-8" />
          </div>
          <div className="mt-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 text-center">
            {feedback}
          </div>
        </div>
        <div>
          <label className="block text-xs font-bold mb-1">الموظف</label>
          <SearchableSelect
            options={employees.map((e) => ({
              value: String(e.id),
              label: `${e.enroll_id} — ${e.full_name}`,
            }))}
            value={empId}
            onChange={setEmpId}
            placeholder="ابحث بالاسم أو رقم البصمة..."
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold mb-1">التاريخ</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">الوقت (اتركه فارغاً للآن)</label>
            <input
              type="time"
              step="1"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold"
          >
            إغلاق
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-60"
          >
            {busy ? 'جاري التسجيل...' : 'تثبيت البصمة'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
