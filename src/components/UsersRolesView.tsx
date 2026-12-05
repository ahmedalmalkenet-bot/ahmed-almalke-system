import React, { useCallback, useEffect, useState } from 'react';
import { History, KeyRound, Pencil, Plus, Shield, Trash2, Users } from 'lucide-react';
import { apiFetch } from '../api/client';
import { SYSTEM_MODULES, type PermissionAction } from '../types';
import { ConfirmDialog, EmptyState, Modal, TableSkeleton } from './UiPrimitives';

interface Props {
  initialTab: 'users' | 'roles';
  canAddUser: boolean;
  canEditUser: boolean;
  canDeleteUser: boolean;
  canEditRoles: boolean;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const ACTIONS: Array<{ key: PermissionAction; label: string }> = [
  { key: 'view', label: 'عرض' },
  { key: 'add', label: 'إضافة' },
  { key: 'edit', label: 'تعديل' },
  { key: 'delete', label: 'حذف' },
  { key: 'export', label: 'تصدير' },
];

export function UsersRolesView({
  initialTab,
  canAddUser,
  canEditUser,
  canDeleteUser,
  canEditRoles,
  notify,
}: Props) {
  const [tab, setTab] = useState<'users' | 'roles' | 'logs'>(initialTab === 'roles' ? 'roles' : 'users');
  const [loading, setLoading] = useState(true);

  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [depts, setDepts] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [logFilter, setLogFilter] = useState('ALL');

  const [userModal, setUserModal] = useState<{ open: boolean; item?: any }>({ open: false });
  const [uUsername, setUUsername] = useState('');
  const [uFullName, setUFullName] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRole, setURole] = useState('Admin');
  const [uDeptId, setUDeptId] = useState('');
  const [uActive, setUActive] = useState(true);

  const [roleModal, setRoleModal] = useState<{ open: boolean; item?: any }>({ open: false });
  const [rName, setRName] = useState('');
  const [rDesc, setRDesc] = useState('');
  const [rPerms, setRPerms] = useState<Record<string, Record<string, number>>>({});

  const [delTarget, setDelTarget] = useState<{ type: 'user' | 'role'; id: number; name: string } | null>(null);

