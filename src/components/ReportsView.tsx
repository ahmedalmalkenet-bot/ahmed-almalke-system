import React, { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { BarChart3, Download, FileSpreadsheet, Printer, RefreshCw, UserCheck } from 'lucide-react';
import { apiFetch } from '../api/client';
import { addDaysStr, hm, ymd } from '../shared/attendanceMath';
import { AttendanceStatusTag, EmptyState, SearchableSelect, TableSkeleton } from './UiPrimitives';

interface Props {
  canExport: boolean;
  initialEmpId?: string | null;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const REPORT_TYPES = [
  { id: 'daily', label: 'تقرير الحضور اليومي المفصل' },
  { id: 'individual', label: 'تقرير موظف فردي شامل' },
  { id: 'payroll', label: 'كشف الرواتب والاستقطاعات والإضافي' },
  { id: 'late', label: 'تقرير التأخيرات' },
  { id: 'early', label: 'تقرير الانصراف المبكر' },
  { id: 'absent', label: 'تقرير الغياب والإجازات' },
  { id: 'overtime', label: 'تقرير العمل الإضافي (OT)' },
  { id: 'missing', label: 'تقرير البصمات الناقصة' },
];

export function ReportsView({ canExport, initialEmpId, notify }: Props) {
  const today = ymd(new Date());
  const [type, setType] = useState(initialEmpId ? 'individual' : 'daily');
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [deptId, setDeptId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [empId, setEmpId] = useState(initialEmpId || '');

  const [departments, setDepartments] = useState<any[]>([]);
  const [sections, setSections] = useState<any[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);

  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<any>(null);
  const [branding, setBranding] = useState<Record<string, string>>({});

  useEffect(() => {
    Promise.all([
      apiFetch('/api/departments'),
      apiFetch('/api/shifts'),
      apiFetch('/api/employees'),
      apiFetch('/api/settings').catch(() => ({})),
    ])
      .then(([d, sh, em, st]) => {
        setDepartments(d.departments || []);
        setSections(d.sections || []);
        setShifts(sh || []);
        setEmployees(em || []);
        setBranding(st || {});
        if (initialEmpId) {
          setType('individual');
          setEmpId(initialEmpId);
        }
      })
      .catch(() => {});
  }, [initialEmpId]);

  const runReport = useCallback(async () => {
    if (type === 'individual' && !empId) {
      notify('اختر موظفاً أولاً لعرض التقرير الفردي', 'warning');
      return;
    }
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        type,
        from,
        to,
        ...(deptId ? { deptId } : {}),
        ...(sectionId ? { sectionId } : {}),
        ...(shiftId ? { shiftId } : {}),
        ...(empId ? { empId } : {}),
      });
      const res = await apiFetch(`/api/reports?${qs.toString()}`);
      setReport(res);
    } catch (e: any) {
      notify(e.message || 'فشل إنشاء التقرير', 'error');
    } finally {
      setLoading(false);
    }
  }, [type, from, to, deptId, sectionId, shiftId, empId, notify]);

  useEffect(() => {
    if (type !== 'individual' || empId) {
      runReport();
    }
  }, [runReport, type, empId]);

  const setQuickRange = (preset: 'today' | 'week' | 'month') => {
    if (preset === 'today') {
      setFrom(today);
      setTo(today);
    } else if (preset === 'week') {
      setFrom(addDaysStr(today, -6));
      setTo(today);
    } else {
      setFrom(`${today.slice(0, 7)}-01`);
      setTo(today);
    }
  };

  const exportExcel = () => {
    if (!report?.rows?.length) return;
    let sheetRows: any[] = [];
    if (report.type === 'payroll') {
      sheetRows = report.rows.map((r: any) => ({
        'رقم البصمة': r.enroll_id,
        'الموظف': r.full_name,
        'القسم': r.dept_name,
        'الشعبة': r.section_name,
        'صفة العمل': r.status_name,
        'حضور / متوقع': r.attendance_ratio,
        'أعذار': r.excused,
        'غياب': r.absent,
        'تأخير (د)': r.late_mins,
        'أوفر (د)': r.ot_mins,
        'الأساسي': r.base,
        'الاستقطاعات': r.deductions,
        'إضافي OT': r.overtime_pay,
        'الصافي': r.net,
      }));
    } else {
      sheetRows = report.rows.map((r: any) => ({
        'التاريخ': r.date,
        'اليوم': r.dayName,
        'رقم البصمة': r.enroll_id,
        'الموظف': r.full_name,
        'القسم': r.dept_name,
        'الوردية': r.shift_name,
        'الدخول': r.time_in,
        'الخروج': r.time_out,
        'ساعات العمل': r.worked,
        'تأخير (د)': r.late_mins,
        'مبكر (د)': r.early_mins,
        'إضافي (د)': r.ot_mins,
        'الحالة': r.status,
        'العذر': r.excuse_name || '',
        'ملاحظات': r.notes || '',
      }));
    }
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    ws['!views'] = [{ rightToLeft: true }];
    XLSX.utils.book_append_sheet(wb, ws, 'التقرير');
    if (report.leavePeriods?.length) {
      const ws2 = XLSX.utils.json_to_sheet(
        report.leavePeriods.map((p: any) => ({
          'رقم البصمة': p.enroll_id,
          'الموظف': p.full_name,
          'نوع الإجازة': p.excuse_name,
          'مدفوعة': p.is_paid ? 'نعم' : 'لا',
          'من': p.from,
          'إلى': p.to,
          'الأيام': p.days,
          'ملاحظات': p.notes,
        }))
      );
      ws2['!views'] = [{ rightToLeft: true }];
      XLSX.utils.book_append_sheet(wb, ws2, 'ملخص الإجازات');
    }
    XLSX.writeFile(wb, `tcms_report_${report.type}_${report.from}_${report.to}.xlsx`);
    notify('تم تصدير ملف Excel بنجاح', 'success');
  };

  const exportCsv = () => {
    if (!report?.rows?.length) return;
    const headers = Object.keys(report.rows[0]).filter((k) => k !== 'wd' && k !== 'ev');
    const lines = [
      headers.join(','),
      ...report.rows.map((r: any) =>
        headers.map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tcms_${report.type}_${report.from}_${report.to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredSections = deptId ? sections.filter((s) => String(s.dept_id) === deptId) : sections;
  const currentReportTitle = REPORT_TYPES.find((r) => r.id === type)?.label || 'تقرير الحضور';
  const activeDeptName = deptId ? departments.find((d) => String(d.id) === deptId)?.name : 'جميع الأقسام';
  const activeShiftName = shiftId ? shifts.find((s) => String(s.id) === shiftId)?.name : 'جميع الورديات';

  return (
    <div className="space-y-4">
      {/* Formal Print-Only A4 Report Header */}
      <div className="print-only space-y-2 mb-4 text-slate-900">
        <div className="flex items-center justify-between border-b-2 border-slate-800 pb-3">
          <div>
            <div className="text-base font-extrabold">{branding.org_name || branding.app_name || 'إدارة البصمة والحضور'}</div>
            {branding.org_loc && <div className="text-xs text-slate-600">{branding.org_loc}</div>}
          </div>
          {branding.app_logo && (
            <img src={branding.app_logo} alt="شعار المؤسسة" className="h-12 object-contain" />
          )}
          <div className="text-left text-xs font-mono space-y-0.5">
            <div className="font-bold font-sans">{currentReportTitle}</div>
            <div>الفترة: {from} ← {to}</div>
            <div>تاريخ الطباعة: {today}</div>
          </div>
        </div>
        <div className="text-xs text-slate-700 flex flex-wrap gap-4">
          <span>القسم: <b>{activeDeptName}</b></span>
          <span>الوردية: <b>{activeShiftName}</b></span>
        </div>
      </div>

      {/* Controls Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 no-print">
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">نوع التقرير</label>
            <select value={type} onChange={(e) => setType(e.target.value)} className="w-full px-3 py-2 text-sm font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              {REPORT_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">من تاريخ</label>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">إلى تاريخ</label>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">القسم</label>
            <select value={deptId} onChange={(e) => { setDeptId(e.target.value); setSectionId(''); }} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="">كل الأقسام</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">الوردية</label>
            <select value={shiftId} onChange={(e) => setShiftId(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="">كل الورديات</option>
              {shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            {filteredSections.length > 0 && (
              <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                <option value="">كل الشعب</option>
                {filteredSections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
            <div className="w-64">
              <SearchableSelect
                options={employees.map((e) => ({ value: String(e.id), label: `${e.full_name} (#${e.enroll_id})` }))}
                value={empId}
                onChange={setEmpId}
                placeholder="فلتر موظف محدد..."
                emptyLabel="— جميع الموظفين —"
              />
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs font-semibold">
              <button type="button" onClick={() => setQuickRange('today')} className="px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800">اليوم</button>
              <button type="button" onClick={() => setQuickRange('week')} className="px-2.5 py-1.5 border-x border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800">أسبوع</button>
              <button type="button" onClick={() => setQuickRange('month')} className="px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800">الشهر</button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={runReport} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              توليد التقرير
            </button>
            {canExport && report?.rows?.length > 0 && (
              <>
                <button type="button" onClick={exportExcel} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap">
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel
                </button>
                <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap">
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </button>
                <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap">
                  <Printer className="w-3.5 h-3.5" />
                  طباعة
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Individual Employee Profile Banner */}
      {report?.employeeProfile && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 print:bg-white print:text-slate-900 print:border-slate-300 print:rounded-lg">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center print:bg-slate-100 print:text-slate-800">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-base font-extrabold text-slate-900 dark:text-slate-100 print:text-slate-900">{report.employeeProfile.full_name}</div>
              <div className="text-xs text-slate-500 print:text-slate-700">
                رقم البصمة: <span className="font-mono font-bold">{report.employeeProfile.enroll_id}</span> • القسم: {report.employeeProfile.dept_name || '-'} • الوردية: {report.employeeProfile.shift_name || '-'}
              </div>
            </div>
          </div>
          {report.employeeProfile.slots?.length > 0 && (
            <div className="text-xs font-mono bg-slate-100 dark:bg-slate-800 px-3 py-1.5 rounded-lg print:bg-slate-100 print:text-slate-900">
              نقاط البصمة: {report.employeeProfile.slots.join(' | ')}
            </div>
          )}
        </div>
      )}

      {/* Summary KPIs Strip */}
      {report?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          {report.type === 'payroll' ? (
            <>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">إجمالي الصافي</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">{Number(report.summary.netPayroll || 0).toLocaleString()}</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">أيام الغياب</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-rose-600">{report.summary.absent}</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">مجموع التأخير</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-amber-600">{hm(report.summary.lateMins)}</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">مجموع الإضافي</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-blue-600">{hm(report.summary.otMins)}</div>
              </div>
            </>
          ) : (
            <>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">أيام الحضور</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-emerald-600">{report.summary.present}</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">مرات التأخير</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-amber-600">{report.summary.late} ({hm(report.summary.lateMins)})</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">الغياب</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-rose-600">{report.summary.absent}</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">أعذار وإجازات</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-violet-600">{report.summary.excused}</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">إضافي (OT)</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-blue-600">{hm(report.summary.otMins)}</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-[11px] text-slate-500">بصمات ناقصة</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-orange-600">{report.summary.missing}</div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Main Data Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden print:bg-white print:text-slate-900 print:border-slate-300 print:rounded-none">
        {loading ? (
          <TableSkeleton rows={8} cols={7} />
        ) : !report || report.rows?.length === 0 ? (
          <EmptyState icon={BarChart3} title="لا توجد سجلات مطابقة" description="عدّل نطاق التاريخ أو الفلاتر ثم اضغط توليد التقرير." />
        ) : report.type === 'payroll' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  {(report.columns || []).map((c: string) => (
                    <th key={c} className="py-3 px-3 text-right font-semibold whitespace-nowrap">{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {report.rows.map((r: any, idx: number) => (
                  <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-mono tabular-nums">{r.enroll_id}</td>
                    <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-slate-100">{r.full_name}</td>
                    <td className="py-2.5 px-3">{r.dept_name}</td>
                    <td className="py-2.5 px-3">{r.section_name}</td>
                    <td className="py-2.5 px-3">{r.status_name}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{r.attendance_ratio}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{r.excused}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-rose-600 font-bold">{r.absent}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-amber-600">{r.late_mins}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-blue-600">{r.ot_mins}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{Number(r.base).toLocaleString()}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-rose-600">{Number(r.deductions).toLocaleString()}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-emerald-600">{Number(r.overtime_pay).toLocaleString()}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums font-extrabold text-slate-900 dark:text-slate-100">{Number(r.net).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-3 text-right font-semibold">التاريخ</th>
                  <th className="py-3 px-3 text-right font-semibold">الموظف</th>
                  <th className="py-3 px-3 text-right font-semibold">القسم / الوردية</th>
                  <th className="py-3 px-3 text-right font-semibold">الدخول</th>
                  <th className="py-3 px-3 text-right font-semibold">الخروج</th>
                  <th className="py-3 px-3 text-right font-semibold">العمل</th>
                  <th className="py-3 px-3 text-right font-semibold">تأخير / مبكر / OT</th>
                  <th className="py-3 px-3 text-right font-semibold">الحالة</th>
                  <th className="py-3 px-3 text-right font-semibold">العذر / ملاحظات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {report.rows.map((r: any, idx: number) => (
                  <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                      <div>{r.date}</div>
                      <div className="text-[10px] text-slate-400 font-sans">{r.dayName}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{r.full_name}</div>
                      <div className="font-mono text-[10px] text-slate-500">#{r.enroll_id}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div>{r.dept_name}</div>
                      <div className="text-[10px] text-slate-400">{r.shift_name}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{r.time_in}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{r.time_out}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums font-semibold">{r.worked}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                      <span className="text-amber-600">{r.late_mins}د</span> / <span className="text-orange-600">{r.early_mins}د</span> / <span className="text-blue-600">{r.ot_mins}د</span>
                    </td>
                    <td className="py-2.5 px-3">
                      <AttendanceStatusTag status={r.status} extra={r.incomplete ? 'ناقص' : undefined} />
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                      {r.excuse_name ? <span className="font-semibold text-violet-600 dark:text-violet-400">{r.excuse_name}</span> : null}
                      {r.notes ? <div className="text-[11px]">{r.notes}</div> : null}
                      {!r.excuse_name && !r.notes && '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Grouped Leave Periods Sub-table */}
      {report?.leavePeriods?.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden print:bg-white print:text-slate-900 print:border-slate-300 print:rounded-none">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 print:text-slate-900 print:border-slate-300">
            ملخص فترات الإجازات والأعذار المجمعة خلال الفترة ({report.leavePeriods.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800 print:bg-slate-100 print:text-slate-900">
                <tr>
                  <th className="py-2.5 px-3 text-right font-semibold">الموظف</th>
                  <th className="py-2.5 px-3 text-right font-semibold">نوع العذر</th>
                  <th className="py-2.5 px-3 text-right font-semibold">مدفوعة</th>
                  <th className="py-2.5 px-3 text-right font-semibold">من → إلى</th>
                  <th className="py-2.5 px-3 text-right font-semibold">الأيام</th>
                  <th className="py-2.5 px-3 text-right font-semibold">ملاحظات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 print:divide-slate-300">
                {report.leavePeriods.map((p: any, idx: number) => (
                  <tr key={idx}>
                    <td className="py-2.5 px-3 font-bold">{p.full_name} <span className="font-mono text-slate-400">#{p.enroll_id}</span></td>
                    <td className="py-2.5 px-3 font-semibold text-violet-700 dark:text-violet-300 print:text-slate-900">{p.excuse_name}</td>
                    <td className="py-2.5 px-3">{p.is_paid ? 'نعم' : 'لا'}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{p.from} ← {p.to}</td>
                    <td className="py-2.5 px-3 font-mono font-bold">{p.days}</td>
                    <td className="py-2.5 px-3 text-slate-500 print:text-slate-700">{p.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Formal Print-Only Signatures */}
      <div className="print-only pt-8 grid grid-cols-3 gap-6 text-center text-xs font-bold text-slate-800">
        <div className="border-t border-slate-400 pt-2">إعداد الموارد البشرية</div>
        <div className="border-t border-slate-400 pt-2">تدقيق الحسابات</div>
        <div className="border-t border-slate-400 pt-2">{branding.order_signer || 'المصادقة والاعتماد'}</div>
      </div>
    </div>
  );
}
