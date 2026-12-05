import React, { useCallback, useEffect, useState } from 'react';
import { Code2, Copy, Key, Play, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../api/client';
import { ConfirmDialog, EmptyState, Modal, TableSkeleton } from './UiPrimitives';

interface Props {
  isAdmin: boolean;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function ApiIntegrationView({ isAdmin, notify }: Props) {
  const [keys, setKeys] = useState<any[]>([]);
  const [docs, setDocs] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [keyModal, setKeyModal] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [keyScopes, setKeyScopes] = useState('read,write');
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [delKey, setDelKey] = useState<any>(null);

  // Interactive tester
  const [testEndpoint, setTestEndpoint] = useState('/api/v1/employees');
  const [testKey, setTestKey] = useState('');
  const [testResponse, setTestResponse] = useState('');
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [kRes, dRes] = await Promise.all([apiFetch('/api/integrations/keys'), apiFetch('/api/v1/docs')]);
      setKeys(kRes || []);
      setDocs(dRes);
    } catch (e: any) {
      notify(e.message || 'فشل تحميل بيانات الربط البرمجي', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const createKey = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/integrations/keys', {
        method: 'POST',
        body: JSON.stringify({ name: keyName, scopes: keyScopes }),
      });
      setCreatedRawKey(res.apiKey);
      setTestKey(res.apiKey);
      setKeyName('');
      setKeyModal(false);
      notify('تم توليد مفتاح API بنجاح — احفظه الآن لأنه يظهر لمرة واحدة فقط', 'success');
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const removeKey = async () => {
    if (!delKey) return;
    try {
      await apiFetch(`/api/integrations/keys/${delKey.id}`, { method: 'DELETE' });
      notify('تم إلغاء مفتاح API', 'success');
      setDelKey(null);
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const runApiTest = async () => {
    if (!testKey.trim()) {
      notify('أدخل مفتاح API (X-API-Key) للاختبار', 'warning');
      return;
    }
    setTesting(true);
    try {
      const resp = await fetch(testEndpoint, {
        headers: { 'X-API-Key': testKey.trim() },
      });
      const text = await resp.text();
      try {
        setTestResponse(JSON.stringify(JSON.parse(text), null, 2));
      } catch {
        setTestResponse(text);
      }
    } catch (err: any) {
      setTestResponse(err.message || 'Request failed');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">واجهة التكامل البرمجي للأنظمة الإدارية (REST API v1)</h3>
          <p className="text-xs text-slate-500 mt-0.5">ربط أنظمة الموارد البشرية (ERP) والرواتب وأجهزة البصمة السحابية عبر مفاتيح API آمنة ومقيدة الصلاحية.</p>
        </div>
        {isAdmin && (
          <button type="button" onClick={() => setKeyModal(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white">
            <Plus className="w-4 h-4" />
            توليد مفتاح API جديد
          </button>
        )}
      </div>

      {createdRawKey && (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 rounded-2xl p-4 space-y-2">
          <div className="text-xs font-bold text-emerald-800 dark:text-emerald-200">
            تم إنشاء المفتاح الجديد (انسخه واحفظه في مكان آمن الآن — لن يظهر كاملاً مرة أخرى):
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 p-2.5 rounded-xl bg-white dark:bg-slate-950 border border-emerald-200 dark:border-emerald-800 font-mono text-xs select-all" dir="ltr">
              {createdRawKey}
            </code>
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(createdRawKey).then(() => notify('تم نسخ المفتاح', 'success'))}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
            >
              <Copy className="w-3.5 h-3.5" />
              نسخ
            </button>
          </div>
        </div>
      )}

      {/* Keys Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {loading ? (
          <TableSkeleton rows={3} cols={5} />
        ) : keys.length === 0 ? (
          <EmptyState icon={Key} title="لا توجد مفاتيح تكامل برمجي" description="أنشئ مفتاح API لتمكين أنظمة الرواتب والموارد البشرية من الاتصال الآمن." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4 text-right font-semibold">اسم التكامل</th>
                  <th className="py-3 px-4 text-right font-semibold">بادئة المفتاح</th>
                  <th className="py-3 px-4 text-right font-semibold">الصلاحيات</th>
                  <th className="py-3 px-4 text-right font-semibold">آخر استخدام</th>
                  <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-3 px-4 font-bold">{k.name}</td>
                    <td className="py-3 px-4 font-mono text-xs text-blue-600 dark:text-blue-400" dir="ltr">{k.key_prefix}••••••••</td>
                    <td className="py-3 px-4 font-mono text-xs">{k.scopes}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-500">{k.last_used_at ? k.last_used_at.slice(0, 19).replace('T', ' ') : 'لم يُستخدم بعد'}</td>
                    <td className="py-3 px-4 text-left">
                      {isAdmin && (
                        <button type="button" onClick={() => setDelKey(k)} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30" aria-label="حذف">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Interactive Tester & Documentation */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Code2 className="w-4 h-4 text-blue-600" />
            نقاط النهاية المتاحة ({docs?.version || '1.0.0'})
          </div>
          <div className="text-xs text-slate-500 font-mono" dir="ltr">Header: X-API-Key: tcms_live_...</div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {(docs?.endpoints || []).map((ep: any, idx: number) => (
              <div key={idx} className="py-2.5 flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-xs font-bold text-slate-800 dark:text-slate-100" dir="ltr">
                    <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] mr-2 ${ep.method === 'GET' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'}`}>
                      {ep.method}
                    </span>
                    {ep.path}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">{ep.description}</div>
                </div>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">{ep.scope}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="text-sm font-bold">مختبر الاتصال البرمجي المباشر</div>
          <div className="space-y-2">
            <select value={testEndpoint} onChange={(e) => setTestEndpoint(e.target.value)} className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" dir="ltr">
              <option value="/api/v1/employees">GET /api/v1/employees</option>
              <option value="/api/v1/departments">GET /api/v1/departments</option>
              <option value="/api/v1/shifts">GET /api/v1/shifts</option>
              <option value="/api/v1/attendance">GET /api/v1/attendance</option>
              <option value="/api/v1/leaves">GET /api/v1/leaves</option>
              <option value="/api/v1/reports/payroll">GET /api/v1/reports/payroll</option>
            </select>
            <div className="flex gap-2">
              <input type="text" value={testKey} onChange={(e) => setTestKey(e.target.value)} placeholder="الصق مفتاح API للاختبار..." className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" dir="ltr" />
              <button type="button" disabled={testing} onClick={runApiTest} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white">
                <Play className="w-3.5 h-3.5" />
                إرسال
              </button>
            </div>
          </div>
          <pre className="p-3 rounded-xl bg-slate-950 text-emerald-300 font-mono text-[11px] overflow-auto max-h-72 leading-relaxed" dir="ltr">
            {testResponse || '// اضغط إرسال لعرض استجابة JSON الحية من الخادم'}
          </pre>
        </div>
      </div>

      <Modal open={keyModal} title="توليد مفتاح API جديد" onClose={() => setKeyModal(false)}>
        <form onSubmit={createKey} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">اسم النظام المرتبط</label>
            <input type="text" value={keyName} onChange={(e) => setKeyName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="نظام الرواتب SAP / ERP" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">نطاق الصلاحيات</label>
            <select value={keyScopes} onChange={(e) => setKeyScopes(e.target.value)} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="read">read (قراءة التقارير والموظفين فقط)</option>
              <option value="read,write">read,write (قراءة + مزامنة موظفين وبصمات)</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setKeyModal(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">توليد المفتاح</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(delKey)}
        title="إلغاء مفتاح API"
        message={`هل تريد تعطيل وحذف المفتاح "${delKey?.name || ''}"؟ سيتوقف أي نظام يعتمد عليه فوراً.`}
        danger
        onCancel={() => setDelKey(null)}
        onConfirm={removeKey}
      />
    </div>
  );
}
