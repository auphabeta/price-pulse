import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_VERSION = 'v1';

let ephemeralFallbackKey: Buffer | null = null;

function resolvePrimaryEncryptionKey(): Buffer {
  const dedicatedSecret = process.env.AI_KEY_ENCRYPTION_SECRET?.trim();
  if (dedicatedSecret) {
    return crypto.scryptSync(dedicatedSecret, 'jiamai-radar-ai-key-v1', 32);
  }

  // Derive a stable server-only key from Cloud SQL credentials shared identically
  // across both dev and production containers so encrypted keys remain decryptable
  // after redeployments even if AI_KEY_ENCRYPTION_SECRET is not customized.
  const stableDbMaterial = [process.env.SQL_PASSWORD, process.env.SQL_DB_NAME]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join('|');

  if (stableDbMaterial) {
    return crypto
      .createHmac('sha256', 'jiamai-radar-server-envelope-v2')
      .update(stableDbMaterial)
      .digest();
  }

  if (!ephemeralFallbackKey) {
    console.warn(
      '[crypto] AI_KEY_ENCRYPTION_SECRET is not configured; using ephemeral in-memory key for this process.'
    );
    ephemeralFallbackKey = crypto.randomBytes(32);
  }
  return ephemeralFallbackKey;
}

function resolveLegacyEncryptionKey(): Buffer | null {
  if (process.env.AI_KEY_ENCRYPTION_SECRET?.trim()) return null;
  const legacyMaterial = [
    process.env.SQL_PASSWORD,
    process.env.SQL_HOST,
    process.env.SQL_DB_NAME,
    process.env.GEMINI_API_KEY,
  ]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join('|');
  if (!legacyMaterial) return null;
  return crypto
    .createHmac('sha256', 'jiamai-radar-server-envelope-v1')
    .update(legacyMaterial)
    .digest();
}

function decryptWithKey(iv: Buffer, authTag: Buffer, encrypted: Buffer, key: Buffer): string {
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

export function encryptApiKey(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) return '';

  const key = resolvePrimaryEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    KEY_VERSION,
    iv.toString('base64'),
    authTag.toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
}

export function decryptApiKey(payload: string): string {
  const clean = payload.trim();
  if (!clean) return '';

  const parts = clean.split(':');
  if (parts.length !== 4 || parts[0] !== KEY_VERSION) {
    throw new Error('已保存的第三方 API Key 加密格式无效，请重新填写并保存。');
  }

  const [, ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const encrypted = Buffer.from(dataB64, 'base64');

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('已保存的第三方 API Key 密文校验失败，请重新填写并保存。');
  }

  try {
    return decryptWithKey(iv, authTag, encrypted, resolvePrimaryEncryptionKey());
  } catch {
    const legacyKey = resolveLegacyEncryptionKey();
    if (legacyKey) {
      try {
        return decryptWithKey(iv, authTag, encrypted, legacyKey);
      } catch {
        // fall through
      }
    }
    throw new Error('无法解密已保存的第三方 API Key（服务端加密密钥可能已变更），请重新输入并保存。');
  }
}

export function maskApiKey(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) return '';
  if (clean.length <= 8) {
    return `${clean.slice(0, 2)}••••${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 4)}••••••${clean.slice(-4)}`;
}
