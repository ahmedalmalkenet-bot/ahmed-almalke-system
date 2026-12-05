import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Building2,
  CalendarCheck,
  Clock,
  Code2,
  Cpu,
  Database,
  Fingerprint,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings,
  Shield,
  StickyNote,
  Sun,
  Tags,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiFetch, getAuthToken, setAuthToken, subscribeEvents } from './api/client';
import { ApiIntegrationView } from './components/ApiIntegrationView';
import { AuthScreen } from './components/AuthScreen';
import { CommandPalette } from './components/CommandPalette';
import { DashboardView } from './components/DashboardView';
import { DatabaseSyncView } from './components/DatabaseSyncView';
import { DeptsStatusesView } from './components/DeptsStatusesView';
import { DevicesView } from './components/DevicesView';
import { EmployeesView } from './components/EmployeesView';
import { ExcuseCodesView } from './components/ExcuseCodesView';
import { LeavesHolidaysView } from './components/LeavesHolidaysView';
import { NotificationsView } from './components/NotificationsView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { ShiftsView } from './components/ShiftsView';
import { ManualPunchModal } from './components/TimesheetView';
import { TimesheetView } from './components/TimesheetView';
import { ToastStack } from './components/UiPrimitives';
import { UsersRolesView } from './components/UsersRolesView';
import { SYSTEM_MODULES, type ModuleKey, type PermissionAction, type PublicInfo, type ToastMessage, type UserProfile } from './types';

const MODULE_ICONS: Record<ModuleKey, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  timesheet: Clock,
  notifications: Bell,
  employees: Users,
  depts_statuses: Building2,
  shifts: Clock,
  excuse_codes: Tags,
  leave_requests: CalendarCheck,
  leaves: CalendarCheck,
  devices: Cpu,
  reports: BarChart3,
  users_logs: Users,
  roles: Shield,
  database: Database,
  integrations: Code2,
  settings: Settings,
};

