export type ModuleKey =
  | 'dashboard'
  | 'timesheet'
  | 'notifications'
  | 'employees'
  | 'depts_statuses'
  | 'shifts'
  | 'excuse_codes'
  | 'leave_requests'
  | 'leaves'
  | 'devices'
  | 'reports'
  | 'users_logs'
  | 'roles'
  | 'database'
  | 'integrations'
  | 'settings';

export type PermissionAction = 'view' | 'add' | 'edit' | 'delete' | 'export';
export type RolePermissions = Record<string, Partial<Record<PermissionAction, number | boolean>>>;

export interface UserProfile {
  id: number;
  username: string;
  full_name: string;
  role: string;
  dept_id: number | null;
  dept_name?: string | null;
  is_admin: boolean;
  is_active: number;
  perms: RolePermissions;
}

export interface PublicInfo {
  hasUsers: boolean;
  engine: 'sqlite' | 'mysql';
  activeDbId: string;
  activeDbName: string;
  nodeId: string;
  branding: Record<string, string>;
  databases: Array<{
    id: string;
    name: string;
    engine: 'sqlite' | 'mysql';
    locationType: string;
  }>;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone?: 'info' | 'success' | 'warning' | 'error';
}

export interface DbProfileSummary {
  id: string;
  name: string;
  engine: 'sqlite' | 'mysql';
  locationType: 'local' | 'hosting' | 'vps' | 'cloud';
  sqliteFile?: string;
  mysql?: {
    host: string;
    port: number;
    user: string;
    database: string;
    ssl: boolean;
  };
  createdAt: string;
  lastTestedAt?: string;
  notes?: string;
}

export const SYSTEM_MODULES: Array<{ key: ModuleKey; label: string; group: string }> = [
  { key: 'dashboard', label: 'لوحة التحكم والنظرة العامة', group: 'الرئيسية' },
  { key: 'timesheet', label: 'ورقة الحضور والأعذار', group: 'الرئيسية' },
  { key: 'notifications', label: 'الملاحظات والإشعارات', group: 'الرئيسية' },
  { key: 'employees', label: 'إدارة الموظفين', group: 'الإدارة والموارد البشرية' },
  { key: 'depts_statuses', label: 'الأقسام والشعب وصفات العمل', group: 'الإدارة والموارد البشرية' },
  { key: 'shifts', label: 'الدوام والمناوبات', group: 'الإدارة والموارد البشرية' },
  { key: 'excuse_codes', label: 'أنواع الإجازات والأعذار', group: 'الإدارة والموارد البشرية' },
  { key: 'leave_requests', label: 'طلبات الإجازة', group: 'الإدارة والموارد البشرية' },
  { key: 'leaves', label: 'اعتماد الإجازات والعطل الرسمية', group: 'الإدارة والموارد البشرية' },
  { key: 'devices', label: 'أجهزة البصمة والاستيراد', group: 'الأجهزة والتقارير' },
  { key: 'reports', label: 'التقارير الذكية وكشوفات الرواتب', group: 'الأجهزة والتقارير' },
  { key: 'users_logs', label: 'المستخدمون وسجل العمليات', group: 'النظام والبنية التحتية' },
  { key: 'roles', label: 'الأدوار والصلاحيات', group: 'النظام والبنية التحتية' },
  { key: 'database', label: 'قواعد البيانات والمزامنة والنسخ', group: 'النظام والبنية التحتية' },
  { key: 'integrations', label: 'الربط البرمجي (REST API)', group: 'النظام والبنية التحتية' },
  { key: 'settings', label: 'إعدادات المؤسسة والطباعة', group: 'النظام والبنية التحتية' },
];
