import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';

const SALT = 'blxckchat-byok-v1';

let warnedFallback = false;

function deriveKey(): Buffer {
  const dedicated = process.env.BYOK_SETTINGS_ENCRYPTION_KEY?.trim();
  if (dedicated) {
    return scryptSync(dedicated, SALT, 32);
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceKey) {
    if (!warnedFallback) {
      warnedFallback = true;
      console.warn(
        '[BYOK Crypto] BYOK_SETTINGS_ENCRYPTION_KEY is not set; falling back to SUPABASE_SERVICE_ROLE_KEY. Configure a dedicated BYOK_SETTINGS_ENCRYPTION_KEY.',
      );
    }
    return scryptSync(serviceKey, SALT, 32);
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('BYOK_SETTINGS_ENCRYPTION_KEY is required in production');
  }
  return scryptSync('blxckchat-dev-only-key', SALT, 32);
}

export function encryptSettingsPayload(plain: string): string {
  const key = deriveKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

export function decryptSettingsPayload(blob: string): string {
  const key = deriveKey();
  const buf = Buffer.from(blob, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}