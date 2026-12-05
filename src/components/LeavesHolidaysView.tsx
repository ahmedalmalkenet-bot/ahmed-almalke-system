import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarCheck,
  CalendarDays,
  Check,
  Download,
  FileText,
  Pin,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { ymd } from '../shared/attendanceMath';
import { ConfirmDialog, EmptyState, Modal, SearchableSelect, TableSkeleton } from './UiPrimitives';

interface Props {
  mode: 'leave_requests' | 'leaves';
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  isAdmin: boolean;
  currentUsername: string;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function LeavesHolidaysView({
  mode,
  canAdd,
  canEdit,
  canDelete,
  isAdmin,
  currentUsername,
  notify,
}: Props) {
  const [subTab, setSubTab] = useState<'leaves' | 'holidays'>('leaves');
  const [loading, setLoading] = useState(true);
  const [leaves, setLeaves] = useState<any[]>([]);
  const [holidays, setHolidays] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [excuses, setExcuses] = useState<any[]>([]);

  const [reqModal, setReqModal] = useState(false);
  const [reqEmp, setReqEmp] = useState('');
  const [reqCode, setReqCode] = useState('');
  const [reqFrom, setReqFrom] = useState(ymd(new Date()));
  const [reqTo, setReqTo] = useState(ymd(new Date()));
  const [reqReason, setReqReason] = useState('');

  const [holModal, setHolModal] = useState(false);
  const [holName, setHolName] = useState('');
  const [holDate, setHolDate] = useState(ymd(new Date()));
  const [holFixed, setHolFixed] = useState(false);
  const [holSyncUrl, setHolSyncUrl] = useState('');
  const [syncingHol, setSyncingHol] = useState(false);

  const [printDoc, setPrintDoc] = useState<{ mode: 'form' | 'order'; data: any } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<any>(null);
  const [confirmDelHol, setConfirmDelHol] = useState<any>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [lvRes, empRes, ecRes, holRes] = await Promise.all([
        apiFetch('/api/leaves'),
        apiFetch('/api/employees'),
        apiFetch('/api/excuse-codes'),
        mode === 'leaves' ? apiFetch('/api/holidays') : Promise.resolve([]),
      ]);
      setLeaves(lvRes || []);
      setEmployees(empRes || []);
      setExcuses(ecRes || []);
      if (mode === 'leaves') setHolidays(holRes || []);
    } catch (e: any) {
      notify(e.message || 'تعذر تحميل الإجازات', 'error');
    } finally {
      setLoading(false);
    }
  }, [mode, notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (mode === 'leave_requests') setSubTab('leaves');
  }, [mode]);

  const submitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/leaves', {
        method: 'POST',
        body: JSON.stringify({
          emp_id: Number(reqEmp),
          excuse_code_id: Number(reqCode),
          date_from: reqFrom,
          date_to: reqTo,
          reason: reqReason,
        }),
      });
      notify('تم إرسال طلب الإجازة بنجاح', 'success');
      setReqModal(false);
      setReqReason('');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const approveLeave = async (id: number) => {
    try {
      await apiFetch(`/api/leaves/${id}/approve`, { method: 'POST' });
      notify('تمت الموافقة على الإجازة وتطبيقها على السجل', 'success');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const rejectLeave = async (id: number) => {
    try {
      await apiFetch(`/api/leaves/${id}/reject`, { method: 'POST' });
      notify('تم رفض طلب الإجازة', 'warning');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const cancelLeave = async () => {
    if (!confirmCancel) return;
    try {
      await apiFetch(`/api/leaves/${confirmCancel.id}`, { method: 'DELETE' });
      notify('تم إلغاء الطلب', 'success');
      setConfirmCancel(null);
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const openPrintDoc = async (id: number, docMode: 'form' | 'order') => {
    try {
      const data = await apiFetch(`/api/leaves/${id}/document?mode=${docMode}`);
      setPrintDoc({ mode: docMode, data });
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const addHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/holidays', {
        method: 'POST',
        body: JSON.stringify({ name: holName, hol_date: holDate, is_fixed: holFixed }),
      });
      notify('تمت إضافة العطلة الرسمية', 'success');
      setHolModal(false);
      setHolName('');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const toggleHolFixed = async (id: number) => {
    try {
      await apiFetch(`/api/holidays/${id}/toggle-fixed`, { method: 'POST' });
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const approveHoliday = async (id: number) => {
    try {
      await apiFetch(`/api/holidays/${id}/approve`, { method: 'POST' });
      notify('تم اعتماد العطلة الرسمية', 'success');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const approveAllHolidays = async () => {
    try {
      await apiFetch('/api/holidays/approve-all', { method: 'POST' });
      notify('تم اعتماد جميع العطل المقترحة', 'success');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const deleteHoliday = async () => {
    if (!confirmDelHol) return;
    try {
      await apiFetch(`/api/holidays/${confirmDelHol.id}`, { method: 'DELETE' });
      notify('تم حذف العطلة', 'success');
      setConfirmDelHol(null);
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleIcsUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await apiFetch('/api/holidays/import-ics', {
        method: 'POST',
        body: JSON.stringify({ text, filename: file.name }),
      });
      notify(`تم استيراد ${res.added} عطلة جديدة (من أصل ${res.totalParsed} حدث)`, 'success');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  };

  const syncHolidaysUrl = async () => {
    setSyncingHol(true);
    try {
      const res = await apiFetch('/api/holidays/sync', {
        method: 'POST',
        body: JSON.stringify(holSyncUrl.trim() ? { url: holSyncUrl.trim() } : {}),
      });
      notify(res.message || `تم جلب ${res.added} عطلة`, 'success');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSyncingHol(false);
    }
  };

  const statusPill = (st: string) => {
    if (st === 'Approved')
      return <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900">موافق عليه</span>;
    if (st === 'Rejected')
      return <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900">مرفوض</span>;
    return <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900">قيد الانتظار</span>;
  };

  const pendingHolidaysCount = holidays.filter((h) => h.approved === 0).length;

  const renderOrderParagraph = (d: any) => {
    const tmpl = String(d.printSettings?.order_text || '');
    return tmpl
      .replace(/\{name\}/g, d.employee.full_name || '-')
      .replace(/\{dept\}/g, d.employee.dept_name || '-')
      .replace(/\{section\}/g, d.employee.section_name || '-')
      .replace(/\{type\}/g, d.excuseCode.name || '-')
      .replace(/\{days\}/g, String(d.days))
      .replace(/\{from\}/g, d.leave.date_from)
      .replace(/\{to\}/g, d.leave.date_to)
      .replace(/\{return\}/g, d.returnDate);
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('leaves')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
              subTab === 'leaves'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }`}
          >
            <CalendarCheck className="w-4 h-4" />
            {mode === 'leave_requests' ? 'طلبات الإجازة المقدمة' : 'إدارة واعتماد الإجازات'} ({leaves.length})
          </button>

          {mode === 'leaves' && (
            <button
              type="button"
              onClick={() => setSubTab('holidays')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
                subTab === 'holidays'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              <CalendarDays className="w-4 h-4" />
              العطل الرسمية ({holidays.length})
              {pendingHolidaysCount > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-amber-500 text-white font-mono text-[10px]">{pendingHolidaysCount}</span>
              )}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subTab === 'leaves' && canAdd && (
            <button
              type="button"
              onClick={() => {
                setReqEmp(String(employees[0]?.id || ''));
                setReqCode(String(excuses[0]?.id || ''));
                setReqModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              تقديم طلب إجازة
            </button>
          )}
          {subTab === 'holidays' && canAdd && (
            <>
              <button
                type="button"
                onClick={() => setHolModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                إضافة عطلة
              </button>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                استيراد ICS
                <input type="file" accept=".ics" onChange={handleIcsUpload} className="hidden" />
              </label>
            </>
          )}
        </div>
      </div>

      {subTab === 'holidays' && mode === 'leaves' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <input
              type="url"
              value={holSyncUrl}
              onChange={(e) => setHolSyncUrl(e.target.value)}
              placeholder="رابط تقويم ICS للعطل (أو يقرأ الرابط المحفوظ في الإعدادات)"
              className="flex-1 min-w-[220px] px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
            <button
              type="button"
              disabled={syncingHol}
              onClick={syncHolidaysUrl}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingHol ? 'animate-spin' : ''}`} />
              مزامنة من الإنترنت
            </button>
          </div>
          {pendingHolidaysCount > 0 && canEdit && (
            <button
              type="button"
              onClick={approveAllHolidays}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              اعتماد جميع المقترحات ({pendingHolidaysCount})
            </button>
          )}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden no-print">
        {loading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : subTab === 'leaves' ? (
          leaves.length === 0 ? (
            <EmptyState icon={CalendarCheck} title="لا توجد طلبات إجازة" description="يمكن تقديم طلب إجازة جديد وسيُرفع تلقائياً للاعتماد الإداري." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 text-right font-semibold">الموظف</th>
                    <th className="py-3 px-4 text-right font-semibold">نوع الإجازة</th>
                    <th className="py-3 px-4 text-right font-semibold">الفترة</th>
                    <th className="py-3 px-4 text-right font-semibold">السبب / رقم الأمر</th>
                    <th className="py-3 px-4 text-right font-semibold">الحالة</th>
                    <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {leaves.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900 dark:text-slate-100">{l.full_name}</div>
                        <div className="text-[11px] font-mono text-slate-500">#{l.enroll_id} • {l.requested_by || '-'}</div>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200">{l.excuse_name}</td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs">
                        {l.date_from} ← {l.date_to}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                        <div>{l.reason || '-'}</div>
                        {l.order_no && <div className="font-mono text-[11px] text-blue-600 dark:text-blue-400 mt-0.5">أمر: {l.order_no}</div>}
                      </td>
                      <td className="py-3 px-4">{statusPill(l.status)}</td>
                      <td className="py-3 px-4 text-left">
                        <div className="inline-flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openPrintDoc(l.id, 'form')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="استمارة طلب الإجازة"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            الاستمارة
                          </button>
                          {l.status === 'Approved' && (
                            <button
                              type="button"
                              onClick={() => openPrintDoc(l.id, 'order')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-blue-200 dark:border-blue-900 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-50 dark:hover:bg-blue-950/30"
                              title="أمر إداري بالإجازة"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              الأمر الإداري
                            </button>
                          )}
                          {mode === 'leaves' && l.status === 'Pending' && canEdit && (
                            <>
                              <button
                                type="button"
                                onClick={() => approveLeave(l.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                              >
                                <Check className="w-3.5 h-3.5" />
                                موافقة
                              </button>
                              <button
                                type="button"
                                onClick={() => rejectLeave(l.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                              >
                                <X className="w-3.5 h-3.5" />
                                رفض
                              </button>
                            </>
                          )}
                          {l.status === 'Pending' && (isAdmin || l.requested_by === currentUsername) && (
                            <button
                              type="button"
                              onClick={() => setConfirmCancel(l)}
                              className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                              aria-label="إلغاء الطلب"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : holidays.length === 0 ? (
          <EmptyState icon={CalendarDays} title="لا توجد عطل رسمية" description="أضف العطل الرسمية يدوياً أو استورد ملف ICS للتقويم." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                  <th className="py-3 px-4 text-right font-semibold">المناسبة</th>
                  <th className="py-3 px-4 text-right font-semibold">المصدر</th>
                  <th className="py-3 px-4 text-right font-semibold">ثابتة سنوياً</th>
                  <th className="py-3 px-4 text-right font-semibold">الاعتماد</th>
                  <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {holidays.map((h) => (
                  <tr key={h.id} className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 ${h.approved === 0 ? 'bg-amber-50/40 dark:bg-amber-950/10' : ''}`}>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs font-bold">{h.hol_date}</td>
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-slate-100">{h.name}</td>
                    <td className="py-3 px-4 text-xs text-slate-500">{h.source === 'auto' ? 'تلقائي / ICS' : 'يدوي'}</td>
                    <td className="py-3 px-4 text-xs">
                      <button
                        type="button"
                        onClick={() => canEdit && toggleHolFixed(h.id)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-xs font-semibold ${
                          h.is_fixed
                            ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-900'
                            : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                        }`}
                      >
                        <Pin className="w-3 h-3" />
                        {h.is_fixed ? 'ثابتة سنوياً' : 'لسنة محددة'}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {h.approved ? (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900 font-semibold">معتمدة</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900 font-semibold">بانتظار الاعتماد</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-left">
                      <div className="inline-flex items-center gap-1.5">
                        {h.approved === 0 && canEdit && (
                          <button type="button" onClick={() => approveHoliday(h.id)} className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">اعتماد</button>
                        )}
                        {canDelete && (
                          <button type="button" onClick={() => setConfirmDelHol(h)} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30" aria-label="حذف">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Submit Leave Request Modal */}
      <Modal open={reqModal} title="تقديم طلب إجازة" onClose={() => setReqModal(false)}>
        <form onSubmit={submitLeave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">الموظف</label>
            <SearchableSelect
              options={employees.map((e) => ({ value: String(e.id), label: `${e.full_name} (#${e.enroll_id})` }))}
              value={reqEmp}
              onChange={setReqEmp}
              emptyLabel="— اختر الموظف —"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">نوع الإجازة / العذر</label>
            <select value={reqCode} onChange={(e) => setReqCode(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              {excuses.map((ec) => <option key={ec.id} value={ec.id}>{ec.name}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">من تاريخ</label>
              <input type="date" value={reqFrom} onChange={(e) => setReqFrom(e.target.value)} required className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">إلى تاريخ</label>
              <input type="date" value={reqTo} onChange={(e) => setReqTo(e.target.value)} required className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">السبب / الملاحظات</label>
            <textarea rows={2} value={reqReason} onChange={(e) => setReqReason(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReqModal(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">إرسال الطلب</button>
          </div>
        </form>
      </Modal>

      {/* Add Holiday Modal */}
      <Modal open={holModal} title="إضافة عطلة رسمية" onClose={() => setHolModal(false)}>
        <form onSubmit={addHoliday} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">اسم العطلة / المناسبة</label>
            <input type="text" value={holName} onChange={(e) => setHolName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">التاريخ</label>
            <input type="date" value={holDate} onChange={(e) => setHolDate(e.target.value)} required className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input type="checkbox" checked={holFixed} onChange={(e) => setHolFixed(e.target.checked)} className="rounded" />
            عطلة ثابتة تتكرر سنوياً في نفس اليوم والشهر
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setHolModal(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ العطلة</button>
          </div>
        </form>
      </Modal>

      {/* Printable A4 Document Overlay (no window.open needed) */}
      {printDoc && (
        <div className="fixed inset-0 z-[5000] bg-slate-950/75 overflow-y-auto p-4 md:p-8 print:static print:bg-white print:text-slate-900 print:p-0">
          <div className="max-w-3xl mx-auto mb-4 flex items-center justify-between bg-white dark:bg-slate-900 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 no-print">
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {printDoc.mode === 'order' ? 'معاينة الأمر الإداري للإجازة' : 'معاينة استمارة طلب الإجازة'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white"
              >
                <Printer className="w-4 h-4" />
                طباعة A4
              </button>
              <button
                type="button"
                onClick={() => setPrintDoc(null)}
                className="px-3 py-2 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700"
              >
                إغلاق
              </button>
            </div>
          </div>

          <div className="max-w-3xl mx-auto bg-white text-slate-900 p-8 md:p-12 rounded-xl border border-slate-300 shadow-xl print:shadow-none print:border-none print:p-4">
            <div className="flex items-center justify-between border-b-2 border-slate-800 pb-4 mb-6">
              <div>
                <div className="text-lg font-extrabold">{printDoc.data.printSettings?.org_name || printDoc.data.printSettings?.app_name}</div>
                {printDoc.data.printSettings?.org_loc && <div className="text-xs text-slate-600">{printDoc.data.printSettings.org_loc}</div>}
              </div>
              {printDoc.data.printSettings?.app_logo && (
                <img src={printDoc.data.printSettings.app_logo} alt="شعار المؤسسة" className="h-14 object-contain" />
              )}
              <div className="text-left text-xs font-mono space-y-1">
                {printDoc.data.leave.order_no && <div>العدد: {printDoc.data.leave.order_no}</div>}
                <div>التاريخ: {printDoc.data.leave.order_date || ymd(new Date())}</div>
              </div>
            </div>

            {printDoc.mode === 'order' ? (
              <div className="space-y-6">
                <h2 className="text-center text-xl font-extrabold underline underline-offset-8">أمر إداري</h2>
                <p className="text-base leading-loose text-justify">{renderOrderParagraph(printDoc.data)}</p>
                <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-300 rounded-lg p-4 text-sm">
                  <div><span className="font-bold">الاسم:</span> {printDoc.data.employee.full_name}</div>
                  <div><span className="font-bold">رقم البصمة:</span> <span className="font-mono">{printDoc.data.employee.enroll_id}</span></div>
                  <div><span className="font-bold">القسم / الشعبة:</span> {printDoc.data.employee.dept_name || '-'} / {printDoc.data.employee.section_name || '-'}</div>
                  <div><span className="font-bold">أيام العمل الفعلية:</span> {printDoc.data.workDays} من {printDoc.data.days} يوم</div>
                  <div><span className="font-bold">تاريخ المباشرة:</span> {printDoc.data.returnDate} ({printDoc.data.returnDayName})</div>
                </div>
                <div className="pt-8 flex justify-between items-end text-sm">
                  <div>
                    <div className="font-bold text-xs text-slate-600 mb-1">نسخة منه إلى:</div>
                    <div className="text-xs whitespace-pre-line">{printDoc.data.printSettings?.order_cc}</div>
                  </div>
                  <div className="text-center min-w-[180px]">
                    <div className="font-bold">{printDoc.data.printSettings?.order_signer || 'التوقيع'}</div>
                    <div className="text-xs text-slate-600 mt-1">{printDoc.data.printSettings?.order_title}</div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <h2 className="text-center text-xl font-extrabold underline underline-offset-8">استمارة طلب إجازة</h2>
                <table className="w-full border-collapse border border-slate-400 text-sm">
                  <tbody>
                    <tr>
                      <td className="border border-slate-400 p-2.5 font-bold bg-slate-100 w-1/4">اسم الموظف</td>
                      <td className="border border-slate-400 p-2.5">{printDoc.data.employee.full_name}</td>
                      <td className="border border-slate-400 p-2.5 font-bold bg-slate-100 w-1/4">رقم البصمة</td>
                      <td className="border border-slate-400 p-2.5 font-mono">{printDoc.data.employee.enroll_id}</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 p-2.5 font-bold bg-slate-100">القسم والشعبة</td>
                      <td className="border border-slate-400 p-2.5">{printDoc.data.employee.dept_name || '-'} — {printDoc.data.employee.section_name || '-'}</td>
                      <td className="border border-slate-400 p-2.5 font-bold bg-slate-100">نوع الإجازة</td>
                      <td className="border border-slate-400 p-2.5">{printDoc.data.excuseCode.name}</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 p-2.5 font-bold bg-slate-100">الفترة المطلوبة</td>
                      <td className="border border-slate-400 p-2.5 font-mono">{printDoc.data.leave.date_from} → {printDoc.data.leave.date_to}</td>
                      <td className="border border-slate-400 p-2.5 font-bold bg-slate-100">إجمالي الأيام</td>
                      <td className="border border-slate-400 p-2.5">{printDoc.data.days} يوم (عمل: {printDoc.data.workDays})</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 p-2.5 font-bold bg-slate-100">تاريخ المباشرة</td>
                      <td className="border border-slate-400 p-2.5 font-mono">{printDoc.data.returnDate} ({printDoc.data.returnDayName})</td>
                      <td className="border border-slate-400 p-2.5 font-bold bg-slate-100">مقدم الطلب</td>
                      <td className="border border-slate-400 p-2.5">{printDoc.data.requesterName}</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 p-2.5 font-bold bg-slate-100">السبب</td>
                      <td colSpan={3} className="border border-slate-400 p-2.5">{printDoc.data.leave.reason || '—'}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="grid grid-cols-3 gap-6 pt-10 text-center text-sm font-bold">
                  <div className="border-t border-slate-400 pt-2">توقيع الموظف / مقدم الطلب</div>
                  <div className="border-t border-slate-400 pt-2">رئيس القسم</div>
                  <div className="border-t border-slate-400 pt-2">مصادقة الموارد البشرية</div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmCancel)}
        title="إلغاء طلب الإجازة"
        message={`هل تريد إلغاء طلب إجازة "${confirmCancel?.full_name || ''}"؟`}
        danger
        onCancel={() => setConfirmCancel(null)}
        onConfirm={cancelLeave}
      />

      <ConfirmDialog
        open={Boolean(confirmDelHol)}
        title="حذف عطلة رسمية"
        message={`هل تريد حذف عطلة "${confirmDelHol?.name || ''}"؟`}
        danger
        onCancel={() => setConfirmDelHol(null)}
        onConfirm={deleteHoliday}
      />
    </div>
  );
}
