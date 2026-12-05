import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, Megaphone, Pin, Plus, StickyNote, Trash2 } from 'lucide-react';
import { apiFetch } from '../api/client';
import { ConfirmDialog, EmptyState, Modal, TableSkeleton } from './UiPrimitives';

interface Props {
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  isAdmin: boolean;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  onRefreshBadges: () => void;
}

const NOTE_COLORS: Record<string, string> = {
  yellow: 'bg-amber-50 border-amber-200 dark:bg-amber-950/30 dark:border-amber-900',
  blue: 'bg-sky-50 border-sky-200 dark:bg-sky-950/30 dark:border-sky-900',
  green: 'bg-emerald-50 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-900',
  rose: 'bg-rose-50 border-rose-200 dark:bg-rose-950/30 dark:border-rose-900',
};

export function NotificationsView({ canAdd, canEdit, canDelete, isAdmin, notify, onRefreshBadges }: Props) {
  const [loading, setLoading] = useState(true);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [notes, setNotes] = useState<any[]>([]);
  const [depts, setDepts] = useState<any[]>([]);

  const [noteModal, setNoteModal] = useState<{ open: boolean; item?: any }>({ open: false });
  const [nTitle, setNTitle] = useState('');
  const [nBody, setNBody] = useState('');
  const [nColor, setNColor] = useState('yellow');
  const [nPinned, setNPinned] = useState(false);

  const [annModal, setAnnModal] = useState(false);
  const [aTitle, setATitle] = useState('');
  const [aBody, setABody] = useState('');
  const [aLevel, setALevel] = useState('info');
  const [aDept, setADept] = useState('');

  const [delNote, setDelNote] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, dRes] = await Promise.all([
        apiFetch('/api/notifications'),
        apiFetch('/api/departments').catch(() => ({ departments: [] })),
      ]);
      setNotifications(res.notifications || []);
      setNotes(res.notes || []);
      setDepts(dRes.departments || []);
    } catch (e: any) {
      notify(e.message || 'تعذر تحميل التنبيهات', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const markAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      notify('تم تحديد جميع الإشعارات كمقروءة', 'success');
      load();
      onRefreshBadges();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const markOneRead = async (id: number) => {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
      load();
      onRefreshBadges();
    } catch {
      // ignore
    }
  };

  const openNoteModal = (item?: any) => {
    setNTitle(item?.title || '');
    setNBody(item?.body || '');
    setNColor(item?.color || 'yellow');
    setNPinned(Boolean(item?.pinned));
    setNoteModal({ open: true, item });
  };

  const saveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = { title: nTitle, body: nBody, color: nColor, pinned: nPinned };
    try {
      if (noteModal.item) {
        await apiFetch(`/api/notes/${noteModal.item.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        notify('تم تحديث الملاحظة', 'success');
      } else {
        await apiFetch('/api/notes', { method: 'POST', body: JSON.stringify(payload) });
        notify('تم حفظ الملاحظة', 'success');
      }
      setNoteModal({ open: false });
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const removeNote = async () => {
    if (!delNote) return;
    try {
      await apiFetch(`/api/notes/${delNote.id}`, { method: 'DELETE' });
      notify('تم حذف الملاحظة', 'success');
      setDelNote(null);
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const sendAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/notifications/announce', {
        method: 'POST',
        body: JSON.stringify({
          title: aTitle,
          body: aBody,
          level: aLevel,
          for_dept: aDept ? Number(aDept) : 0,
        }),
      });
      notify('تم إرسال التعميم الإداري بنجاح', 'success');
      setAnnModal(false);
      setATitle('');
      setABody('');
      load();
      onRefreshBadges();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Notifications & Announcements Column */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Bell className="w-4 h-4 text-blue-600" />
            مركز التنبيهات والتعميمات ({notifications.filter((n) => !n.is_read).length} غير مقروء)
          </div>
          <div className="flex items-center gap-2">
            {canAdd && isAdmin && (
              <button type="button" onClick={() => setAnnModal(true)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold">
                <Megaphone className="w-3.5 h-3.5" />
                تعميم إداري
              </button>
            )}
            <button type="button" onClick={markAllRead} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800">
              <CheckCheck className="w-3.5 h-3.5" />
              قراءة الكل
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[600px] overflow-y-auto">
          {loading ? (
            <TableSkeleton rows={4} cols={2} />
          ) : notifications.length === 0 ? (
            <EmptyState icon={Bell} title="لا توجد إشعارات" description="ستظهر هنا تنبيهات طلبات الإجازات والتعميمات الإدارية." />
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                onClick={() => !n.is_read && markOneRead(n.id)}
                className={`p-4 cursor-pointer transition ${!n.is_read ? 'bg-blue-50/40 dark:bg-blue-950/20' : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm text-slate-900 dark:text-slate-100">{n.title}</span>
                  <span className="font-mono text-[11px] text-slate-400">{n.created_at}</span>
                </div>
                {n.body && <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{n.body}</p>}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Sticky Notes Column */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm">
            <StickyNote className="w-4 h-4 text-amber-500" />
            مفكرة المشرف والملاحظات السريعة ({notes.length})
          </div>
          {canAdd && (
            <button type="button" onClick={() => openNoteModal()} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold">
              <Plus className="w-3.5 h-3.5" />
              ملاحظة جديدة
            </button>
          )}
        </div>

        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[600px] overflow-y-auto">
          {notes.length === 0 ? (
            <div className="sm:col-span-2">
              <EmptyState icon={StickyNote} title="لا توجد ملاحظات" description="دوّن الملاحظات الإدارية وتذكيرات المتابعة اليومية." />
            </div>
          ) : (
            notes.map((n) => (
              <div key={n.id} className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 ${NOTE_COLORS[n.color] || NOTE_COLORS.yellow}`}>
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold text-sm text-slate-900 dark:text-slate-100">{n.title || 'ملاحظة'}</div>
                    {n.pinned ? <Pin className="w-3.5 h-3.5 text-amber-600 shrink-0" /> : null}
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 mt-1.5 whitespace-pre-line">{n.body}</p>
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-500 pt-2 border-t border-black/5 dark:border-white/10">
                  <span className="font-mono">{n.created_by}</span>
                  <div className="flex items-center gap-1.5">
                    {canEdit && (
                      <button type="button" onClick={() => openNoteModal(n)} className="hover:underline font-bold">تعديل</button>
                    )}
                    {canDelete && (
                      <button type="button" onClick={() => setDelNote(n)} className="text-rose-600 hover:text-rose-700" aria-label="حذف">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Note Modal */}
      <Modal open={noteModal.open} title={noteModal.item ? 'تعديل الملاحظة' : 'ملاحظة جديدة'} onClose={() => setNoteModal({ open: false })}>
        <form onSubmit={saveNote} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">العنوان (اختياري)</label>
            <input type="text" value={nTitle} onChange={(e) => setNTitle(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">المحتوى</label>
            <textarea rows={4} value={nBody} onChange={(e) => setNBody(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {Object.keys(NOTE_COLORS).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNColor(c)}
                  className={`w-6 h-6 rounded-full border-2 ${nColor === c ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'} ${
                    c === 'yellow' ? 'bg-amber-300' : c === 'blue' ? 'bg-sky-300' : c === 'green' ? 'bg-emerald-300' : 'bg-rose-300'
                  }`}
                />
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" checked={nPinned} onChange={(e) => setNPinned(e.target.checked)} className="rounded" />
              تثبيت بالأعلى
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setNoteModal({ open: false })} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ</button>
          </div>
        </form>
      </Modal>

      {/* Announcement Modal */}
      <Modal open={annModal} title="إرسال تعميم إداري" onClose={() => setAnnModal(false)}>
        <form onSubmit={sendAnnouncement} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">عنوان التعميم</label>
            <input type="text" value={aTitle} onChange={(e) => setATitle(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">نص التعميم</label>
            <textarea rows={3} value={aBody} onChange={(e) => setABody(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">المستوى</label>
              <select value={aLevel} onChange={(e) => setALevel(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                <option value="info">معلومة / تعميم</option>
                <option value="warning">تنبيه مهم</option>
                <option value="success">اعتماد / إنجاز</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">توجيه إلى قسم</label>
              <select value={aDept} onChange={(e) => setADept(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                <option value="">كافة الأقسام</option>
                {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAnnModal(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">نشر التعميم</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(delNote)}
        title="حذف الملاحظة"
        message={`هل تريد حذف الملاحظة "${delNote?.title || ''}"؟`}
        danger
        onCancel={() => setDelNote(null)}
        onConfirm={removeNote}
      />
    </div>
  );
}
