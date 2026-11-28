import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { localAccounts, users } from '../src/db/schema.ts';

const TOKEN_PREFIX = 'local.';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const SCRYPT_KEYLEN = 64;
const USERNAME_REGEX = /^[a-z0-9_.@-]{3,64}$/;

let ephemeralSigningKey: Buffer | null = null;

function getSessionSigningKey(): Buffer {
  const configured = process.env.SESSION_SIGNING_SECRET?.trim();
  if (configured) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  if (!ephemeralSigningKey) {
    ephemeralSigningKey = crypto.randomBytes(32);
  }
  return ephemeralSigningKey;
}

function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(`scrypt:${salt}:${derived.toString('hex')}`);
    });
  });
}

function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return new Promise((resolve) => {
    const parts = storedHash.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') {
      resolve(false);
      return;
    }
    const [, salt, expectedHex] = parts;
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    crypto.scrypt(password, salt, expectedBuf.length, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err || derived.length !== expectedBuf.length) {
        resolve(false);
        return;
      }
      resolve(crypto.timingSafeEqual(derived, expectedBuf));
    });
  });
}

export interface LocalSessionUser {
  uid: string;
  username: string;
  displayName: string;
}

interface SignedPayload {
  uid: string;
  username: string;
  displayName: string;
  iat: number;
  exp: number;
}

function signSessionToken(user: LocalSessionUser): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: SignedPayload = {
    uid: user.uid,
    username: user.username,
    displayName: user.displayName,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(encodedPayload)
    .digest('base64url');
  return `${TOKEN_PREFIX}${encodedPayload}.${signature}`;
}

export function isLocalSessionToken(token: string): boolean {
  return token.startsWith(TOKEN_PREFIX);
}

export function verifyLocalSessionToken(token: string): LocalSessionUser | null {
  if (!isLocalSessionToken(token)) return null;
  const body = token.slice(TOKEN_PREFIX.length);
  const dotIdx = body.indexOf('.');
  if (dotIdx <= 0) return null;

  const encodedPayload = body.slice(0, dotIdx);
  const providedSig = body.slice(dotIdx + 1);
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(encodedPayload)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as SignedPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.uid || !parsed.username || typeof parsed.exp !== 'number' || parsed.exp <= now) {
      return null;
    }
    return {
      uid: parsed.uid,
      username: parsed.username,
      displayName: parsed.displayName || parsed.username,
    };
  } catch {
    return null;
  }
}

// Simple sliding-window in-memory rate limit for auth attempts per client IP
const authAttemptBuckets = new Map<string, number[]>();
const AUTH_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 25;

export function checkAuthRateLimit(ipKey: string): boolean {
  const now = Date.now();
  const cutoff = now - AUTH_WINDOW_MS;
  const recent = (authAttemptBuckets.get(ipKey) || []).filter((ts) => ts > cutoff);
  if (recent.length >= AUTH_MAX_ATTEMPTS) {
    authAttemptBuckets.set(ipKey, recent);
    return false;
  }
  recent.push(now);
  authAttemptBuckets.set(ipKey, recent);
  // Periodic cleanup to keep memory bounded
  if (authAttemptBuckets.size > 500) {
    for (const [k, timestamps] of authAttemptBuckets.entries()) {
      if (timestamps.every((t) => t <= cutoff)) {
        authAttemptBuckets.delete(k);
      }
    }
  }
  return true;
}

export class LocalAuthError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'LocalAuthError';
    this.statusCode = statusCode;
  }
}

function validateCredentials(rawUsername: unknown, rawPassword: unknown) {
  const usernameInput = typeof rawUsername === 'string' ? rawUsername.trim() : '';
  const normalizedUsername = usernameInput.toLowerCase();
  const password = typeof rawPassword === 'string' ? rawPassword : '';

  if (!USERNAME_REGEX.test(normalizedUsername)) {
    throw new LocalAuthError(
      '账号长度需为 3–64 位，支持英文字母、数字、邮箱符号（@ . _ -）',
      400
    );
  }
  if (password.length < 6 || password.length > 128) {
    throw new LocalAuthError('密码长度需在 6–128 位之间', 400);
  }
  return { usernameInput, normalizedUsername, password };
}

export async function registerLocalAccount(input: {
  username: unknown;
  password: unknown;
  displayName?: unknown;
}): Promise<{ token: string; user: LocalSessionUser }> {
  const { usernameInput, normalizedUsername, password } = validateCredentials(
    input.username,
    input.password
  );
  const rawDisplayName =
    typeof input.displayName === 'string' ? input.displayName.trim().slice(0, 40) : '';
  const displayName = rawDisplayName || usernameInput;

  const [existing] = await db
    .select({ username: localAccounts.username })
    .from(localAccounts)
    .where(eq(localAccounts.username, normalizedUsername))
    .limit(1);

  if (existing) {
    throw new LocalAuthError('该账号已被注册，请直接登录或更换其他账号名', 409);
  }

  const passwordHash = await hashPassword(password);
  const userUid = `local:${crypto.randomUUID()}`;

  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      uid: userUid,
      email: normalizedUsername,
      seeded: false,
    });
    await tx.insert(localAccounts).values({
      username: normalizedUsername,
      userUid,
      displayName,
      passwordHash,
    });
  });

  const user: LocalSessionUser = {
    uid: userUid,
    username: normalizedUsername,
    displayName,
  };
  return { token: signSessionToken(user), user };
}

export async function loginLocalAccount(input: {
  username: unknown;
  password: unknown;
}): Promise<{ token: string; user: LocalSessionUser }> {
  const { normalizedUsername, password } = validateCredentials(input.username, input.password);

  const [account] = await db
    .select()
    .from(localAccounts)
    .where(eq(localAccounts.username, normalizedUsername))
    .limit(1);

  if (!account) {
    throw new LocalAuthError('账号或密码错误，请检查后重试', 401);
  }

  const matched = await verifyPassword(password, account.passwordHash);
  if (!matched) {
    throw new LocalAuthError('账号或密码错误，请检查后重试', 401);
  }

  const user: LocalSessionUser = {
    uid: account.userUid,
    username: account.username,
    displayName: account.displayName || account.username,
  };
  return { token: signSessionToken(user), user };
}
