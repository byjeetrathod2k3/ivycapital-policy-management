import crypto from 'node:crypto';

export interface EncryptedPayload {
  ciphertext: string; // base64
  iv: string; // base64
  authTag: string; // base64
  keyVersion: string;
}

function resolveKey(keyHex: string): Buffer {
  const clean = keyHex.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error('Encryption key must be a 64-character hex string (32 bytes for AES-256-GCM)');
  }
  return Buffer.from(clean, 'hex');
}

export function encryptSensitiveValue(
  plaintext: string,
  masterKeyHex: string,
  keyVersion = 'v1',
): EncryptedPayload {
  const key = resolveKey(masterKeyHex);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion,
  };
}

export function decryptSensitiveValue(
  payload: EncryptedPayload,
  masterKeyHex: string,
): string {
  const key = resolveKey(masterKeyHex);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(payload.iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function sha256Buffer(data: Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function sha256Text(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function maskPan(pan: string | null | undefined): string | null {
  if (!pan) return null;
  const clean = pan.trim().toUpperCase();
  if (clean.length < 4) return '****';
  return `${clean.slice(0, 2)}******${clean.slice(-2)}`;
}

export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `${'*'.repeat(Math.max(2, digits.length - 4))}${digits.slice(-4)}`;
}

export function maskDob(dob: string | Date | null | undefined): string | null {
  if (!dob) return null;
  const iso = typeof dob === 'string' ? dob : dob.toISOString();
  const year = iso.slice(0, 4);
  return `**/**/${year}`;
}