  useEffect(() => {
    if (initialTab === 'roles') setTab('roles');
    else if (tab === 'roles') setTab('users');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, rRes, dRes, lRes] = await Promise.all([
        apiFetch('/api/users').catch(() => []),
        apiFetch('/api/roles').catch(() => []),
        apiFetch('/api/departments').catch(() => ({ departments: [] })),
        apiFetch(`/api/logs?type=${logFilter}`).catch(() => ({ logs: [], sessions: [] })),
      ]);
      setUsers(uRes || []);
      setRoles(rRes || []);
      setDepts(dRes.departments || []);
      setLogs(lRes.logs || []);
      setSessions(lRes.sessions || []);
    } finally {
      setLoading(false);
    }
  }, [logFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const openUserModal = (item?: any) => {
    setUUsername(item?.username || '');
    setUFullName(item?.full_name || '');
    setUPassword('');
    setURole(item?.role || roles[0]?.name || 'Admin');
    setUDeptId(item?.dept_id ? String(item.dept_id) : '');
    setUActive(item ? Boolean(item.is_active) : true);
    setUserModal({ open: true, item });
  };

  const saveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      username: uUsername,
      full_name: uFullName,
      password: uPassword || undefined,
      role: uRole,
      dept_id: uDeptId ? Number(uDeptId) : null,
      is_active: uActive,
      can_add: true,
      can_edit: true,
      can_delete: true,
    };
    try {
      if (userModal.item) {
        await apiFetch(`/api/users/${userModal.item.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        notify('تم تحديث حساب المستخدم', 'success');
      } else {
        await apiFetch('/api/users', { method: 'POST', body: JSON.stringify(payload) });
        notify('تم إنشاء حساب المستخدم', 'success');
      }
      setUserModal({ open: false });
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const openRoleModal = (item?: any) => {
    setRName(item?.name || '');
    setRDesc(item?.description || '');
    let parsed: Record<string, Record<string, number>> = {};
    try {
      parsed = item?.perms ? JSON.parse(item.perms) : {};
    } catch {
      parsed = {};
    }
    setRPerms(parsed);
    setRoleModal({ open: true, item });
  };

  const togglePerm = (mod: string, act: string) => {
    setRPerms((prev) => {
      const m = { ...(prev[mod] || {}) };
      m[act] = m[act] ? 0 : 1;
      return { ...prev, [mod]: m };
    });
  };

  const saveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (roleModal.item) {
        await apiFetch(`/api/roles/${roleModal.item.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: rName, description: rDesc, perms: rPerms }),
        });
        notify('تم تحديث الدور والصلاحيات', 'success');
      } else {
        await apiFetch('/api/roles', {
          method: 'POST',
          body: JSON.stringify({ name: rName, description: rDesc, perms: rPerms }),
        });
        notify('تم إنشاء الدور الجديد', 'success');
      }
      setRoleModal({ open: false });
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const executeDelete = async () => {
    if (!delTarget) return;
    try {
      await apiFetch(delTarget.type === 'user' ? `/api/users/${delTarget.id}` : `/api/roles/${delTarget.id}`, {
        method: 'DELETE',
      });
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
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setTab('users')} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border ${tab === 'users' ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>
            <Users className="w-4 h-4" />
            المستخدمون ({users.length})
          </button>
          <button type="button" onClick={() => setTab('roles')} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border ${tab === 'roles' ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>
            <Shield className="w-4 h-4" />
            الأدوار والصلاحيات ({roles.length})
          </button>
          <button type="button" onClick={() => setTab('logs')} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border ${tab === 'logs' ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>
            <History className="w-4 h-4" />
            سجل العمليات والجلسات
          </button>
        </div>

        {tab === 'users' && canAddUser && (
          <button type="button" onClick={() => openUserModal()} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white">
            <Plus className="w-4 h-4" />
            مستخدم جديد
          </button>
        )}
        {tab === 'roles' && canEditRoles && (
          <button type="button" onClick={() => openRoleModal()} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white">
            <Plus className="w-4 h-4" />
            دور جديد
          </button>
        )}
      </div>

      {tab === 'users' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          {loading ? (
            <TableSkeleton rows={4} cols={5} />
          ) : users.length === 0 ? (
            <EmptyState icon={Users} title="لا يوجد مستخدمون" description="أضف حسابات المشرفين مع ربط كل مشرف بقسمه إن لزم الأمر." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 text-right font-semibold">اسم المستخدم</th>
                    <th className="py-3 px-4 text-right font-semibold">الاسم الكامل</th>
                    <th className="py-3 px-4 text-right font-semibold">الدور</th>
                    <th className="py-3 px-4 text-right font-semibold">نطاق القسم</th>
                    <th className="py-3 px-4 text-right font-semibold">الحالة / آخر دخول</th>
                    <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 px-4 font-mono font-bold text-xs">{u.username}</td>
                      <td className="py-3 px-4 font-bold">{u.full_name}</td>
                      <td className="py-3 px-4 text-xs font-semibold text-blue-600 dark:text-blue-400">{u.role}</td>
                      <td className="py-3 px-4 text-xs">{u.dept_name || 'كافة الأقسام'}</td>
                      <td className="py-3 px-4 text-xs">
                        <span className={`px-2 py-0.5 rounded-md border font-semibold ${u.is_active ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                          {u.is_active ? 'مفعل' : 'معطل'}
                        </span>
                        {u.last_login && <div className="font-mono text-[10px] text-slate-400 mt-0.5">{u.last_login}</div>}
                      </td>
                      <td className="py-3 px-4 text-left">
                        <div className="inline-flex items-center gap-1.5">
                          {canEditUser && (
                            <button type="button" onClick={() => openUserModal(u)} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="تعديل">
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDeleteUser && (
                            <button type="button" onClick={() => setDelTarget({ type: 'user', id: u.id, name: u.username })} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30" aria-label="حذف">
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
      )}

      {tab === 'roles' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {roles.map((r) => (
            <div key={r.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between">
                  <div className="font-bold text-sm">{r.name}</div>
                  <span className="font-mono text-xs text-slate-500">{r.user_count || 0} مستخدم</span>
                </div>
                <p className="text-xs text-slate-500 mt-1">{r.description || '—'}</p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                {canEditRoles && (
                  <button type="button" onClick={() => openRoleModal(r)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800">
                    <KeyRound className="w-3.5 h-3.5" />
                    تعديل مصفوفة الصلاحيات
                  </button>
                )}
                {!r.is_admin && canEditRoles && (
                  <button type="button" onClick={() => setDelTarget({ type: 'role', id: r.id, name: r.name })} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50" aria-label="حذف">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'logs' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-500">تصفية العمليات:</span>
            {['ALL', 'AUTH', 'INSERT', 'UPDATE', 'DELETE'].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setLogFilter(t)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold ${logFilter === t ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">سجل العمليات التفصيلي</div>
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2 px-3 text-right">النوع</th>
                      <th className="py-2 px-3 text-right">القسم</th>
                      <th className="py-2 px-3 text-right">التفاصيل</th>
                      <th className="py-2 px-3 text-right">المستخدم</th>
                      <th className="py-2 px-3 text-right">الوقت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {logs.map((l) => (
                      <tr key={l.id}>
                        <td className="py-2 px-3 font-mono font-bold">{l.op_type}</td>
                        <td className="py-2 px-3">{l.module}</td>
                        <td className="py-2 px-3">{l.details}</td>
                        <td className="py-2 px-3 font-mono">{l.username}</td>
                        <td className="py-2 px-3 font-mono text-slate-500 whitespace-nowrap">{l.timestamp || l.op_time || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">آخر جلسات الدخول</div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto">
                {sessions.map((s) => (
                  <div key={s.id} className="p-3 text-xs">
                    <div className="flex justify-between font-bold">
                      <span>{s.full_name || s.username}</span>
                      <span className="font-mono text-blue-600">{s.username}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 mt-1">دخول: {s.login_at}</div>
                    {s.logout_at && <div className="font-mono text-[11px] text-slate-400">خروج: {s.logout_at}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* User Modal */}
      <Modal open={userModal.open} title={userModal.item ? 'تعديل مستخدم' : 'إضافة مستخدم نظام'} onClose={() => setUserModal({ open: false })}>
        <form onSubmit={saveUser} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">اسم المستخدم</label>
              <input type="text" value={uUsername} onChange={(e) => setUUsername(e.target.value)} required className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" dir="ltr" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الاسم الكامل</label>
              <input type="text" value={uFullName} onChange={(e) => setUFullName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              {userModal.item ? 'كلمة مرور جديدة (اتركها فارغة للإبقاء على الحالية)' : 'كلمة المرور (6 أحرف فأكثر)'}
            </label>
            <input type="password" value={uPassword} onChange={(e) => setUPassword(e.target.value)} required={!userModal.item} minLength={6} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">الدور الوظيفي</label>
              <select value={uRole} onChange={(e) => setURole(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                {roles.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">تقييد بقسم محدد (لمشرفي الأقسام)</label>
              <select value={uDeptId} onChange={(e) => setUDeptId(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                <option value="">كافة الأقسام (صلاحية شاملة)</option>
                {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input type="checkbox" checked={uActive} onChange={(e) => setUActive(e.target.checked)} className="rounded" />
            الحساب مفعل ويمكنه تسجيل الدخول
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setUserModal({ open: false })} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ</button>
          </div>
        </form>
      </Modal>

      {/* Role Matrix Modal */}
      <Modal open={roleModal.open} title={roleModal.item ? `تعديل صلاحيات: ${roleModal.item.name}` : 'دور وظيفي جديد'} onClose={() => setRoleModal({ open: false })} maxWidth="max-w-3xl">
        <form onSubmit={saveRole} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">اسم الدور</label>
              <input type="text" value={rName} onChange={(e) => setRName(e.target.value)} required disabled={Boolean(roleModal.item?.is_admin)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الوصف</label>
              <input type="text" value={rDesc} onChange={(e) => setRDesc(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
          </div>

          {!roleModal.item?.is_admin ? (
            <div className="overflow-x-auto max-h-80 border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="py-2.5 px-3 text-right">الوحدة / الشاشة</th>
                    {ACTIONS.map((a) => (
                      <th key={a.key} className="py-2.5 px-2 text-center">{a.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {SYSTEM_MODULES.map((m) => (
                    <tr key={m.key}>
                      <td className="py-2 px-3 font-semibold">{m.label}</td>
                      {ACTIONS.map((a) => (
                        <td key={a.key} className="py-2 px-2 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(rPerms?.[m.key]?.[a.key])}
                            onChange={() => togglePerm(m.key, a.key)}
                            className="rounded cursor-pointer"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 text-xs text-blue-700 dark:text-blue-300 font-semibold">
              دور مدير النظام يمتلك كافة الصلاحيات بشكل تلقائي غير قابل للتقييد.
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRoleModal({ open: false })} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ الصلاحيات</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(delTarget)}
        title="تأكيد الحذف"
        message={`هل تريد حذف "${delTarget?.name || ''}" نهائياً؟`}
        danger
        onCancel={() => setDelTarget(null)}
        onConfirm={executeDelete}
      />
    </div>
  );
}
