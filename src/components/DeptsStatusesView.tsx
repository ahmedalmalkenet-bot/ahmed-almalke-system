import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Layers, Briefcase, Plus, Pencil, Trash2 } from 'lucide-react';
import { apiFetch } from '../api/client';
import { ConfirmDialog, EmptyState, Modal, TableSkeleton } from './UiPrimitives';

interface Props {
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  deptScope: number | null;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function DeptsStatusesView({ canAdd, canEdit, canDelete, deptScope, notify }: Props) {
  const [tab, setTab] = useState<'depts' | 'sections' | 'statuses'>('depts');
  const [loading, setLoading] = useState(true);
  const [departments, setDepartments] = useState<any[]>([]);
  const [sections, setSections] = useState<any[]>([]);
  const [statuses, setStatuses] = useState<any[]>([]);

  const [deptModal, setDeptModal] = useState<{ open: boolean; item?: any }>({ open: false });
  const [secModal, setSecModal] = useState<{ open: boolean; item?: any }>({ open: false });
  const [statusModal, setStatusModal] = useState<{ open: boolean; item?: any }>({ open: false });
  const [confirmDel, setConfirmDel] = useState<{ type: 'dept' | 'sec' | 'status'; id: number; name: string } | null>(null);

  const [dName, setDName] = useState('');

  const [sDeptId, setSDeptId] = useState('');
  const [sName, setSName] = useState('');

  const [stName, setStName] = useState('');
  const [stRule, setStRule] = useState('monthly');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/departments');
      setDepartments(res.departments || []);
      setSections(res.sections || []);
      setStatuses(res.statuses || []);
    } catch (e: any) {
      notify(e.message || 'فشل تحميل البيانات', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const openDeptModal = (item?: any) => {
    setDName(item?.name || '');
    setDeptModal({ open: true, item });
  };

  const saveDept = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (deptModal.item) {
        await apiFetch(`/api/departments/${deptModal.item.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: dName }),
        });
        notify('تم تحديث القسم بنجاح', 'success');
      } else {
        await apiFetch('/api/departments', {
          method: 'POST',
          body: JSON.stringify({ name: dName }),
        });
        notify('تمت إضافة القسم بنجاح', 'success');
      }
      setDeptModal({ open: false });
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const openSecModal = (item?: any) => {
    setSDeptId(item ? String(item.dept_id) : deptScope ? String(deptScope) : String(departments[0]?.id || ''));
    setSName(item?.name || '');
    setSecModal({ open: true, item });
  };

  const saveSec = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (secModal.item) {
        await apiFetch(`/api/sections/${secModal.item.id}`, {
          method: 'PUT',
          body: JSON.stringify({ dept_id: Number(sDeptId), name: sName }),
        });
        notify('تم تحديث الشعبة بنجاح', 'success');
      } else {
        await apiFetch('/api/sections', {
          method: 'POST',
          body: JSON.stringify({ dept_id: Number(sDeptId), name: sName }),
        });
        notify('تمت إضافة الشعبة بنجاح', 'success');
      }
      setSecModal({ open: false });
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const openStatusModal = (item?: any) => {
    setStName(item?.name || '');
    setStRule(item?.pay_rule || 'monthly');
    setStatusModal({ open: true, item });
  };

  const saveStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (statusModal.item) {
        await apiFetch(`/api/statuses/${statusModal.item.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: stName, pay_rule: stRule }),
        });
        notify('تم تحديث صفة العمل', 'success');
      } else {
        await apiFetch('/api/statuses', {
          method: 'POST',
          body: JSON.stringify({ name: stName, pay_rule: stRule }),
        });
        notify('تمت إضافة صفة العمل', 'success');
      }
      setStatusModal({ open: false });
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const executeDelete = async () => {
    if (!confirmDel) return;
    try {
      const path =
        confirmDel.type === 'dept'
          ? `/api/departments/${confirmDel.id}`
          : confirmDel.type === 'sec'
          ? `/api/sections/${confirmDel.id}`
          : `/api/statuses/${confirmDel.id}`;
      await apiFetch(path, { method: 'DELETE' });
      notify('تم الحذف بنجاح', 'success');
      setConfirmDel(null);
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const payLabel = (r: string) =>
    r === 'daily' ? 'أجر يومي' : r === 'hourly' ? 'أجر بالساعة' : 'راتب شهري';

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('depts')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
              tab === 'depts'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Building2 className="w-4 h-4" />
            الأقسام ({departments.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('sections')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
              tab === 'sections'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Layers className="w-4 h-4" />
            الشعب ({sections.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('statuses')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
              tab === 'statuses'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Briefcase className="w-4 h-4" />
            صفات العمل ({statuses.length})
          </button>
        </div>

        {canAdd && (
          <button
            type="button"
            onClick={() => {
              if (tab === 'depts') openDeptModal();
              else if (tab === 'sections') openSecModal();
              else openStatusModal();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {tab === 'depts' ? 'إضافة قسم' : tab === 'sections' ? 'إضافة شعبة' : 'إضافة صفة عمل'}
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {loading ? (
          <TableSkeleton rows={5} cols={tab === 'depts' ? 3 : 4} />
        ) : tab === 'depts' ? (
          departments.length === 0 ? (
            <EmptyState icon={Building2} title="لا توجد أقسام" description="أضف أقسام المؤسسة لتنظيم الموظفين وتطبيق صلاحيات الإشراف." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 text-right font-semibold">اسم القسم</th>
                    <th className="py-3 px-4 text-right font-semibold">عدد الموظفين</th>
                    <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {departments.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-bold text-slate-900 dark:text-slate-100">{d.name}</td>
                      <td className="py-3 px-4 font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400">{d.emp_count || 0}</td>
                      <td className="py-3 px-4 text-left">
                        <div className="inline-flex items-center gap-1.5">
                          {canEdit && (
                            <button type="button" onClick={() => openDeptModal(d)} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="تعديل">
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && !deptScope && (
                            <button type="button" onClick={() => setConfirmDel({ type: 'dept', id: d.id, name: d.name })} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30" aria-label="حذف">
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
        ) : tab === 'sections' ? (
          sections.length === 0 ? (
            <EmptyState icon={Layers} title="لا توجد شعب" description="أنشئ شعباً فرعية تابعة للأقسام لفرز التقارير بدقة." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 text-right font-semibold">القسم الأب</th>
                    <th className="py-3 px-4 text-right font-semibold">اسم الشعبة</th>
                    <th className="py-3 px-4 text-right font-semibold">الموظفون</th>
                    <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {sections.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{s.dept_name}</td>
                      <td className="py-3 px-4 font-bold text-slate-900 dark:text-slate-100">{s.name}</td>
                      <td className="py-3 px-4 font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400">{s.emp_count || 0}</td>
                      <td className="py-3 px-4 text-left">
                        <div className="inline-flex items-center gap-1.5">
                          {canEdit && (
                            <button type="button" onClick={() => openSecModal(s)} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="تعديل">
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button type="button" onClick={() => setConfirmDel({ type: 'sec', id: s.id, name: s.name })} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30" aria-label="حذف">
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
        ) : statuses.length === 0 ? (
          <EmptyState icon={Briefcase} title="لا توجد صفات عمل" description="أضف صفات العمل مثل موظف رسمي، عقد، أجر يومي." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4 text-right font-semibold">الصفة الوظيفية</th>
                  <th className="py-3 px-4 text-right font-semibold">قاعدة الاحتساب الافتراضية</th>
                  <th className="py-3 px-4 text-right font-semibold">الموظفون</th>
                  <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {statuses.map((st) => (
                  <tr key={st.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-slate-100">{st.name}</td>
                    <td className="py-3 px-4 text-xs font-semibold text-slate-600 dark:text-slate-300">{payLabel(st.pay_rule)}</td>
                    <td className="py-3 px-4 font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400">{st.emp_count || 0}</td>
                    <td className="py-3 px-4 text-left">
                      <div className="inline-flex items-center gap-1.5">
                        {canEdit && (
                          <button type="button" onClick={() => openStatusModal(st)} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="تعديل">
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button type="button" onClick={() => setConfirmDel({ type: 'status', id: st.id, name: st.name })} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30" aria-label="حذف">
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

      {/* Department Modal */}
      <Modal open={deptModal.open} title={deptModal.item ? 'تعديل القسم' : 'إضافة قسم جديد'} onClose={() => setDeptModal({ open: false })}>
        <form onSubmit={saveDept} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">اسم القسم</label>
            <input type="text" value={dName} onChange={(e) => setDName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="مثال: الشؤون الإدارية" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDeptModal({ open: false })} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ</button>
          </div>
        </form>
      </Modal>

      {/* Section Modal */}
      <Modal open={secModal.open} title={secModal.item ? 'تعديل الشعبة' : 'إضافة شعبة جديدة'} onClose={() => setSecModal({ open: false })}>
        <form onSubmit={saveSec} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">القسم التابع له</label>
            <select value={sDeptId} onChange={(e) => setSDeptId(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="">— اختر القسم —</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">اسم الشعبة</label>
            <input type="text" value={sName} onChange={(e) => setSName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="مثال: شعبة المتابعة" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSecModal({ open: false })} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ</button>
          </div>
        </form>
      </Modal>

      {/* Status Modal */}
      <Modal open={statusModal.open} title={statusModal.item ? 'تعديل صفة العمل' : 'إضافة صفة عمل'} onClose={() => setStatusModal({ open: false })}>
        <form onSubmit={saveStatus} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">اسم الصفة</label>
            <input type="text" value={stName} onChange={(e) => setStName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">قاعدة الأجر</label>
            <select value={stRule} onChange={(e) => setStRule(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="monthly">راتب شهري</option>
              <option value="daily">أجر يومي</option>
              <option value="hourly">أجر بالساعة</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setStatusModal({ open: false })} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDel)}
        title="تأكيد الحذف"
        message={`هل تريد حذف "${confirmDel?.name || ''}" نهائياً؟`}
        danger
        onCancel={() => setConfirmDel(null)}
        onConfirm={executeDelete}
      />
    </div>
  );
}
