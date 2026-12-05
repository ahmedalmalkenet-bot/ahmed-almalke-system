import React, { useCallback, useEffect, useState } from 'react';
import { Cpu, DownloadCloud, FileUp, Plus, Trash2, Wifi } from 'lucide-react';
import { apiFetch } from '../api/client';
import { ConfirmDialog, EmptyState, Modal, TableSkeleton } from './UiPrimitives';

interface Props {
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function DevicesView({ canAdd, canEdit, canDelete, notify }: Props) {
  const [devices, setDevices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [delTarget, setDelTarget] = useState<any>(null);

  const [name, setName] = useState('');
  const [model, setModel] = useState('ZKTeco');
  const [ip, setIp] = useState('192.168.1.201');
  const [port, setPort] = useState(4370);
  const [location, setLocation] = useState('');

  const [bridgeHost, setBridgeHost] = useState('http://127.0.0.1:8765');
  const [bridgeOnline, setBridgeOnline] = useState<boolean | null>(null);
  const [pullingId, setPullingId] = useState<number | null>(null);
  const [usbText, setUsbText] = useState('');
  const [usbDevId, setUsbDevId] = useState('0');
  const [importingUsb, setImportingUsb] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setDevices(await apiFetch('/api/devices'));
    } catch (e: any) {
      notify(e.message || 'تعذر تحميل الأجهزة', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const checkBridge = async () => {
    try {
      const r = await fetch(`${bridgeHost.replace(/\/+$/, '')}/ping`, { signal: AbortSignal.timeout(4000) });
      const j = await r.json();
      setBridgeOnline(Boolean(j.ok));
      notify(j.ok ? 'الجسر البرمجي (zk_bridge.py) متصل وجاهز' : 'الجسر لا يستجيب بشكل صحيح', j.ok ? 'success' : 'warning');
    } catch {
      setBridgeOnline(false);
      notify('تعذر الاتصال بـ zk_bridge.py على العنوان المحدد — تأكد من تشغيله محلياً', 'warning');
    }
  };

  const addDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/devices', {
        method: 'POST',
        body: JSON.stringify({ name, model, ip_address: ip, port, location }),
      });
      notify('تمت إضافة جهاز البصمة بنجاح', 'success');
      setModalOpen(false);
      setName('');
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const removeDevice = async () => {
    if (!delTarget) return;
    try {
      await apiFetch(`/api/devices/${delTarget.id}`, { method: 'DELETE' });
      notify('تم حذف الجهاز', 'success');
      setDelTarget(null);
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const pullFromDevice = async (dev: any) => {
    setPullingId(dev.id);
    try {
      const url = `${bridgeHost.replace(/\/+$/, '')}/attendance?ip=${encodeURIComponent(dev.ip_address)}&port=${Number(dev.port) || 4370}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const data = await resp.json();
      const logs = Array.isArray(data.punches) ? data.punches : Array.isArray(data.logs) ? data.logs : null;
      if (!data.ok || !logs) {
        throw new Error(data.error || 'تعذر قراءة السجلات من جهاز البصمة');
      }
      if (logs.length === 0) {
        notify(`الجهاز ${dev.name} متصل ولا توجد حركات جديدة`, 'info');
        await apiFetch(`/api/devices/${dev.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'Online' }) });
        load();
        return;
      }
      const res = await apiFetch('/api/devices/ingest', {
        method: 'POST',
        body: JSON.stringify({
          deviceId: dev.id,
          punches: logs,
          sourceLabel: `سحب من جهاز: ${dev.name}`,
        }),
      });
      notify(`تم استيراد ${res.fresh ?? 0} بصمة جديدة ومعالجة ${res.applied ?? 0} سجل`, 'success');
      load();
    } catch (err: any) {
      notify(err.message || 'فشل السحب من الجهاز عبر الجسر', 'error');
    } finally {
      setPullingId(null);
    }
  };

  const onUsbFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setUsbText(text);
    notify(`تمت قراءة الملف (${file.name}) — اضغط استيراد لتثبيت البصمات`, 'info');
  };

  const submitUsbImport = async () => {
    if (!usbText.trim()) {
      notify('اختر ملف بصمة (.dat / .txt / .csv) أو الصق السجلات أولاً', 'warning');
      return;
    }
    setImportingUsb(true);
    try {
      const res = await apiFetch('/api/devices/ingest', {
        method: 'POST',
        body: JSON.stringify({
          deviceId: Number(usbDevId) || 0,
          rawText: usbText,
          sourceLabel: 'استيراد ملف USB',
        }),
      });
      const extraUnknown = Array.isArray(res.unknown) && res.unknown.length > 0 ? ` — ${res.unknown.length} رقم بصمة غير مرتبط بموظف` : '';
      notify(`تمت المعالجة: +${res.fresh ?? 0} بصمة جديدة (تم تطبيق ${res.applied ?? 0})${extraUnknown}`, 'success');
      setUsbText('');
      load();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setImportingUsb(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <span className="text-xs font-bold text-slate-700 dark:text-slate-200">جسر أجهزة ZKTeco المحلي:</span>
          <input
            type="url"
            value={bridgeHost}
            onChange={(e) => setBridgeHost(e.target.value)}
            className="w-56 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <button
            type="button"
            onClick={checkBridge}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Wifi className={`w-3.5 h-3.5 ${bridgeOnline === true ? 'text-emerald-600' : bridgeOnline === false ? 'text-rose-500' : ''}`} />
            فحص الجسر
          </button>
          <a
            href="/zk_bridge.py"
            download="zk_bridge.py"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
          >
            تحميل zk_bridge.py
          </a>
        </div>

        {canAdd && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            إضافة جهاز بصمة
          </button>
        )}
      </div>

      {/* Devices Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {loading ? (
          <TableSkeleton rows={4} cols={6} />
        ) : devices.length === 0 ? (
          <EmptyState icon={Cpu} title="لا توجد أجهزة مسجلة" description="أضف أجهزة البصمة عبر الشبكة للسحب المباشر أو استعمل استيراد USB أدناه." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4 text-right font-semibold">اسم الجهاز</th>
                  <th className="py-3 px-4 text-right font-semibold">الموديل</th>
                  <th className="py-3 px-4 text-right font-semibold">IP : Port</th>
                  <th className="py-3 px-4 text-right font-semibold">الموقع</th>
                  <th className="py-3 px-4 text-right font-semibold">الحالة / آخر سحب</th>
                  <th className="py-3 px-4 text-left font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {devices.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-slate-100">{d.name}</td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{d.model}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs">{d.ip_address}:{d.port}</td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{d.location || '-'}</td>
                    <td className="py-3 px-4 text-xs">
                      <span className={`px-2 py-0.5 rounded-md border font-semibold ${
                        d.status === 'Online'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900'
                          : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                      }`}>
                        {d.status === 'Online' ? 'متصل' : d.status}
                      </span>
                      {d.last_sync && <div className="font-mono text-[11px] text-slate-400 mt-0.5">{d.last_sync}</div>}
                    </td>
                    <td className="py-3 px-4 text-left">
                      <div className="inline-flex items-center gap-1.5">
                        {canEdit && (
                          <button
                            type="button"
                            disabled={pullingId === d.id}
                            onClick={() => pullFromDevice(d)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-60"
                          >
                            <DownloadCloud className="w-3.5 h-3.5" />
                            {pullingId === d.id ? 'جاري السحب...' : 'سحب السجلات'}
                          </button>
                        )}
                        {canDelete && (
                          <button type="button" onClick={() => setDelTarget(d)} className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30" aria-label="حذف">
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

      {/* USB / Text Import Panel */}
      {canAdd && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">استيراد سجلات البصمة من ملف (USB .dat / .txt / .csv)</h4>
              <p className="text-xs text-slate-500 mt-0.5">يدعم تنسيق أجهزة ZKTeco القياسي (رقم البصمة + التاريخ والوقت مفصول بمسافة أو فاصلة أو Tab).</p>
            </div>
            <div className="flex items-center gap-2">
              <select value={usbDevId} onChange={(e) => setUsbDevId(e.target.value)} className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                <option value="0">مصدر خارجي / USB</option>
                {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <FileUp className="w-3.5 h-3.5" />
                اختيار ملف
                <input type="file" accept=".dat,.txt,.csv,.log" onChange={onUsbFile} className="hidden" />
              </label>
            </div>
          </div>

          <textarea
            rows={4}
            value={usbText}
            onChange={(e) => setUsbText(e.target.value)}
            placeholder={'مثال:\n101\t2026-05-10 08:02:11\n101\t2026-05-10 16:04:50'}
            className="w-full p-3 text-xs font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            dir="ltr"
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={importingUsb}
              onClick={submitUsbImport}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60"
            >
              {importingUsb ? 'جاري المعالجة...' : 'معالجة وتثبيت البصمات'}
            </button>
          </div>
        </div>
      )}

      <Modal open={modalOpen} title="إضافة جهاز بصمة جديد" onClose={() => setModalOpen(false)}>
        <form onSubmit={addDevice} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">اسم الجهاز</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} required className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" placeholder="بوابة الإدارة الرئيسية" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">الموديل</label>
              <input type="text" value={model} onChange={(e) => setModel(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">الموقع</label>
              <input type="text" value={location} onChange={(e) => setLocation(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">عنوان IP</label>
              <input type="text" value={ip} onChange={(e) => setIp(e.target.value)} required className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" dir="ltr" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">المنفذ</label>
              <input type="number" value={port} onChange={(e) => setPort(Number(e.target.value))} required className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" dir="ltr" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700">إلغاء</button>
            <button type="submit" className="px-4 py-2 text-sm font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">حفظ الجهاز</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(delTarget)}
        title="حذف جهاز البصمة"
        message={`هل تريد حذف الجهاز "${delTarget?.name || ''}"؟`}
        danger
        onCancel={() => setDelTarget(null)}
        onConfirm={removeDevice}
      />
    </div>
  );
}
