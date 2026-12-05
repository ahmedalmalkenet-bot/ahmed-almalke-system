import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  CheckCircle2,
  Copy,
  Database,
  Download,
  HardDrive,
  Lock,
  Package,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import { apiDownloadBlob, apiFetch } from '../api/client';
import type { DbProfileSummary } from '../types';
import { ConfirmDialog, EmptyState, Modal, TableSkeleton } from './UiPrimitives';

interface Props {
  isAdmin: boolean;
  onRequireRelogin: () => void;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function DatabaseSyncView({ isAdmin, onRequireRelogin, notify }: Props) {
  const [subTab, setSubTab] = useState<'dbs' | 'sync' | 'audit' | 'backups'>('dbs');
  const [loading, setLoading] = useState(true);

  const [activeDbId, setActiveDbId] = useState('');
  const [health, setHealth] = useState<any>(null);
  const [profiles, setProfiles] = useState<DbProfileSummary[]>([]);
  const [backups, setBackups] = useState<any[]>([]);

  const [syncData, setSyncData] = useState<any>(null);
  const [intervalSec, setIntervalSec] = useState(60);
  const [syncingAll, setSyncingAll] = useState(false);

  const [auditResults, setAuditResults] = useState<any[]>([]);
  const [auditCheckedAt, setAuditCheckedAt] = useState('');
  const [runningAudit, setRunningAudit] = useState(false);

  // Add DB profile modal
  const [dbModal, setDbModal] = useState(false);
  const [dbName, setDbName] = useState('');
  const [dbEngine, setDbEngine] = useState<'sqlite' | 'mysql'>('mysql');
  const [dbLoc, setDbLoc] = useState<'local' | 'hosting' | 'vps' | 'cloud'>('vps');
  const [sqliteFile, setSqliteFile] = useState('');
  const [myHost, setMyHost] = useState('');
  const [myPort, setMyPort] = useState(3306);
  const [myUser, setMyUser] = useState('');
  const [myPass, setMyPass] = useState('');
  const [myDb, setMyDb] = useState('');
  const [mySsl, setMySsl] = useState(false);
  const [myCreateDb, setMyCreateDb] = useState(true);
  const [dbNotes, setDbNotes] = useState('');
  const [testingMysql, setTestingMysql] = useState(false);

  // Clone modal
  const [cloneModal, setCloneModal] = useState(false);
  const [cloneSrc, setCloneSrc] = useState('');
  const [cloneDst, setCloneDst] = useState('');
  const [cloning, setCloning] = useState(false);

  // Import SQLite modal
  const [impModal, setImpModal] = useState(false);
  const [impName, setImpName] = useState('');
  const [impPass, setImpPass] = useState('');
  const [impBase64, setImpBase64] = useState('');

  // Add Peer modal
  const [peerModal, setPeerModal] = useState(false);
  const [peerName, setPeerName] = useState('');
  const [peerType, setPeerType] = useState<'local' | 'hosting' | 'vps' | 'cloud'>('vps');
  const [peerUrl, setPeerUrl] = useState('');
  const [peerSecret, setPeerSecret] = useState('');

  // Backup & Hosting package
  const [bkPass, setBkPass] = useState('');
  const [bkLabel, setBkLabel] = useState('manual');
  const [includeDbInZip, setIncludeDbInZip] = useState(false);
  const [downloadingPkg, setDownloadingPkg] = useState(false);

  const [switchTarget, setSwitchTarget] = useState<DbProfileSummary | null>(null);
  const [delTarget, setDelTarget] = useState<{ type: 'db' | 'peer' | 'backup'; id: string; label: string } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [dbRes, sRes] = await Promise.all([apiFetch('/api/databases'), apiFetch('/api/sync/status')]);
      setActiveDbId(dbRes.activeDbId);
      setHealth(dbRes.health);
      setProfiles(dbRes.profiles || []);
      setBackups(dbRes.backups || []);
      setSyncData(sRes);
      setIntervalSec(Number(sRes.autoSyncIntervalSec || dbRes.autoSyncIntervalSec || 60));
    } catch (e: any) {
      notify(e.message || 'تعذر تحميل إعدادات قواعد البيانات', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const testMysql = async () => {
    setTestingMysql(true);
    try {
      const r = await apiFetch('/api/databases/test-mysql', {
        method: 'POST',
        body: JSON.stringify({
          host: myHost,
          port: Number(myPort) || 3306,
          user: myUser,
          password: myPass,
          database: myDb,
          ssl: mySsl,
          createDatabase: myCreateDb,
        }),
      });
      notify(`الاتصال ناجح بـ MySQL (${r.version}) خلال ${r.latencyMs}ms`, 'success');
    } catch (err: any) {
      notify(err.message || 'فشل الاتصال بخادم MySQL', 'error');
    } finally {
      setTestingMysql(false);
    }
  };

  const createDb = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/databases', {
        method: 'POST',
        body: JSON.stringify({
          name: dbName,
          engine: dbEngine,
          locationType: dbLoc,
          sqliteFile: dbEngine === 'sqlite' ? sqliteFile : undefined,
          mysql:
            dbEngine === 'mysql'
              ? { host: myHost, port: Number(myPort) || 3306, user: myUser, password: myPass, database: myDb, ssl: mySsl, createDatabase: myCreateDb }
              : undefined,
          notes: dbNotes,
        }),
      });
      notify('تم إنشاء وربط قاعدة البيانات وتهيئة جداولها بنجاح', 'success');
      setDbModal(false);
      setDbName('');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const executeSwitch = async () => {
    if (!switchTarget) return;
    try {
      await apiFetch('/api/databases/switch', {
        method: 'POST',
        body: JSON.stringify({ profileId: switchTarget.id }),
      });
      notify(`تم التبديل إلى قاعدة (${switchTarget.name}) — يرجى تسجيل الدخول على القاعدة الجديدة`, 'success');
      setSwitchTarget(null);
      onRequireRelogin();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const executeClone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloneSrc || !cloneDst || cloneSrc === cloneDst) {
      notify('اختر قاعدتي مصدر ووجهة مختلفتين', 'warning');
      return;
    }
    setCloning(true);
    try {
      const res = await apiFetch('/api/databases/clone', {
        method: 'POST',
        body: JSON.stringify({ sourceId: cloneSrc, targetId: cloneDst }),
      });
      notify(`تم ترحيل البيانات بنجاح (${res.counts?.employees || 0} موظف، ${res.counts?.attendance_logs || 0} سجل حضور)`, 'success');
      setCloneModal(false);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setCloning(false);
    }
  };

