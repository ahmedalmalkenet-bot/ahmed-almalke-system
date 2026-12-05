import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const KEY_FILE = path.join(DATA_DIR, '.node_key');

let cachedMasterKey: Buffer | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function getMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;
  const envKey = process.env.TCMS_MASTER_KEY;
  if (envKey && envKey.trim().length >= 16) {
    cachedMasterKey = crypto.createHash('sha256').update(envKey.trim()).digest();
    return cachedMasterKey;
  }
  ensureDataDir();
  if (fs.existsSync(KEY_FILE)) {
    const raw = fs.readFileSync(KEY_FILE, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(raw)) {
      cachedMasterKey = Buffer.from(raw, 'hex');
      return cachedMasterKey;
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, generated.toString('hex'), { mode: 0o600 });
  cachedMasterKey = generated;
  return cachedMasterKey;
}

export function encryptSecret(plainText: string): string {
  if (!plainText) return '';
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptSecret(cipherText: string): string {
  if (!cipherText) return '';
  if (!cipherText.startsWith('v1:')) return cipherText;
  const parts = cipherText.split(':');
  if (parts.length !== 4) return '';
  const [, ivHex, tagHex, dataHex] = parts;
  const key = getMasterKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plain = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return plain.toString('utf8');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored) return false;
  if (stored.startsWith('scrypt$')) {
    const [, salt, hash] = stored.split('$');
    if (!salt || !hash) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const target = Buffer.from(hash, 'hex');
    if (derived.length !== target.length) return false;
    return crypto.timingSafeEqual(derived, target);
  }
  // Backward compatibility with imported legacy SQLite databases from TCMS HTML edition (salt$sha256)
  if (stored.includes('$')) {
    const [salt, hash] = stored.split('$');
    if (!salt || !hash) return false;
    const digest = crypto.createHash('sha256').update(`${salt}:${password}`).digest();
    const target = Buffer.from(hash, 'hex');
    if (digest.length !== target.length) return false;
    return crypto.timingSafeEqual(digest, target);
  }
  return false;
}

export function generateToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function generateApiKey(): { rawKey: string; keyPrefix: string; keyHash: string } {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `tcms_live_${randomPart}`;
  const keyPrefix = rawKey.slice(0, 16);
  const keyHash = hashSha256(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function hashSha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

// Compatible with TCMSENC1 encrypted SQLite backup format
const ENC_MAGIC = Buffer.from('TCMSENC1', 'utf8');

export function encryptBackupBuffer(plainBytes: Uint8Array, password: string): Buffer {
  const iter = 250000;
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(password, salt, iter, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plainBytes), cipher.final()]);
  const tag = cipher.getAuthTag();
  // WebCrypto AES-GCM appends 16-byte tag to ciphertext
  const iterBuf = Buffer.alloc(4);
  iterBuf.writeUInt32BE(iter, 0);
  return Buffer.concat([ENC_MAGIC, iterBuf, salt, iv, ct, tag]);
}

export function decryptBackupBuffer(buf: Buffer, password: string): Buffer {
  if (buf.length < 56 || !buf.subarray(0, 8).equals(ENC_MAGIC)) {
    throw new Error('ملف النسخة الاحتياطية غير مشفر بصيغة TCMSENC1');
  }
  const iter = buf.readUInt32BE(8);
  const salt = buf.subarray(12, 28);
  const iv = buf.subarray(28, 40);
  const body = buf.subarray(40);
  const ct = body.subarray(0, body.length - 16);
  const tag = body.subarray(body.length - 16);
  const key = crypto.pbkdf2Sync(password, salt, iter, 32, 'sha256');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}
