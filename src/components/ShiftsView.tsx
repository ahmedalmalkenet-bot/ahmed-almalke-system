import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Plus, Pencil, Trash2, CalendarRange, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api/client';
import { addDaysStr, DAY_NAMES_AR, rotWorking, shiftSlots, ymd } from '../shared/attendanceMath';
import { ConfirmDialog, EmptyState, Modal, TableSkeleton } from './UiPrimitives';

interface Props {
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function ShiftsView({ canAdd, canEdit, canDelete, notify }: Props) {
  const [shifts, setShifts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [delTarget, setDelTarget] = useState<any>(null);

  const [name, setName] = useState('');
  const [shiftType, setShiftType] = useState<'Normal' | 'Overnight'>('Normal');
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('16:00');
  const [graceMins, setGraceMins] = useState(15);
  const [otAfterMins, setOtAfterMins] = useState(30);
  const [workingDays, setWorkingDays] = useState<number[]>([0, 1, 2, 3, 4]);
  const [isRotating, setIsRotating] = useState(false);
  const [rotOn, setRotOn] = useState(2);
  const [rotOff, setRotOff] = useState(2);
  const [rotTeams, setRotTeams] = useState(4);
  const [rotAnchor, setRotAnchor] = useState(ymd(new Date()));
  const [rotAbsentDays, setRotAbsentDays] = useState(4);
  const [rotTol, setRotTol] = useState(30);
  const [applyHolidays, setApplyHolidays] = useState(true);
  const [punchBefore, setPunchBefore] = useState(30);
  const [missPolicy, setMissPolicy] = useState('flag');
  const [slotsText, setSlotsText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setShifts(await apiFetch('/api/shifts'));
    } catch (e: any) {
      notify(e.message || 'فشل تحميل الورديات', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const openModal = (sh?: any) => {
    setEditing(sh || null);
    setName(sh?.name || '');
    setShiftType(sh?.shift_type === 'Overnight' ? 'Overnight' : 'Normal');
    setStartTime((sh?.start_time || '08:00').slice(0, 5));
    setEndTime((sh?.end_time || '16:00').slice(0, 5));
    setGraceMins(Number(sh?.grace_mins ?? 15));
    setOtAfterMins(Number(sh?.ot_after_mins ?? 30));
    setWorkingDays(Array.isArray(sh?.workingDays) ? sh.workingDays : [0, 1, 2, 3, 4]);
    setIsRotating(Boolean(sh?.is_rotating));
    setRotOn(Number(sh?.rot_on || 2));
    setRotOff(Number(sh?.rot_off || 2));
    setRotTeams(Number(sh?.rot_teams || 4));
    setRotAnchor(sh?.rot_anchor || ymd(new Date()));
    setRotAbsentDays(Number(sh?.rot_absent_days || 4));
    setRotTol(Number(sh?.rot_tol ?? 30));
    setApplyHolidays(sh ? sh.apply_holidays !== 0 : true);
    setPunchBefore(Number(sh?.punch_before ?? 30));
    setMissPolicy(sh?.miss_policy || 'flag');
    setSlotsText(sh ? shiftSlots(sh).join(', ') : '');
    setModalOpen(true);
  };

  const toggleDay = (d: number) => {
    setWorkingDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const rot_cps = slotsText
      .split(/[,،\s]+/)
      .map((s) => s.trim())
      .filter((s) => /^\d{1,2}:\d{2}$/.test(s))
      .map((s) => (s.length === 4 ? `0${s}` : s));

    const payload = {
      name,
      shift_type: shiftType,
      start_time: startTime,
      end_time: endTime,
      grace_mins: graceMins,
      ot_after_mins: otAfterMins,
      is_rotating: isRotating,
      rot_on: rotOn,
      rot_off: rotOff,
      rot_teams: rotTeams,
      rot_anchor: rotAnchor,
      rot_absent_days: rotAbsentDays,
      rot_tol: rotTol,
      rot_cps,
      apply_holidays: applyHolidays,
      punch_before: punchBefore,
      miss_policy: missPolicy,
      workingDays,
    };

    try {
      if (editing) {
        await apiFetch(`/api/shifts/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        notify('تم تحديث الوردية بنجاح', 'success');
      } else {
        await apiFetch('/api/shifts', { method: 'POST', body: JSON.stringify(payload) });
        notify('تمت إضافة الوردية بنجاح', 'success');
      }
      setModalOpen(false);
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDelete = async () => {
    if (!delTarget) return;
    try {
      await apiFetch(`/api/shifts/${delTarget.id}`, { method: 'DELETE' });
      notify('تم حذف الوردية', 'success');
      setDelTarget(null);
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const today = ymd(new Date());
  const previewDates = Array.from({ length: 14 }, (_, i) => addDaysStr(today, i));
  const previewShiftObj = {
    rot_on: rotOn,
    rot_off: rotOff,
    rot_teams: rotTeams,
    rot_anchor: rotAnchor,
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">إدارة أوقات الدوام والورديات والمناوبات</h3>
          <p className="text-xs text-slate-500 mt-0.5">دعم الدوام الصباحي والليلي (Overnight) ونظام الخفارات الدورية بالوجبات مع نقاط البصمة الإلزامية.</p>
        </div>
        {canAdd && (
          <button
            type="button"
            onClick={() => openModal()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            وردية جديدة
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {loading ? (
          <TableSkeleton rows={4} cols={6} />
        ) : shifts.length === 0 ? (
          <EmptyState icon={Clock} title="لا توجد ورديات معرفة" description="أضف وردية الدوام الرئيسية أو نظام المناوبة الدورية." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4 text-right font-semibold">اسم الوردية</th>
                  <th className="py-3 px-4 text-right font-semibold">النوع</th>
                  <th className="py-3 px-4 text-right font-semibold">وقت الدوام</th>
                  <th className="py-3 px-4 text-right font-semibold">السماح / الإضافي</th>
                  <th className="py-3 px-4 text-right font-semibold">أيام العمل / الخفارة</th>
                  <th className="py-3 px-4 text-right font-semibold">الموظفون</th>
                  <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {shifts.map((s) => {
                  const slots = shiftSlots(s);
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900 dark:text-slate-100">{s.name}</div>
                        {slots.length > 0 && (
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            بصمات مطلوبة ({slots.length}): {slots.join(' • ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {s.is_rotating ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-900 font-semibold">
                            <RefreshCw className="w-3 h-3" />
                            خفارة {s.rot_on}/{s.rot_off} ({s.rot_teams} وجبات)
                          </span>
                        ) : s.shift_type === 'Overnight' ? (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-900 font-semibold">
                            ليلي ممتد
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-semibold">
                            اعتـيادي
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs">
                        {String(s.start_time).slice(0, 5)} ← {String(s.end_time).slice(0, 5)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                        تأخير: {s.grace_mins}د | OT: {s.ot_after_mins}د
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                        {s.is_rotating
                          ? `مرجع: ${s.rot_anchor || '-'}`
                          : (s.workingDays || []).map((d: number) => DAY_NAMES_AR[d]).join('، ')}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums font-bold text-blue-600 dark:text-blue-400">
                        {s.emp_count || 0}
                      </td>
                      <td className="py-3 px-4 text-left">
                        <div className="inline-flex items-center gap-1.5">
                          {canEdit && (
                            <button type="button" onClick={() => openModal(s)} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="تعديل">
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button type="button" onClick={() => setDelTarget(s)} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30" aria-label="حذف">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={modalOpen} title={editing ? `تعديل الوردية: ${editing.name}` : 'إضافة وردية دوام جديدة'} onClose={() => setModalOpen(false)} maxWidth="max-w-3xl">
        <form onSubmit={save} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">اسم الوردية</label>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="الدوام الصباحي الرسمي" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">طبيعة التوقيت</label>
              <select value={shiftType} onChange={(e) => setShiftType(e.target.value as any)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                <option value="Normal">عادي (نفس اليوم)</option>
                <option value="Overnight">ليلي ممتد لليوم التالي</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">بداية الدوام</label>
              <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">نهاية الدوام</label>
              <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} required className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">فترة السماح (دقيقة)</label>
              <input type="number" min={0} value={graceMins} onChange={(e) => setGraceMins(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">بدء الإضافي بعد (د)</label>
              <input type="number" min={0} value={otAfterMins} onChange={(e) => setOtAfterMins(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
          </div>

          {/* Punch verification & slots */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">نقاط البصمة الإلزامية وسياسة البصمة الناقصة</div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={applyHolidays} onChange={(e) => setApplyHolidays(e.target.checked)} className="rounded" />
                احتساب العطل الرسمية كإجازة مدفوعة
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">ساعات البصمات المطلوبة (مثال: 08:00, 12:00, 16:00)</label>
                <input type="text" value={slotsText} onChange={(e) => setSlotsText(e.target.value)} className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="08:00, 16:00" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">السماح قبل الموعد (د)</label>
                <input type="number" min={0} value={punchBefore} onChange={(e) => setPunchBefore(Number(e.target.value))} className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">عند نقص بصمة الخروج</label>
                <select value={missPolicy} onChange={(e) => setMissPolicy(e.target.value)} className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                  <option value="flag">تنبيه (بصمة ناقصة)</option>
                  <option value="absent">يُحتسب غياباً</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">تسامح مطابقة الـ Slots (دقيقة)</label>
                <input type="number" min={5} value={rotTol} onChange={(e) => setRotTol(Number(e.target.value))} className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input id="isRotChk" type="checkbox" checked={isRotating} onChange={(e) => setIsRotating(e.target.checked)} className="rounded" />
            <label htmlFor="isRotChk" className="text-sm font-bold text-slate-800 dark:text-slate-100 cursor-pointer">
              تفعيل نظام المناوبة الدورية / الخفارات (Rotating Duty)
            </label>
          </div>

          {!isRotating ? (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">أيام العمل الأسبوعية</label>
              <div className="flex flex-wrap gap-2">
                {DAY_NAMES_AR.map((dName, idx) => {
                  const active = workingDays.includes(idx);
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => toggleDay(idx)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                        active
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {dName}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl border border-violet-200 dark:border-violet-900 bg-violet-50/40 dark:bg-violet-950/20 space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">أيام عمل</label>
                  <input type="number" min={1} value={rotOn} onChange={(e) => setRotOn(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">أيام راحة</label>
                  <input type="number" min={1} value={rotOff} onChange={(e) => setRotOff(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">عدد الوجبات</label>
                  <input type="number" min={1} max={12} value={rotTeams} onChange={(e) => setRotTeams(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">معامل يوم الغياب</label>
                  <input type="number" min={1} value={rotAbsentDays} onChange={(e) => setRotAbsentDays(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">تاريخ بداية وجبة 1</label>
                  <input type="date" value={rotAnchor} onChange={(e) => setRotAnchor(e.target.value)} className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                </div>
              </div>

              <div>
                <div className="text-[11px] font-bold text-violet-700 dark:text-violet-300 mb-1.5 flex items-center gap-1.5">
                  <CalendarRange className="w-3.5 h-3.5" />
                  معاينة جدول الخفارات للأيام الـ 14 القادمة:
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                  <table className="w-full text-[11px] text-center font-mono">
                    <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="py-1.5 px-2 text-right font-sans">الوجبة</th>
                        {previewDates.map((d) => (
                          <th key={d} className="py-1.5 px-1.5">{d.slice(8)}/{d.slice(5, 7)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {Array.from({ length: Math.min(rotTeams, 8) }, (_, idx) => idx + 1).map((t) => (
                        <tr key={t}>
                          <td className="py-1 px-2 text-right font-sans font-semibold">وجبة {t}</td>
                          {previewDates.map((d) => {
                            const onDuty = rotWorking(t, previewShiftObj, d);
                            return (
                              <td key={d} className={`py-1 px-1 ${onDuty ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-bold' : 'text-slate-400'}`}>
                                {onDuty ? '✓' : '—'}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-5 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ الوردية</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(delTarget)}
        title="حذف الوردية"
        message={`هل تريد حذف الوردية "${delTarget?.name || ''}"؟ سيتم فك ارتباط الموظفين بهذه الوردية.`}
        danger
        onCancel={() => setDelTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