  const onSqliteFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    setImpBase64(btoa(binary));
    if (!impName) setImpName(file.name.replace(/\.sqlite(\.enc)?$/i, ''));
  };

  const submitImportSqlite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!impBase64) return notify('اختر ملف قاعدة بيانات أولاً', 'warning');
    try {
      const res = await apiFetch('/api/databases/import-sqlite', {
        method: 'POST',
        body: JSON.stringify({ name: impName, base64Data: impBase64, decryptPassword: impPass || undefined }),
      });
      notify(`تم استيراد القاعدة "${res.profile.name}" بنجاح`, 'success');
      setImpModal(false);
      setImpBase64('');
      setImpPass('');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const addPeer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/sync/peers', {
        method: 'POST',
        body: JSON.stringify({
          name: peerName,
          server_type: peerType,
          base_url: peerUrl,
          sync_secret: peerSecret,
          auto_sync: true,
        }),
      });
      notify('تمت إضافة الخادم النظير للمزامنة التلقائية', 'success');
      setPeerModal(false);
      setPeerName('');
      setPeerUrl('');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const syncPeerNow = async (id: number) => {
    try {
      const res = await apiFetch(`/api/sync/peers/${id}/sync`, { method: 'POST' });
      notify(`المزامنة مكتملة: إرسال ${res.pushed}، استلام ${res.pulled}`, 'success');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const runSyncAll = async () => {
    setSyncingAll(true);
    try {
      await apiFetch('/api/sync/run-all', { method: 'POST' });
      notify('اكتملت دورة المزامنة التلقائية مع جميع الخوادم', 'success');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSyncingAll(false);
    }
  };

  const saveSyncInterval = async () => {
    try {
      await apiFetch('/api/sync/interval', { method: 'POST', body: JSON.stringify({ intervalSec }) });
      notify(`تم ضبط فاصل المزامنة التلقائية كل ${intervalSec} ثانية`, 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const runAudit = async () => {
    setRunningAudit(true);
    try {
      const res = await apiFetch('/api/databases/audit');
      setAuditResults(res.results || []);
      setAuditCheckedAt(res.checkedAt || '');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setRunningAudit(false);
    }
  };

  const runRepair = async (onlyId?: string) => {
    try {
      const res = await apiFetch('/api/databases/repair', {
        method: 'POST',
        body: JSON.stringify(onlyId ? { onlyId } : {}),
      });
      notify(`تم إصلاح ${res.fixedCount} بند تلقائياً (أُخذت نسخة احتياطية: ${res.backupFile})`, 'success');
      runAudit();
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const createBackup = async () => {
    try {
      const bk = await apiFetch('/api/databases/backups', {
        method: 'POST',
        body: JSON.stringify({ label: bkLabel, encryptPassword: bkPass || undefined }),
      });
      notify(`تم إنشاء النسخة الاحتياطية: ${bk.fileName}`, 'success');
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const exportInstantBackup = async () => {
    try {
      const qs = bkPass ? `?password=${encodeURIComponent(bkPass)}` : '';
      await apiDownloadBlob(`/api/databases/backups/export${qs}`, bkPass ? 'backup.sqlite.enc' : 'backup.sqlite');
      notify('بدأ تحميل النسخة الاحتياطية', 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const downloadHostingPackage = async (withData: boolean) => {
    setDownloadingPkg(true);
    try {
      const qs = withData ? '?includeData=1' : '';
      const fname = withData ? 'tcms-hosting-with-data.zip' : 'tcms-hosting-package.zip';
      await apiDownloadBlob(`/api/system/hosting-package${qs}`, fname);
      notify('بدأ تحميل حزمة الاستضافة الجاهزة للرفع (.zip)', 'success');
    } catch (err: any) {
      notify(err.message || 'تعذر تجهيز حزمة الاستضافة', 'error');
    } finally {
      setDownloadingPkg(false);
    }
  };

  const executeDelete = async () => {
    if (!delTarget) return;
    try {
      if (delTarget.type === 'db') await apiFetch(`/api/databases/${delTarget.id}`, { method: 'DELETE' });
      else if (delTarget.type === 'peer') await apiFetch(`/api/sync/peers/${delTarget.id}`, { method: 'DELETE' });
      else await apiFetch(`/api/databases/backups/${encodeURIComponent(delTarget.id)}`, { method: 'DELETE' });
      notify('تم الحذف بنجاح', 'success');
      setDelTarget(null);
      loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const locLabel = (loc: string) =>
    loc === 'local' ? 'سيرفر محلي' : loc === 'hosting' ? 'استضافة مشتركة' : loc === 'vps' ? 'خادم VPS' : 'سحابي';

  return (
    <div className="space-y-4">
      {/* Health & Subtabs Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('dbs')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border ${
              subTab === 'dbs' ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Database className="w-4 h-4" />
            قواعد البيانات ({profiles.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('sync')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border ${
              subTab === 'sync' ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
            }`}
          >
            <RefreshCw className="w-4 h-4" />
            المزامنة بين الخوادم ({syncData?.peers?.length || 0})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('audit');
              if (auditResults.length === 0) runAudit();
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border ${
              subTab === 'audit' ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
            }`}
          >
            <ShieldAlert className="w-4 h-4" />
            التدقيق والإصلاح
          </button>
          <button
            type="button"
            onClick={() => setSubTab('backups')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border ${
              subTab === 'backups' ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
            }`}
          >
            <HardDrive className="w-4 h-4" />
            النسخ الاحتياطي والاستضافة
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs">
          {health && (
            <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-mono ${health.ok ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
              <Activity className="w-3.5 h-3.5" />
              {health.version} ({health.latencyMs}ms)
            </div>
          )}
        </div>
      </div>

      {/* TAB 1: DATABASES */}
      {subTab === 'dbs' && (
        <div className="space-y-4">
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDbModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white"
              >
                <Plus className="w-4 h-4" />
                إنشاء / ربط قاعدة بيانات (SQLite / MySQL)
              </button>
              <button
                type="button"
                onClick={() => {
                  setCloneSrc(activeDbId);
                  setCloneDst(profiles.find((p) => p.id !== activeDbId)?.id || '');
                  setCloneModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ArrowLeftRight className="w-4 h-4" />
                نسخ / ترحيل بين القواعد
              </button>
              <button
                type="button"
                onClick={() => setImpModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Upload className="w-4 h-4" />
                استيراد ملف SQLite / مشفر
              </button>
              <button
                type="button"
                disabled={downloadingPkg}
                onClick={() => downloadHostingPackage(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60"
              >
                <Package className="w-4 h-4" />
                {downloadingPkg ? 'جاري التجهيز...' : 'تحميل حزمة الاستضافة (.zip)'}
              </button>
            </div>
          )}

          {loading ? (
            <TableSkeleton rows={3} cols={4} />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {profiles.map((p) => {
                const isActive = p.id === activeDbId;
                return (
                  <div
                    key={p.id}
                    className={`rounded-2xl border p-4 flex flex-col justify-between gap-4 bg-white dark:bg-slate-900 ${
                      isActive ? 'border-blue-500 ring-1 ring-blue-500/30' : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-slate-900 dark:text-slate-100">{p.name}</div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {p.engine.toUpperCase()} • {locLabel(p.locationType)}
                          </div>
                        </div>
                        {isActive && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900 text-[11px] font-bold">
                            <CheckCircle2 className="w-3 h-3" />
                            نشطة حالياً
                          </span>
                        )}
                      </div>

                      <div className="mt-3 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all" dir="ltr">
                        {p.engine === 'sqlite'
                          ? `file: ${p.sqliteFile || 'local.sqlite'}`
                          : `mysql://${p.mysql?.user}@${p.mysql?.host}:${p.mysql?.port}/${p.mysql?.database}${p.mysql?.ssl ? '?ssl=1' : ''}`}
                      </div>
                      {p.notes && <p className="text-xs text-slate-500 mt-2">{p.notes}</p>}
                    </div>

                    {isAdmin && (
                      <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                        {!isActive ? (
                          <button
                            type="button"
                            onClick={() => setSwitchTarget(p)}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white"
                          >
                            تفعيل والاتصال بها
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">متصلة حالياً بالخادم</span>
                        )}
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => setDelTarget({ type: 'db', id: p.id, label: p.name })}
                            className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                            aria-label="حذف"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MULTI-SERVER SYNC */}
      {subTab === 'sync' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                سجل التغييرات المسجلة: <span className="font-mono text-blue-600">{syncData?.totalChangelog || 0}</span>
              </div>
              {isAdmin && (
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-500">المزامنة التلقائية كل:</span>
                  <input
                    type="number"
                    min={15}
                    max={86400}
                    value={intervalSec}
                    onChange={(e) => setIntervalSec(Number(e.target.value))}
                    className="w-20 px-2 py-1 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <span className="text-slate-500">ثانية</span>
                  <button type="button" onClick={saveSyncInterval} className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 font-bold hover:bg-slate-300 dark:hover:bg-slate-700">
                    ضبط
                  </button>
                </div>
              )}
            </div>

            {isAdmin && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={syncingAll}
                  onClick={runSyncAll}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
                  مزامنة الكل الآن
                </button>
                <button
                  type="button"
                  onClick={() => setPeerModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <Plus className="w-4 h-4" />
                  ربط خادم نظير (Local / VPS / استضافة)
                </button>
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            {!syncData?.peers?.length ? (
              <EmptyState icon={Server} title="لا توجد خوادم مزامنة مرتبطة" description="أضف عنوان الخادم الآخر (محلي أو VPS أو استضافة) ومفتاح المزامنة المشترك لضمان استمرارية العمل ثنائياً." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4 text-right font-semibold">اسم الخادم</th>
                      <th className="py-3 px-4 text-right font-semibold">النوع</th>
                      <th className="py-3 px-4 text-right font-semibold">الرابط</th>
                      <th className="py-3 px-4 text-right font-semibold">الحالة / آخر مزامنة</th>
                      <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {syncData.peers.map((p: any) => (
                      <tr key={p.id}>
                        <td className="py-3 px-4 font-bold">{p.name}</td>
                        <td className="py-3 px-4 text-xs">{locLabel(p.server_type)}</td>
                        <td className="py-3 px-4 font-mono text-xs" dir="ltr">{p.base_url}</td>
                        <td className="py-3 px-4 text-xs">
                          {(() => {
                            const st = String(p.status || '').toLowerCase();
                            const badgeCls =
                              st === 'online'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900'
                                : st === 'error'
                                ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900'
                                : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400';
                            const label =
                              st === 'online'
                                ? 'متصل'
                                : st === 'error'
                                ? 'خطأ اتصال'
                                : st === 'offline'
                                ? 'غير متصل'
                                : 'غير مفحوص';
                            return <span className={`px-2 py-0.5 rounded-md border font-semibold ${badgeCls}`}>{label}</span>;
                          })()}
                          {p.last_sync_at && <div className="font-mono text-[10px] text-slate-400 mt-0.5">{p.last_sync_at.slice(0, 19).replace('T', ' ')}</div>}
                          {p.last_error && <div className="text-[11px] text-rose-500 mt-0.5">{p.last_error}</div>}
                        </td>
                        <td className="py-3 px-4 text-left">
                          {isAdmin && (
                            <div className="inline-flex items-center gap-1.5">
                              <button type="button" onClick={() => syncPeerNow(p.id)} className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold">
                                مزامنة الآن
                              </button>
                              <button type="button" onClick={() => setDelTarget({ type: 'peer', id: String(p.id), label: p.name })} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30" aria-label="حذف">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {syncData?.recentChanges?.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-200 mb-2">أحدث أحداث سجل التغييرات للمزامنة</div>
              <div className="overflow-x-auto max-h-60">
                <table className="w-full text-xs">
                  <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2 px-3 text-right">#</th>
                      <th className="py-2 px-3 text-right">الجدول</th>
                      <th className="py-2 px-3 text-right">المعرف الموحد (UID)</th>
                      <th className="py-2 px-3 text-right">العملية</th>
                      <th className="py-2 px-3 text-right">العقدة</th>
                      <th className="py-2 px-3 text-right">التوقيت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {syncData.recentChanges.map((c: any) => (
                      <tr key={c.id}>
                        <td className="py-1.5 px-3">{c.id}</td>
                        <td className="py-1.5 px-3">{c.table_name}</td>
                        <td className="py-1.5 px-3">{c.record_uid}</td>
                        <td className="py-1.5 px-3">{c.operation}</td>
                        <td className="py-1.5 px-3">{c.origin_node}</td>
                        <td className="py-1.5 px-3">{String(c.updated_at).slice(0, 19).replace('T', ' ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: AUDIT & REPAIR */}
      {subTab === 'audit' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">فحص سلامة وتكامل قاعدة البيانات وجميع الجداول (22 جدولاً)</h4>
              <p className="text-xs text-slate-500 mt-0.5">{auditCheckedAt ? `آخر فحص: ${auditCheckedAt.slice(0, 19).replace('T', ' ')}` : 'يتحقق من سلامة المحرك، وجود جميع الجداول، السجلات اليتيمة، التكرارات، والتواريخ.'}</p>
            </div>
            {isAdmin && (
              <div className="flex items-center gap-2">
                <button type="button" disabled={runningAudit} onClick={runAudit} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white">
                  <RefreshCw className={`w-3.5 h-3.5 ${runningAudit ? 'animate-spin' : ''}`} />
                  إعادة الفحص
                </button>
                {auditResults.some((r) => r.count > 0 && r.fixable) && (
                  <button type="button" onClick={() => runRepair()} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white">
                    <Wrench className="w-3.5 h-3.5" />
                    إصلاح الكل مع نسخة احتياطية
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
            {auditResults.map((r) => (
              <div key={r.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                      r.level === 'ok'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900'
                        : r.level === 'info'
                        ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900'
                        : r.level === 'err'
                        ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900'
                        : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900'
                    }`}>
                      {r.level === 'ok' ? 'سليم' : r.level === 'info' ? (r.count > 0 ? `${r.count} للمعلومة` : 'إحصائيات') : `${r.count} ملاحظة`}
                    </span>
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{r.title}</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 break-words">{r.detail}</p>
                </div>
                {r.count > 0 && r.fixable && isAdmin && (
                  <button type="button" onClick={() => runRepair(r.id)} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white">
                    إصلاح هذا البند
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: ENCRYPTED BACKUPS */}
      {subTab === 'backups' && (
        <div className="space-y-4">
          {isAdmin && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100">إنشاء أو تنزيل نسخة احتياطية (مع خيار تشفير AES-256-GCM)</div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <input type="text" value={bkLabel} onChange={(e) => setBkLabel(e.target.value)} placeholder="وسم النسخة (manual)" className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                    <input type="password" value={bkPass} onChange={(e) => setBkPass(e.target.value)} placeholder="كلمة مرور التشفير (اختياري)" className="w-full pr-8 pl-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                  </div>
                  <button type="button" onClick={createBackup} className="px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white">
                    حفظ نسخة على الخادم
                  </button>
                  <button type="button" onClick={exportInstantBackup} className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white">
                    <Download className="w-3.5 h-3.5" />
                    تنزيل فوري على جهازي
                  </button>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/60 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                    <Package className="w-4 h-4 text-emerald-600" />
                    تصدير حزمة الاستضافة الجاهزة للرفع (.zip)
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    تتضمن نسخة الإنتاج المبنية (dist) وملفات الخادم والواجهة وجسر البصمة ودليل النشر (DEPLOY_HOSTING.txt)، مع استبعاد الملفات المؤقتة و node_modules.
                  </p>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeDbInZip}
                      onChange={(e) => setIncludeDbInZip(e.target.checked)}
                      className="rounded"
                    />
                    تضمين ملفات قواعد البيانات الحالية (data/dbs) لنقل البيانات مباشرة مع الحزمة
                  </label>
                </div>
                <button
                  type="button"
                  disabled={downloadingPkg}
                  onClick={() => downloadHostingPackage(includeDbInZip)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 disabled:opacity-60"
                >
                  <Download className="w-4 h-4" />
                  {downloadingPkg ? 'جاري ضغط الحزمة...' : 'تحميل حزمة الاستضافة (.zip)'}
                </button>
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            {backups.length === 0 ? (
              <EmptyState icon={HardDrive} title="لا توجد نسخ احتياطية محفوظة" description="أنشئ نسخة احتياطية لحفظ لقطة كاملة من قاعدة البيانات على الخادم." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4 text-right font-semibold">اسم الملف</th>
                      <th className="py-3 px-4 text-right font-semibold">التشفير</th>
                      <th className="py-3 px-4 text-right font-semibold">الحجم</th>
                      <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {backups.map((b) => (
                      <tr key={b.fileName}>
                        <td className="py-3 px-4 font-mono text-xs font-bold">{b.fileName}</td>
                        <td className="py-3 px-4 text-xs">{b.encrypted ? 'AES-256-GCM مشفر' : 'SQLite قياسي'}</td>
                        <td className="py-3 px-4 font-mono text-xs">{(b.sizeBytes / 1024).toFixed(1)} KB</td>
                        <td className="py-3 px-4 font-mono text-xs">{String(b.createdAt).slice(0, 19).replace('T', ' ')}</td>
                        <td className="py-3 px-4 text-left">
                          {isAdmin && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => apiDownloadBlob(`/api/databases/backups/download/${encodeURIComponent(b.fileName)}`, b.fileName)}
                                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                تنزيل
                              </button>
                              <button
                                type="button"
                                onClick={() => setDelTarget({ type: 'backup', id: b.fileName, label: b.fileName })}
                                className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                aria-label="حذف"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Create/Link DB */}
      <Modal open={dbModal} title="إنشاء أو ربط قاعدة بيانات جديدة" onClose={() => setDbModal(false)} maxWidth="max-w-2xl">
        <form onSubmit={createDb} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">اسم تعريفي للقاعدة</label>
              <input type="text" value={dbName} onChange={(e) => setDbName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="قاعدة الفرع الرئيسي - VPS" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">موقع الخادم</label>
              <select value={dbLoc} onChange={(e) => setDbLoc(e.target.value as any)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                <option value="local">سيرفر محلي (Local)</option>
                <option value="hosting">استضافة (Hosting)</option>
                <option value="vps">خادم خاص (VPS)</option>
                <option value="cloud">سحابي (Cloud)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setDbEngine('sqlite')}
              className={`p-3 rounded-xl border text-right ${dbEngine === 'sqlite' ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30' : 'border-slate-200 dark:border-slate-700'}`}
            >
              <div className="font-bold text-sm">SQLite</div>
              <div className="text-[11px] text-slate-500">ملف قاعدة بيانات سريع ومستقل داخل الخادم</div>
            </button>
            <button
              type="button"
              onClick={() => setDbEngine('mysql')}
              className={`p-3 rounded-xl border text-right ${dbEngine === 'mysql' ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30' : 'border-slate-200 dark:border-slate-700'}`}
            >
              <div className="font-bold text-sm">MySQL / MariaDB</div>
              <div className="text-[11px] text-slate-500">خادم شبكي مشترك (محلي / استضافة / VPS)</div>
            </button>
          </div>

          {dbEngine === 'sqlite' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">اسم ملف SQLite (اختياري)</label>
              <input type="text" value={sqliteFile} onChange={(e) => setSqliteFile(e.target.value)} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="branch_01.sqlite" dir="ltr" />
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold mb-1">عنوان الخادم (Host / IP)</label>
                  <input type="text" value={myHost} onChange={(e) => setMyHost(e.target.value)} required className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="127.0.0.1 أو db.example.com" dir="ltr" />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">المنفذ</label>
                  <input type="number" value={myPort} onChange={(e) => setMyPort(Number(e.target.value))} required className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" dir="ltr" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">اسم المستخدم</label>
                  <input type="text" value={myUser} onChange={(e) => setMyUser(e.target.value)} required className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" dir="ltr" />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">كلمة المرور</label>
                  <input type="password" value={myPass} onChange={(e) => setMyPass(e.target.value)} className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" dir="ltr" />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">اسم القاعدة</label>
                  <input type="text" value={myDb} onChange={(e) => setMyDb(e.target.value)} required className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="tcms_db" dir="ltr" />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input type="checkbox" checked={myCreateDb} onChange={(e) => setMyCreateDb(e.target.checked)} className="rounded" />
                    إنشاء القاعدة تلقائياً إن لم تكن موجودة
                  </label>
                  <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input type="checkbox" checked={mySsl} onChange={(e) => setMySsl(e.target.checked)} className="rounded" />
                    تفعيل SSL/TLS
                  </label>
                </div>
                <button type="button" disabled={testingMysql} onClick={testMysql} className="px-3 py-1.5 rounded-lg text-xs font-bold border border-blue-300 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/30">
                  {testingMysql ? 'جاري الفحص...' : 'اختبار الاتصال أولاً'}
                </button>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">ملاحظات (اختياري)</label>
            <input type="text" value={dbNotes} onChange={(e) => setDbNotes(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDbModal(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">إنشاء وتهيئة الجداول</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Clone */}
      <Modal open={cloneModal} title="نسخ وترحيل البيانات بين قواعد البيانات" onClose={() => setCloneModal(false)}>
        <form onSubmit={executeClone} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">من القاعدة (المصدر)</label>
            <select value={cloneSrc} onChange={(e) => setCloneSrc(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.engine})</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">إلى القاعدة (الوجهة — سيتم استبدال محتواها)</label>
            <select value={cloneDst} onChange={(e) => setCloneDst(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="">— اختر القاعدة الوجهة —</option>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.engine})</option>)}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCloneModal(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" disabled={cloning} className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">
              {cloning ? 'جاري النسخ...' : 'بدء الترحيل الآن'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Import SQLite */}
      <Modal open={impModal} title="استيراد ملف قاعدة بيانات (.sqlite / .sqlite.enc)" onClose={() => setImpModal(false)}>
        <form onSubmit={submitImportSqlite} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">اسم القاعدة المستوردة</label>
            <input type="text" value={impName} onChange={(e) => setImpName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">ملف SQLite أو النسخة المشفرة</label>
            <input type="file" accept=".sqlite,.db,.enc" onChange={onSqliteFilePick} className="w-full text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">كلمة مرور فك التشفير (إذا كان الملف مشفراً)</label>
            <input type="password" value={impPass} onChange={(e) => setImpPass(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImpModal(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">استيراد وتثبيت</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Add Sync Peer */}
      <Modal open={peerModal} title="إضافة خادم مزامنة نظير" onClose={() => setPeerModal(false)}>
        <form onSubmit={addPeer} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">اسم الخادم</label>
            <input type="text" value={peerName} onChange={(e) => setPeerName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="سيرفر الاستضافة السحابي" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">نوع الاستضافة</label>
            <select value={peerType} onChange={(e) => setPeerType(e.target.value as any)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="vps">خادم VPS</option>
              <option value="hosting">استضافة ويب (Hosting)</option>
              <option value="local">سيرفر محلي (LAN/WAN)</option>
              <option value="cloud">سحابي</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">رابط الخادم الأساسي (URL)</label>
            <input type="url" value={peerUrl} onChange={(e) => setPeerUrl(e.target.value)} required className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="https://attendance.company.com" dir="ltr" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">مفتاح المزامنة المشترك (X-Sync-Secret)</label>
            <div className="flex gap-2">
              <input type="text" value={peerSecret} onChange={(e) => setPeerSecret(e.target.value)} required className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" dir="ltr" />
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(peerSecret).then(() => notify('تم نسخ المفتاح', 'info'))}
                className="px-2.5 rounded-lg border border-slate-300 dark:border-slate-700"
                title="نسخ"
              >
                <Copy className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPeerModal(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ وربط الخادم</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(switchTarget)}
        title="تبديل قاعدة البيانات النشطة"
        message={`هل تريد التحويل للعمل على قاعدة "${switchTarget?.name || ''}"؟ سيتم إغلاق الجلسات الحالية وسيُطلب إعادة تسجيل الدخول على القاعدة المستهدفة.`}
        confirmLabel="تأكيد التبديل"
        onCancel={() => setSwitchTarget(null)}
        onConfirm={executeSwitch}
      />

      <ConfirmDialog
        open={Boolean(delTarget)}
        title="تأكيد الحذف"
        message={`هل تريد حذف "${delTarget?.label || ''}"؟`}
        danger
        onCancel={() => setDelTarget(null)}
        onConfirm={executeDelete}
      />
    </div>
  );
}
