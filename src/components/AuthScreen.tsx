import React, { useState } from 'react';
import { Database, Fingerprint, Lock, ShieldCheck, UserPlus } from 'lucide-react';
import { apiFetch, setAuthToken } from '../api/client';
import type { PublicInfo, UserProfile } from '../types';

export function AuthScreen({
  publicInfo,
  onAuthenticated,
  onRefreshPublic,
}: {
  publicInfo: PublicInfo | null;
  onAuthenticated: (user: UserProfile) => void;
  onRefreshPublic: () => Promise<void>;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // First-run setup form
  const [suName, setSuName] = useState('');
  const [suUser, setSuUser] = useState('');
  const [suPass, setSuPass] = useState('');
  const [suPass2, setSuPass2] = useState('');
  const [suWork, setSuWork] = useState('480');
  const [suMonth, setSuMonth] = useState('30');
  const [suOt, setSuOt] = useState('1.5');

  const isFirstSetup = publicInfo && !publicInfo.hasUsers;
  const appName = publicInfo?.branding?.app_name || 'نظام إدارة البصمة والحضور المؤسسي';
  const orgLine = [publicInfo?.branding?.org_name, publicInfo?.branding?.org_loc]
    .filter(Boolean)
    .join(' — ');

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err?.message || 'فشل تسجيل الدخول');
    } finally {
      setLoading(false);
    }
  }

  async function handleSetup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!suName.trim() || !suUser.trim() || suPass.length < 6) {
      setError('أكمل الاسم واسم المستخدم وكلمة المرور (6 أحرف على الأقل)');
      return;
    }
    if (suPass !== suPass2) {
      setError('كلمتا المرور غير متطابقتين');
      return;
    }
    setLoading(true);
    try {
      await apiFetch('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({
          fullName: suName.trim(),
          username: suUser.trim(),
          password: suPass,
          workMinutes: Number(suWork) || 480,
          monthDays: Number(suMonth) || 30,
          otMultiplier: Number(suOt) || 1.5,
        }),
      });
      setUsername(suUser.trim());
      setPassword('');
      await onRefreshPublic();
    } catch (err: any) {
      setError(err?.message || 'فشل إنشاء حساب المدير');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-7 shadow-2xl">
        <div className="flex flex-col items-center text-center mb-6">
          {publicInfo?.branding?.app_logo ? (
            <img
              src={publicInfo.branding.app_logo}
              alt={appName}
              className="h-14 w-auto object-contain mb-3 rounded-lg"
            />
          ) : (
            <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center mb-3">
              <Fingerprint className="w-6 h-6" />
            </div>
          )}
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">{appName}</h1>
          {orgLine && <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{orgLine}</p>}
          {publicInfo && (
            <div className="mt-3 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 font-mono">
              <Database className="w-3.5 h-3.5 text-blue-500" />
              <span>{publicInfo.activeDbName}</span>
              <span>·</span>
              <span className="uppercase">{publicInfo.engine}</span>
            </div>
          )}
        </div>

        {isFirstSetup ? (
          <form onSubmit={handleSetup} className="space-y-3.5">
            <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-200 flex items-start gap-2">
              <UserPlus className="w-4 h-4 shrink-0 mt-0.5" />
              <span>إعداد أولي: قاعدة البيانات فارغة. أنشئ حساب مدير النظام الأول ومعاملات الدوام للبدء.</span>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">الاسم الكامل</label>
              <input
                type="text"
                required
                value={suName}
                onChange={(e) => setSuName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                placeholder="مثال: مدير الموارد البشرية"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">اسم المستخدم</label>
              <input
                type="text"
                required
                value={suUser}
                onChange={(e) => setSuUser(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                dir="ltr"
                placeholder="admin"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">كلمة المرور</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={suPass}
                  onChange={(e) => setSuPass(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">تأكيد كلمة المرور</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={suPass2}
                  onChange={(e) => setSuPass2(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">دقائق اليوم</label>
                <input
                  type="number"
                  value={suWork}
                  onChange={(e) => setSuWork(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">أيام الشهر</label>
                <input
                  type="number"
                  value={suMonth}
                  onChange={(e) => setSuMonth(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">معامل OT</label>
                <input
                  type="number"
                  step="0.05"
                  value={suOt}
                  onChange={(e) => setSuOt(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            {error && <div className="text-xs font-semibold text-rose-600 dark:text-rose-400">{error}</div>}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm disabled:opacity-60"
            >
              {loading ? 'جاري التهيئة...' : 'إنشاء الحساب وبدء العمل'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">اسم المستخدم</label>
              <input
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                placeholder="أدخل اسم المستخدم"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">كلمة المرور</label>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                placeholder="أدخل كلمة المرور"
              />
            </div>
            {error && <div className="text-xs font-semibold text-rose-600 dark:text-rose-400">{error}</div>}
            <button
              type="submit"
              disabled={loading || !publicInfo}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <Lock className="w-4 h-4" />
              <span>{loading ? 'جاري التحقق...' : 'تسجيل الدخول'}</span>
            </button>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>جلسة مصادقة آمنة بصلاحيات الأدوار والأقسام</span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