export default function App() {
  const [publicInfo, setPublicInfo] = useState<PublicInfo | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [activeTab, setActiveTab] = useState<ModuleKey>('dashboard');
  const [refreshKey, setRefreshKey] = useState(0);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [dark, setDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tcms_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [fontScale, setFontScale] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('tcms_zoom') || '100');
      return n >= 85 && n <= 120 ? n : 100;
    } catch {
      return 100;
    }
  });

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [manualPunchOpen, setManualPunchOpen] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);

  // Contextual navigation states
  const [tsInitDate, setTsInitDate] = useState<string | undefined>(undefined);
  const [tsInitStatus, setTsInitStatus] = useState<string | undefined>(undefined);
  const [reportInitEmp, setReportInitEmp] = useState<string | null>(null);

  // Header Bell & Notes popovers
  const [unreadCount, setUnreadCount] = useState(0);
  const [recentNotifs, setRecentNotifs] = useState<any[]>([]);
  const [quickNotes, setQuickNotes] = useState<any[]>([]);
  const [bellOpen, setBellOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);

  const notify = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-4), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const loadPublic = useCallback(async () => {
    try {
      const info = await apiFetch<PublicInfo>('/api/public');
      setPublicInfo(info);
    } catch {
      // ignore on transient boot
    }
  }, []);

  useEffect(() => {
    loadPublic();
  }, [loadPublic]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('tcms_theme', dark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [dark]);

  useEffect(() => {
    document.documentElement.style.fontSize = `${fontScale}%`;
    try {
      localStorage.setItem('tcms_zoom', String(fontScale));
    } catch {
      // ignore
    }
  }, [fontScale]);

  // Ctrl+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (user) setCmdOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user]);

  const loadHeaderWidgets = useCallback(async () => {
    if (!getAuthToken()) return;
    try {
      const res = await apiFetch('/api/notifications');
      const notifs = res.notifications || [];
      setRecentNotifs(notifs.slice(0, 6));
      setUnreadCount(notifs.filter((n: any) => !n.is_read).length);
      setQuickNotes((res.notes || []).slice(0, 5));
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    loadHeaderWidgets();
    const unsub = subscribeEvents((payload) => {
      if (payload.event === 'connected') {
        setSseConnected(true);
      } else if (payload.event === 'db_switched') {
        setAuthToken(null);
        setUser(null);
        setSseConnected(false);
        loadPublic();
        notify('تم تبديل قاعدة البيانات — يرجى تسجيل الدخول من جديد', 'warning');
      } else {
        setRefreshKey((k) => k + 1);
        loadHeaderWidgets();
      }
    });
    return () => {
      setSseConnected(false);
      unsub();
    };
  }, [user, loadHeaderWidgets, loadPublic, notify]);

  const can = useCallback(
    (mod: ModuleKey, act: PermissionAction = 'view') => {
      if (!user) return false;
      if (user.is_admin) return true;
      return Boolean(user.perms?.[mod]?.[act]);
    },
    [user]
  );

  const allowedModules = useMemo(() => {
    return SYSTEM_MODULES.filter((m) => can(m.key, 'view')).map((m) => m.key);
  }, [can]);

  useEffect(() => {
    if (user && allowedModules.length > 0 && !allowedModules.includes(activeTab)) {
      setActiveTab(allowedModules[0]);
    }
  }, [user, allowedModules, activeTab]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setSseConnected(false);
  };

  const handleRequireRelogin = () => {
    setAuthToken(null);
    setUser(null);
    setSseConnected(false);
    loadPublic();
  };

  const groupedModules = useMemo(() => {
    const groups: Record<string, typeof SYSTEM_MODULES> = {};
    for (const m of SYSTEM_MODULES) {
      if (!can(m.key, 'view')) continue;
      if (!groups[m.group]) groups[m.group] = [];
      groups[m.group].push(m);
    }
    return Object.entries(groups);
  }, [can]);

  const activeMeta = SYSTEM_MODULES.find((m) => m.key === activeTab);

  if (!user) {
    return (
      <>
        <AuthScreen
          publicInfo={publicInfo}
          onAuthenticated={(u) => {
            setUser(u);
            loadPublic();
          }}
          onRefreshPublic={loadPublic}
        />
        <ToastStack toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex print:bg-white print:text-slate-900 print:block">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden no-print"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 right-0 z-50 h-screen w-64 shrink-0 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 lg:translate-x-0 no-print ${
          mobileMenuOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {publicInfo?.branding?.app_logo ? (
              <img src={publicInfo.branding.app_logo} alt="شعار" className="w-9 h-9 rounded-lg object-contain bg-white border border-slate-200 p-0.5 shrink-0" />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                <Fingerprint className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-sm font-extrabold truncate">{publicInfo?.branding?.app_name || 'إدارة البصمة والحضور'}</div>
              <div className="text-[11px] text-slate-500 truncate">{publicInfo?.branding?.org_name || publicInfo?.branding?.app_sub || 'TCMS Enterprise'}</div>
            </div>
          </div>
          <button type="button" onClick={() => setMobileMenuOpen(false)} className="lg:hidden p-1 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-5">
          {groupedModules.map(([groupName, mods]) => (
            <div key={groupName}>
              <div className="px-2.5 mb-1.5 text-[11px] font-bold text-slate-400">{groupName}</div>
              <div className="space-y-0.5">
                {mods.map((m) => {
                  const Icon = MODULE_ICONS[m.key];
                  const active = activeTab === m.key;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => {
                        setActiveTab(m.key);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-bold transition text-right ${
                        active
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-extrabold truncate">{user.full_name}</div>
              <div className="text-[11px] text-slate-500 truncate">
                {user.role} {user.dept_name ? `• ${user.dept_name}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="p-2 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 border border-transparent hover:border-rose-200 dark:hover:border-rose-900"
              title="تسجيل الخروج"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky 3-Zone Topbar */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 md:px-6 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-700"
              aria-label="القائمة"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm md:text-base font-extrabold truncate">{activeMeta?.label}</h1>
              <div className="text-[11px] text-slate-500 hidden sm:flex items-center gap-2">
                <span className="inline-flex items-center gap-1">
                  <span className={`w-2 h-2 rounded-full ${sseConnected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                  {publicInfo?.activeDbName || 'SQLite'} ({publicInfo?.engine?.toUpperCase() || 'SQLITE'})
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 md:gap-2">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="hidden md:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Search className="w-3.5 h-3.5" />
              <span>بحث سريع...</span>
              <kbd className="font-mono text-[10px] px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">Ctrl+K</kbd>
            </button>

            {can('timesheet', 'add') && (
              <button
                type="button"
                onClick={() => setManualPunchOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold whitespace-nowrap"
                title="تسجيل بصمة يدوية"
              >
                <Fingerprint className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">بصمة فورية</span>
              </button>
            )}

            <div className="hidden sm:flex items-center border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
              <button type="button" onClick={() => setFontScale((z) => Math.max(85, z - 5))} className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800" title="تصغير الخط">
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => setFontScale((z) => Math.min(120, z + 5))} className="p-1.5 border-r border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800" title="تكبير الخط">
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="تبديل المظهر"
            >
              {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
            </button>

            {/* Quick Sticky Notes Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotesOpen((o) => !o);
                  setBellOpen(false);
                }}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="الملاحظات السريعة"
              >
                <StickyNote className="w-4 h-4 text-amber-500" />
              </button>
              {notesOpen && (
                <div className="absolute left-0 mt-2 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl p-3 space-y-2 z-50">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span>ملاحظاتي المثبتة</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotesOpen(false);
                        setActiveTab('notifications');
                      }}
                      className="text-blue-600 hover:underline"
                    >
                      عرض الكل
                    </button>
                  </div>
                  {quickNotes.length === 0 ? (
                    <div className="text-xs text-slate-400 py-2">لا توجد ملاحظات</div>
                  ) : (
                    quickNotes.map((n) => (
                      <div key={n.id} className="p-2 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs">
                        <div className="font-bold">{n.title || 'ملاحظة'}</div>
                        <div className="text-slate-600 dark:text-slate-300 line-clamp-2">{n.body}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Bell Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setBellOpen((o) => !o);
                  setNotesOpen(false);
                }}
                className="relative p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="التنبيهات"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>
              {bellOpen && (
                <div className="absolute left-0 mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl p-3 space-y-2 z-50">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span>أحدث الإشعارات</span>
                    <button
                      type="button"
                      onClick={() => {
                        setBellOpen(false);
                        setActiveTab('notifications');
                      }}
                      className="text-blue-600 hover:underline"
                    >
                      مركز التنبيهات
                    </button>
                  </div>
                  {recentNotifs.length === 0 ? (
                    <div className="text-xs text-slate-400 py-2">لا توجد إشعارات جديدة</div>
                  ) : (
                    recentNotifs.map((n) => (
                      <div key={n.id} className={`p-2 rounded-lg text-xs border ${!n.is_read ? 'bg-blue-50/50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-900' : 'border-slate-100 dark:border-slate-800'}`}>
                        <div className="font-bold">{n.title}</div>
                        <div className="text-slate-500 text-[11px]">{n.body}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 md:p-6 max-w-[1520px] w-full mx-auto print:p-0 print:max-w-none">
          {activeTab === 'dashboard' && (
            <DashboardView
              user={user}
              refreshKey={refreshKey}
              onNavigate={(tab) => setActiveTab(tab)}
              onOpenTimesheetStatus={(status, date) => {
                setTsInitStatus(status);
                setTsInitDate(date);
                setActiveTab('timesheet');
              }}
              onOpenManualPunch={() => setManualPunchOpen(true)}
              onOpenIndividualReport={(empId) => {
                setReportInitEmp(String(empId));
                setActiveTab('reports');
              }}
              onToast={notify}
            />
          )}

          {activeTab === 'timesheet' && (
            <TimesheetView
              user={user}
              initialDate={tsInitDate}
              initialStatus={tsInitStatus}
              refreshKey={refreshKey}
              onToast={notify}
            />
          )}

          {activeTab === 'employees' && (
            <EmployeesView user={user} refreshKey={refreshKey} onToast={notify} />
          )}

          {activeTab === 'depts_statuses' && (
            <DeptsStatusesView
              canAdd={can('depts_statuses', 'add')}
              canEdit={can('depts_statuses', 'edit')}
              canDelete={can('depts_statuses', 'delete')}
              deptScope={user.dept_id}
              notify={notify}
            />
          )}

          {activeTab === 'shifts' && (
            <ShiftsView
              canAdd={can('shifts', 'add')}
              canEdit={can('shifts', 'edit')}
              canDelete={can('shifts', 'delete')}
              notify={notify}
            />
          )}

          {activeTab === 'excuse_codes' && (
            <ExcuseCodesView
              canAdd={can('excuse_codes', 'add')}
              canEdit={can('excuse_codes', 'edit')}
              canDelete={can('excuse_codes', 'delete')}
              notify={notify}
            />
          )}

          {(activeTab === 'leave_requests' || activeTab === 'leaves') && (
            <LeavesHolidaysView
              mode={activeTab}
              canAdd={can(activeTab, 'add')}
              canEdit={can(activeTab, 'edit')}
              canDelete={can(activeTab, 'delete')}
              isAdmin={user.is_admin}
              currentUsername={user.username}
              notify={notify}
            />
          )}

          {activeTab === 'devices' && (
            <DevicesView
              canAdd={can('devices', 'add')}
              canEdit={can('devices', 'edit')}
              canDelete={can('devices', 'delete')}
              notify={notify}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              canExport={can('reports', 'export')}
              initialEmpId={reportInitEmp}
              notify={notify}
            />
          )}

          {(activeTab === 'users_logs' || activeTab === 'roles') && (
            <UsersRolesView
              initialTab={activeTab === 'roles' ? 'roles' : 'users'}
              canAddUser={can('users_logs', 'add')}
              canEditUser={can('users_logs', 'edit')}
              canDeleteUser={can('users_logs', 'delete')}
              canEditRoles={can('roles', 'edit')}
              notify={notify}
            />
          )}

          {activeTab === 'database' && (
            <DatabaseSyncView
              isAdmin={user.is_admin}
              onRequireRelogin={handleRequireRelogin}
              notify={notify}
            />
          )}

          {activeTab === 'integrations' && (
            <ApiIntegrationView isAdmin={user.is_admin} notify={notify} />
          )}

          {activeTab === 'notifications' && (
            <NotificationsView
              canAdd={can('notifications', 'add')}
              canEdit={can('notifications', 'edit')}
              canDelete={can('notifications', 'delete')}
              isAdmin={user.is_admin}
              notify={notify}
              onRefreshBadges={loadHeaderWidgets}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              canEdit={can('settings', 'edit')}
              onSaved={() => {
                loadPublic();
                setRefreshKey((k) => k + 1);
              }}
              notify={notify}
            />
          )}
        </main>
      </div>

      <ManualPunchModal
        open={manualPunchOpen}
        onClose={() => setManualPunchOpen(false)}
        onSuccess={() => setRefreshKey((k) => k + 1)}
        onToast={notify}
      />

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        allowedModules={allowedModules}
        onNavigate={(tab) => setActiveTab(tab)}
        onOpenManualPunch={() => setManualPunchOpen(true)}
        onOpenEmployeeReport={(empId) => {
          setReportInitEmp(String(empId));
          setActiveTab('reports');
        }}
      />

      <ToastStack toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
    </div>
  );
}
