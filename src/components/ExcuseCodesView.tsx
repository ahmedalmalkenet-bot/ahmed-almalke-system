import React, { useCallback, useEffect, useState } from 'react';
import { Tags, Plus, Pencil, Trash2 } from 'lucide-react';
import { apiFetch } from '../api/client';
import { ConfirmDialog, EmptyState, Modal, TableSkeleton } from './UiPrimitives';

interface Props {
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function ExcuseCodesView({ canAdd, canEdit, canDelete, notify }: Props) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [delTarget, setDelTarget] = useState<any>(null);

  const [name, setName] = useState('');
  const [isPaid, setIsPaid] = useState(true);
  const [clearLate, setClearLate] = useState(true);
  const [clearAbsent, setClearAbsent] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await apiFetch('/api/excuse-codes'));
    } catch (e: any) {
      notify(e.message || 'فشل تحميل أنواع الإجازات والأعذار', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const openModal = (item?: any) => {
    setEditing(item || null);
    setName(item?.name || '');
    setIsPaid(item ? Boolean(item.is_paid) : true);
    setClearLate(item ? Boolean(item.clear_late) : true);
    setClearAbsent(item ? Boolean(item.clear_absent) : true);
    setModalOpen(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = { name, is_paid: isPaid, clear_late: clearLate, clear_absent: clearAbsent };
    try {
      if (editing) {
        await apiFetch(`/api/excuse-codes/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        notify('تم تحديث النوع بنجاح', 'success');
      } else {
        await apiFetch('/api/excuse-codes', { method: 'POST', body: JSON.stringify(payload) });
        notify('تمت إضافة النوع بنجاح', 'success');
      }
      setModalOpen(false);
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const remove = async () => {
    if (!delTarget) return;
    try {
      await apiFetch(`/api/excuse-codes/${delTarget.id}`, { method: 'DELETE' });
      notify('تم الحذف بنجاح', 'success');
      setDelTarget(null);
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">أنواع الإجازات والأعذار والحالات</h3>
          <p className="text-xs text-slate-500 mt-0.5">تحديد قواعد الخصم، تسوية التأخير، وتغطية الغياب لكل نوع إجازة أو إيفاد.</p>
        </div>
        {canAdd && (
          <button type="button" onClick={() => openModal()} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0">
            <Plus className="w-4 h-4" />
            إضافة نوع جديد
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {loading ? (
          <TableSkeleton rows={5} cols={5} />
        ) : rows.length === 0 ? (
          <EmptyState icon={Tags} title="لا توجد أنواع إجازات أو أعذار" description="أضف أنواع الإجازات والأعذار الرسمية لاستخدامها في الورقة والطلبات." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4 text-right font-semibold">نوع الإجازة / العذر</th>
                  <th className="py-3 px-4 text-right font-semibold">مدفوعة الأجر</th>
                  <th className="py-3 px-4 text-right font-semibold">يعفي من التأخير</th>
                  <th className="py-3 px-4 text-right font-semibold">يعفي من الغياب</th>
                  <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-slate-100">{r.name}</td>
                    <td className="py-3 px-4 text-xs">
                      <span className={`px-2 py-0.5 rounded-md border font-semibold ${r.is_paid ? 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900' : 'text-rose-700 bg-rose-50 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900'}`}>
                        {r.is_paid ? 'مدفوعة' : 'بدون راتب'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold">{r.clear_late ? 'نعم' : 'لا'}</td>
                    <td className="py-3 px-4 text-xs font-semibold">{r.clear_absent ? 'نعم' : 'لا'}</td>
                    <td className="py-3 px-4 text-left">
                      <div className="inline-flex items-center gap-1.5">
                        {canEdit && (
                          <button type="button" onClick={() => openModal(r)} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="تعديل">
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button type="button" onClick={() => setDelTarget(r)} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30" aria-label="حذف">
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

      <Modal open={modalOpen} title={editing ? 'تعديل نوع الإجازة / العذر' : 'إضافة نوع إجازة / عذر جديد'} onClose={() => setModalOpen(false)}>
        <form onSubmit={save} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">اسم النوع / الوصف</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="مثال: إجازة مرضية" />
          </div>
          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" checked={isPaid} onChange={(e) => setIsPaid(e.target.checked)} className="rounded" />
              مدفوعة الأجر (لا تستقطع من الراتب)
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" checked={clearLate} onChange={(e) => setClearLate(e.target.checked)} className="rounded" />
              تعفي من احتساب دقائق التأخير
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" checked={clearAbsent} onChange={(e) => setClearAbsent(e.target.checked)} className="rounded" />
              تغطي الغياب بالكامل
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(delTarget)}
        title="حذف النوع"
        message={`هل تريد حذف "${delTarget?.name || ''}"؟`}
        danger
        onCancel={() => setDelTarget(null)}
        onConfirm={remove}
      />
    </div>
  );
}
