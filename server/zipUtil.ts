import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

export interface ZipEntryInput {
  name: string;
  data: Buffer;
  mtime?: Date;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const mins = date.getMinutes();
  const secs = Math.floor(date.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((mins & 0x3f) << 5) | (secs & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

export function createZipBuffer(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const raw = entry.data;
    const crc = crc32(raw);
    const deflated = raw.length > 0 ? zlib.deflateRawSync(raw, { level: 6 }) : raw;
    const useDeflate = raw.length > 0 && deflated.length < raw.length;
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const { dosTime, dosDate } = toDosTimeDate(entry.mtime || new Date());

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, payload);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function walkDirectoryEntries(absDir: string, zipPrefix: string, out: ZipEntryInput[]): void {
  if (!fs.existsSync(absDir)) return;
  const items = fs.readdirSync(absDir, { withFileTypes: true });
  for (const item of items) {
    if (item.name === '.DS_Store' || item.name === 'Thumbs.db' || item.name.endsWith('.log')) continue;
    const full = path.join(absDir, item.name);
    const rel = `${zipPrefix}/${item.name}`;
    if (item.isDirectory()) {
      walkDirectoryEntries(full, rel, out);
    } else if (item.isFile()) {
      const stat = fs.statSync(full);
      out.push({ name: rel, data: fs.readFileSync(full), mtime: stat.mtime });
    }
  }
}

const HOSTING_README = `======================================================================
TCMS Enterprise - دليل نشر وتشغيل النظام على الاستضافة أو خادم VPS
======================================================================

محتويات الحزمة الضرورية:
- dist/          : واجهة الويب المبنية والجاهزة للتشغيل الفوري
- server.ts      : نقطة تشغيل الخادم الموحد (الواجهة + واجهة API)
- server/        : محرك قواعد البيانات (SQLite / MySQL) والمزامنة والأمان
- public/        : ملف جسر أجهزة البصمة zk_bridge.py
- src/           : الكود المصدري للواجهة (في حال رغبت بإعادة البناء)
- package.json   : تعريف الحزم وأوامر التشغيل
- .env.example   : نموذج متغيرات البيئة

خطوات التشغيل السريع على الاستضافة أو VPS:
----------------------------------------------------------------------
1) رفع الملفات وفك الضغط داخل مجلد المشروع على الخادم.

2) تثبيت الحزم المطلوبة:
   - للتشغيل المباشر باستخدام نسخة dist/ الجاهزة (أخف وأسرع):
       npm install --omit=dev
   - أو لتثبيت جميع الحزم (إذا أردت استخدام أوامر التطوير أو إعادة البناء):
       npm install

3) إعداد ملف البيئة (اختياري):
   انسخ .env.example إلى .env وعدّل القيم المناسبة لخادمك:
       cp .env.example .env
   أهم المتغيرات:
       NODE_ENV=production
       PORT=3000                 (أو المنفذ المخصص من الاستضافة)
       TCMS_DATA_DIR=./data      (مجلد حفظ قواعد SQLite والنسخ الاحتياطية)
       TCMS_MASTER_KEY=...       (مفتاح سري 32+ حرف لتشفير بيانات الاتصال)
       TCMS_SYNC_SECRET=...      (مفتاح مشترك للمزامنة التلقائية مع خوادم أخرى)

4) تشغيل النظام:
   - على Node.js 22 أو أحدث (موصى به):
       npm start
   - على Node.js 18 أو 20 (بعد npm install):
       npm run start:tsx
   - للتشغيل الدائم بالخلفية عبر PM2:
       pm2 start server.ts --name tcms-enterprise --interpreter node
       pm2 save

5) التحقق بعد التشغيل:
   افتح رابط الموقع في المتصفح:
   - عند التشغيل لأول مرة بدون بيانات، سيظهر معالج إنشاء حساب مدير النظام.
   - يمكنك من تبويب (قواعد البيانات والمزامنة) إنشاء/ربط قواعد SQLite أو MySQL
     وتفعيل المزامنة التلقائية بين السيرفر المحلي والاستضافة و VPS.

ملاحظة لإعادة بناء الواجهة بعد أي تعديل مستقبلي:
   npm install && npm run build
======================================================================
`;

export function buildHostingPackageZip(options: {
  rootDir: string;
  dataDir: string;
  includeData?: boolean;
}): { buffer: Buffer; fileCount: number } {
  const { rootDir, dataDir, includeData = false } = options;
  const entries: ZipEntryInput[] = [];

  const rootFiles = [
    'server.ts',
    'package.json',
    'tsconfig.json',
    'vite.config.ts',
    'index.html',
    '.env.example',
    '.gitignore',
    'metadata.json',
  ];

  for (const file of rootFiles) {
    const full = path.join(rootDir, file);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      entries.push({
        name: file,
        data: fs.readFileSync(full),
        mtime: fs.statSync(full).mtime,
      });
    }
  }

  walkDirectoryEntries(path.join(rootDir, 'dist'), 'dist', entries);
  walkDirectoryEntries(path.join(rootDir, 'server'), 'server', entries);
  walkDirectoryEntries(path.join(rootDir, 'public'), 'public', entries);
  walkDirectoryEntries(path.join(rootDir, 'src'), 'src', entries);

  if (includeData && fs.existsSync(dataDir)) {
    const regFile = path.join(dataDir, 'registry.json');
    if (fs.existsSync(regFile) && fs.statSync(regFile).isFile()) {
      entries.push({
        name: 'data/registry.json',
        data: fs.readFileSync(regFile),
        mtime: fs.statSync(regFile).mtime,
      });
    }
    walkDirectoryEntries(path.join(dataDir, 'dbs'), 'data/dbs', entries);
  }

  entries.push({
    name: 'DEPLOY_HOSTING.txt',
    data: Buffer.from(HOSTING_README, 'utf8'),
    mtime: new Date(),
  });

  return {
    buffer: createZipBuffer(entries),
    fileCount: entries.length,
  };
}
