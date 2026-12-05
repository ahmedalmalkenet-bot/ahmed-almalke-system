import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit3, Plus, Search, Trash2, Users } from 'lucide-react';
import { apiFetch } from '../api/client';
import type { UserProfile } from '../types';
import { ConfirmDialog, EmptyState, Modal, TableSkeleton } from './UiPrimitives';

interface EmployeeRow {
  id: number;
  enroll_id: string;
  full_name: string;
  dept_id: number | null;
  dept_name: string | null;
  section_id: number | null;
  section_name: string | null;
  status_id: number | null;
  status_name: string | null;
  shift_id: number | null;
  shift_name: string | null;
  is_rot: number;
  rot_team: number;
  pay_type: 'monthly' | 'daily' | 'hourly';
  salary: number;
}

export function EmployeesView({
  user,
  refreshKey,
  onToast,
}: {
  user: UserProfile;
  refreshKey: number;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}) {
  const [emps, setEmps] = useState<EmployeeRow[]>([]);
  const [depts, setDepts] = useState<Array<{ id: number; name: string }>>([]);
  const [sections, setSections] = useState<Array<{ id: number; dept_id: number; name: string }>>([]);
  const [statuses, setStatuses] = useState<Array<{ id: number; name: string }>>([]);
  const [shifts, setShifts] = useState<Array<{ id: number; name: string; is_rotating: number; rot_teams: number }>>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [filterStatus, setFilterStatus] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [enrollId, setEnrollId] = useState('');
  const [fullName, setFullName] = useState('');
  const [deptId, setDeptId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [statusId, setStatusId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [rotTeam, setRotTeam] = useState('1');
  const [payType, setPayType] = useState<'monthly' | 'daily' | 'hourly'>('monthly');
  const [salary, setSalary] = useState('750000');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<EmployeeRow | null>(null);

  const canAdd = user.is_admin || Boolean(user.perms?.employees?.add);
  const canEdit = user.is_admin || Boolean(user.perms?.employees?.edit);
  const canDel = user.is_admin || Boolean(user.perms?.employees?.delete);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [eRes, dRes, sRes] = await Promise.all([
        apiFetch('/api/employees'),
        apiFetch('/api/departments'),
        apiFetch('/api/shifts'),
      ]);
      setEmps(eRes || []);
      setDepts(dRes.departments || []);
      setSections(dRes.sections || []);
      setStatuses(dRes.statuses || []);
      setShifts(sRes || []);
    } catch (err: any) {
      onToast(err?.message || 'تعذر تحميل الموظفين', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshKey]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return emps.filter((e) => {
      if (filterDept && String(e.dept_id) !== filterDept) return false;
      if (filterStatus && String(e.status_id) !== filterStatus) return false;
      if (q && !e.full_name.toLowerCase().includes(q) && !e.enroll_id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [emps, search, filterDept, filterStatus]);

  const openModal = (emp?: EmployeeRow) => {
    if (emp && !canEdit) return;
    if (!emp && !canAdd) return;
    if (emp) {
      setEditId(emp.id);
      setEnrollId(emp.enroll_id);
      setFullName(emp.full_name);
      setDeptId(emp.dept_id ? String(emp.dept_id) : '');
      setSectionId(emp.section_id ? String(emp.section_id) : '');
      setStatusId(emp.status_id ? String(emp.status_id) : '');
      setShiftId(emp.shift_id ? String(emp.shift_id) : '');
      setRotTeam(String(emp.rot_team || 1));
      setPayType(emp.pay_type || 'monthly');
      setSalary(String(emp.salary ?? 0));
    } else {
      const maxEnroll = emps.reduce((m, x) => Math.max(m, Number(x.enroll_id) || 0), 0);
      setEditId(null);
      setEnrollId(String(maxEnroll + 1));
      setFullName('');
      setDeptId(depts[0] ? String(depts[0].id) : '');
      setSectionId('');
      setStatusId(statuses[0] ? String(statuses[0].id) : '');
      setShiftId(shifts[0] ? String(shifts[0].id) : '');
      setRotTeam('1');
      setPayType('monthly');
      setSalary('750000');
    }
    setModalOpen(true);
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!enrollId.trim() || !fullName.trim()) return;
    setSaving(true);
    try {
      const payload = {
        enroll_id: enrollId.trim(),
        full_name: fullName.trim(),
        dept_id: deptId ? Number(deptId) : null,
        section_id: sectionId ? Number(sectionId) : null,
        status_id: statusId ? Number(statusId) : null,
        shift_id: shiftId ? Number(shiftId) : null,
        rot_team: Number(rotTeam) || 1,
        pay_type: payType,
        salary: Number(salary) || 0,
      };
      if (editId) {
        await apiFetch(`/api/employees/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
        onToast('تم تعديل بيانات الموظف', 'success');
      } else {
        await apiFetch('/api/employees', { method: 'POST', body: JSON.stringify(payload) });
        onToast('تمت إضافة الموظف بنجاح', 'success');
      }
      setModalOpen(false);
      await loadAll();
    } catch (err: any) {
      onToast(err?.message || 'فشل حفظ الموظف', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function doDelete() {
    if (!confirmDelete) return;
    try {
      await apiFetch(`/api/employees/${confirmDelete.id}`, { method: 'DELETE' });
      onToast('تم حذف الموظف وسجلاته', 'info');
      setConfirmDelete(null);
      await loadAll();
    } catch (err: any) {
      onToast(err?.message || 'فشل الحذف', 'error');
    }
  }

  const selectedShift = shifts.find((s) => String(s.id) === shiftId);
  const availableSections = deptId ? sections.filter((s) => String(s.dept_id) === deptId) : [];
  const payLabels = { monthly: 'راتب شهري', daily: 'أجر يومي', hourly: 'أجر بالساعة' };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900 dark:text-white">إدارة الموظفين</h2>
          <p className="text-xs text-slate-500 mt-0.5 font-mono">الإجمالي: {filtered.length} موظف</p>
        </div>
        {canAdd && (
          <button
            type="button"
            onClick={() => openModal()}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة موظف</span>
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالاسم أو رقم البصمة..."
            className="w-full pr-9 pl-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <select
          value={filterDept}
          onChange={(e) => setFilterDept(e.target.value)}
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
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="">كل صفات العمل</option>
          {statuses.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {loading ? (
          <TableSkeleton rows={6} cols={8} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Users}
            title="لا يوجد موظفون"
            description="أضف أول موظف لربط بصماته بالدوام وحساب الحضور والرواتب."
            action={
              canAdd && (
                <button
                  type="button"
                  onClick={() => openModal()}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold"
                >
                  إضافة موظف الآن
                </button>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-3 text-right">رقم البصمة</th>
                  <th className="py-3 px-3 text-right">الاسم الكامل</th>
                  <th className="py-3 px-3 text-right">القسم</th>
                  <th className="py-3 px-3 text-right">الشعبة</th>
                  <th className="py-3 px-3 text-right">صفة العمل</th>
                  <th className="py-3 px-3 text-right">الوردية</th>
                  <th className="py-3 px-3 text-right">نوع الأجر</th>
                  <th className="py-3 px-3 text-right">الراتب</th>
                  <th className="py-3 px-3 text-right">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((emp) => (
                  <tr key={emp.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-white">{emp.enroll_id}</td>
                    <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-slate-100">{emp.full_name}</td>
                    <td className="py-2.5 px-3">{emp.dept_name || '—'}</td>
                    <td className="py-2.5 px-3">{emp.section_name || '—'}</td>
                    <td className="py-2.5 px-3">{emp.status_name || '—'}</td>
                    <td className="py-2.5 px-3">
                      {emp.shift_name || '—'}
                      {emp.is_rot ? <span className="text-slate-500"> · نوبة {emp.rot_team || 1}</span> : null}
                    </td>
                    <td className="py-2.5 px-3">{payLabels[emp.pay_type] || emp.pay_type}</td>
                    <td className="py-2.5 px-3 font-mono font-bold">{Number(emp.salary).toLocaleString()}</td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-1.5">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openModal(emp)}
                            className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="تعديل"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDel && (
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(emp)}
                            className="p-1.5 rounded-md border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            title="حذف"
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
        )}
      </div>

      <Modal open={modalOpen} title={editId ? 'تعديل بيانات موظف' : 'إضافة موظف جديد'} onClose={() => setModalOpen(false)}>
        <form onSubmit={save} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">رقم البصمة (Enroll ID)</label>
              <input
                type="text"
                required
                value={enrollId}
                onChange={(e) => setEnrollId(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">الاسم الكامل</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">القسم</label>
              <select
                value={deptId}
                onChange={(e) => {
                  setDeptId(e.target.value);
                  setSectionId('');
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">— بدون قسم —</option>
                {depts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">الشعبة</label>
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">— بدون شعبة —</option>
                {availableSections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">صفة العمل</label>
              <select
                value={statusId}
                onChange={(e) => setStatusId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">— غير محدد —</option>
                {statuses.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">الوردية</label>
              <select
                value={shiftId}
                onChange={(e) => setShiftId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">— بدون وردية —</option>
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedShift?.is_rotating ? (
            <div>
              <label className="block text-xs font-bold mb-1">النوبة الدورية</label>
              <select
                value={rotTeam}
                onChange={(e) => setRotTeam(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {Array.from({ length: selectedShift.rot_teams || 4 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    النوبة {i + 1}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">نوع الأجر</label>
              <select
                value={payType}
                onChange={(e) => setPayType(e.target.value as 'monthly' | 'daily' | 'hourly')}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="monthly">راتب شهري</option>
                <option value="daily">أجر يومي</option>
                <option value="hourly">أجر بالساعة</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">قيمة الراتب / الأجر</label>
              <input
                type="number"
                min="0"
                required
                value={salary}
                onChange={(e) => setSalary(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-60"
            >
              {saving ? 'جاري الحفظ...' : 'حفظ البيانات'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="تأكيد حذف الموظف"
        message={`هل تريد حذف الموظف (${confirmDelete?.full_name || ''})؟ سيتم حذف سجلات حضوره وإجازاته أيضاً.`}
        confirmLabel="حذف الموظف"
        danger
        onConfirm={() => void doDelete()}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
