import React, { useCallback, useEffect, useState } from 'react';
import { ImagePlus, Save, Settings as SettingsIcon } from 'lucide-react';
import { apiFetch } from '../api/client';
import { TableSkeleton } from './UiPrimitives';

interface Props {
  canEdit: boolean;
  onSaved: () => void;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function SettingsView({ canEdit, onSaved, notify }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({
    app_name: 'نظام إدارة الحضور والانصراف',
    app_sub: 'TCMS Enterprise',
    org_name: '',
    org_loc: '',
    app_logo: '',
    work_minutes: '480',
    month_days: '30',
    ot_multiplier: '1.5',
    session_hours: '8',
    order_signer: '',
    order_title: 'المدير المسؤول',
    order_cc: 'القسم المعني، الشعبة، الملف الشخصي',
    order_text:
      'استناداً إلى الصلاحيات المخولة وبناءً على طلب رئيس القسم وموافقة الإدارة، تقرر منح الموظف ({name}) المنتسب إلى ({dept} - {section}) إجازة ({type}) لمدة ({days}) يوماً اعتباراً من {from} ولغاية {to}، على أن يباشر عمله بتاريخ {return}. وينفذ هذا الأمر من تاريخ صدوره.',
    hol_url: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<Record<string, string>>('/api/settings');
      setForm((prev) => ({ ...prev, ...data }));
    } catch (e: any) {
      notify(e.message || 'تعذر تحميل الإعدادات', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const onLogoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 400 * 1024) {
      notify('حجم الشعار كبير جداً — يفضل أقل من 400 كيلوبايت', 'warning');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((p) => ({ ...p, app_logo: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/settings', { method: 'POST', body: JSON.stringify(form) });
      notify('تم حفظ إعدادات المؤسسة والنظام بنجاح', 'success');
      onSaved();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
        <TableSkeleton rows={6} cols={2} />
      </div>
    );
  }

  return (
    <form onSubmit={save} className="space-y-5 max-w-4xl">
      {/* Branding */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-3">
          <SettingsIcon className="w-4 h-4 text-blue-600" />
          هوية المؤسسة والشعار
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">اسم النظام في الواجهة</label>
            <input type="text" value={form.app_name} onChange={(e) => setForm((p) => ({ ...p, app_name: e.target.value }))} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">العنوان الفرعي</label>
            <input type="text" value={form.app_sub} onChange={(e) => setForm((p) => ({ ...p, app_sub: e.target.value }))} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">اسم المؤسسة / الدائرة (للمطبوعات)</label>
            <input type="text" value={form.org_name} onChange={(e) => setForm((p) => ({ ...p, org_name: e.target.value }))} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">الموقع / الفرع</label>
            <input type="text" value={form.org_loc} onChange={(e) => setForm((p) => ({ ...p, org_loc: e.target.value }))} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4 pt-1">
          {form.app_logo && <img src={form.app_logo} alt="شعار" className="h-12 w-12 object-contain rounded-lg border border-slate-200 dark:border-slate-700 p-1 bg-white" />}
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
            <ImagePlus className="w-4 h-4" />
            تحديث شعار المؤسسة (PNG / SVG)
            <input type="file" accept="image/png,image/jpeg,image/svg+xml" onChange={onLogoPick} className="hidden" />
          </label>
          {form.app_logo && (
            <button type="button" onClick={() => setForm((p) => ({ ...p, app_logo: '' }))} className="text-xs text-rose-600 hover:underline">
              إزالة الشعار
            </button>
          )}
        </div>
      </div>

      {/* Payroll & Attendance Math */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="font-bold text-sm border-b border-slate-100 dark:border-slate-800 pb-3">ثوابت احتساب الرواتب والجلسات</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">دقائق العمل اليومية</label>
            <input type="number" min={60} value={form.work_minutes} onChange={(e) => setForm((p) => ({ ...p, work_minutes: e.target.value }))} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">أيام الشهر القياسية</label>
            <input type="number" min={20} max={31} value={form.month_days} onChange={(e) => setForm((p) => ({ ...p, month_days: e.target.value }))} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">معامل العمل الإضافي (OT)</label>
            <input type="number" step="0.1" min={1} value={form.ot_multiplier} onChange={(e) => setForm((p) => ({ ...p, ot_multiplier: e.target.value }))} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">مدة جلسة الدخول (ساعات)</label>
            <input type="number" min={1} max={168} value={form.session_hours} onChange={(e) => setForm((p) => ({ ...p, session_hours: e.target.value }))} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
        </div>
      </div>

      {/* Print Template */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="font-bold text-sm border-b border-slate-100 dark:border-slate-800 pb-3">قالب الأمر الإداري للإجازات</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">اسم المخول بالتوقيع</label>
            <input type="text" value={form.order_signer} onChange={(e) => setForm((p) => ({ ...p, order_signer: e.target.value }))} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">الصفة الوظيفية للموقع</label>
            <input type="text" value={form.order_title} onChange={(e) => setForm((p) => ({ ...p, order_title: e.target.value }))} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">نسخة منه إلى (CC)</label>
            <input type="text" value={form.order_cc} onChange={(e) => setForm((p) => ({ ...p, order_cc: e.target.value }))} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">صيغة نص الأمر الإداري (المتغيرات: {'{name} {dept} {section} {type} {days} {from} {to} {return}'})</label>
          <textarea rows={3} value={form.order_text} onChange={(e) => setForm((p) => ({ ...p, order_text: e.target.value }))} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 leading-relaxed" />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">رابط تقويم العطل الرسمية الافتراضي (ICS URL)</label>
          <input type="url" value={form.hol_url} onChange={(e) => setForm((p) => ({ ...p, hol_url: e.target.value }))} className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" dir="ltr" />
        </div>
      </div>

      {canEdit && (
        <div className="flex justify-end">
          <button type="submit" disabled={saving} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60">
            <Save className="w-4 h-4" />
            {saving ? 'جاري الحفظ...' : 'حفظ جميع الإعدادات'}
          </button>
        </div>
      )}
    </form>
  );
}
