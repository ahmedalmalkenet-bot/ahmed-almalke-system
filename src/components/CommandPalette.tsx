import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Fingerprint, Search, User } from 'lucide-react';
import { apiFetch } from '../api/client';
import { SYSTEM_MODULES, type ModuleKey } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  allowedModules: ModuleKey[];
  onNavigate: (tab: ModuleKey) => void;
  onOpenManualPunch: () => void;
  onOpenEmployeeReport: (empId: number) => void;
}

export function CommandPalette({
  open,
  onClose,
  allowedModules,
  onNavigate,
  onOpenManualPunch,
  onOpenEmployeeReport,
}: Props) {
  const [query, setQuery] = useState('');
  const [employees, setEmployees] = useState<Array<{ id: number; enroll_id: string; full_name: string; dept_name?: string }>>([]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    apiFetch('/api/employees')
      .then((rows) => setEmployees(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const q = query.trim().toLowerCase();

  const matchingModules = useMemo(() => {
    return SYSTEM_MODULES.filter((m) => allowedModules.includes(m.key)).filter(
      (m) => !q || m.label.toLowerCase().includes(q) || m.group.toLowerCase().includes(q)
    );
  }, [allowedModules, q]);

  const matchingEmployees = useMemo(() => {
    if (!q) return employees.slice(0, 5);
    return employees
      .filter((e) => (e.full_name || '').toLowerCase().includes(q) || String(e.enroll_id).toLowerCase().includes(q))
      .slice(0, 8);
  }, [employees, q]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[4000] bg-slate-950/60 backdrop-blur-xs flex items-start justify-center pt-16 p-4 no-print"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن شاشة، أو اكتب اسم موظف / رقم بصمة لفتح تقريره الفردي..."
            className="flex-1 bg-transparent text-sm focus:outline-none text-slate-900 dark:text-slate-100"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">ESC</kbd>
        </div>

        <div className="max-h-96 overflow-y-auto p-2 space-y-3">
          {allowedModules.includes('timesheet') && (
            <div>
              <div className="px-2.5 py-1 text-[11px] font-bold text-slate-400">إجراءات سريعة</div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenManualPunch();
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-blue-50 dark:hover:bg-blue-950/40 text-sm font-semibold text-blue-700 dark:text-blue-300"
              >
                <span className="inline-flex items-center gap-2">
                  <Fingerprint className="w-4 h-4" />
                  تسجيل بصمة يدوية فورية
                </span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {matchingEmployees.length > 0 && allowedModules.includes('reports') && (
            <div>
              <div className="px-2.5 py-1 text-[11px] font-bold text-slate-400">تقارير الموظفين</div>
              {matchingEmployees.map((emp) => (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenEmployeeReport(emp.id);
                  }}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm text-right"
                >
                  <span className="inline-flex items-center gap-2">
                    <User className="w-3.5 h-3.5 text-slate-400" />
                    <span className="font-bold">{emp.full_name}</span>
                    <span className="font-mono text-xs text-slate-500">#{emp.enroll_id}</span>
                  </span>
                  <span className="text-[11px] text-slate-400">{emp.dept_name || ''}</span>
                </button>
              ))}
            </div>
          )}

          <div>
            <div className="px-2.5 py-1 text-[11px] font-bold text-slate-400">الشاشات والوحدات</div>
            {matchingModules.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate(m.key);
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm"
              >
                <span className="font-semibold text-slate-800 dark:text-slate-100">{m.label}</span>
                <span className="text-[11px] text-slate-400">{m.group}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
