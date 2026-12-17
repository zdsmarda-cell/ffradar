import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AuthTokensPayload, AuthUser } from '../../types/fulfillment.ts';

export interface StoredUserRecord {
  id: string;
  username: string;
  passwordHash: string;
  role: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredSessionRecord {
  id: string;
  userId: string;
  refreshTokenHash: string;
  lastActivityAt: string;
  expiresAt: string;
  revoked: boolean;
  createdAt: string;
}

export interface AuthPersistenceAdapter {
  findUserByUsername(username: string): Promise<StoredUserRecord | null>;
  findUserById(id: string): Promise<StoredUserRecord | null>;
  upsertUser(user: StoredUserRecord): Promise<void>;
  countUsers(): Promise<number>;
  createSession(session: StoredSessionRecord): Promise<void>;
  findSessionById(id: string): Promise<StoredSessionRecord | null>;
  findSessionByRefreshHash(refreshTokenHash: string): Promise<StoredSessionRecord | null>;
  updateSessionActivity(id: string, lastActivityAt: string, expiresAt: string): Promise<void>;
  rotateSessionToken(
    id: string,
    newRefreshTokenHash: string,
    lastActivityAt: string,
    expiresAt: string,
  ): Promise<void>;
  revokeSession(id: string): Promise<void>;
  revokeAllUserSessions(userId: string): Promise<void>;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
  authSessionId?: string;
}

// One-way salted scrypt hash for the requested initial admin account (never stored in plaintext)
const INITIAL_ADMIN_USERNAME = (process.env.AUTH_DEFAULT_USER || 'eusradar').trim() || 'eusradar';
const INITIAL_ADMIN_SCRYPT_HASH =
  'scrypt$3425a0f2d395438eed20a2893f0a6817$c46200b436f6610aa0675d696a79f6278ddd79e63db29ae6d5cea2e86b3c2e3a76da1edc753d2d366dc27d7bd0c67e113d4c4f14fa038413a5c0b77243d87670';

const rawAccessTtl = Number(process.env.JWT_ACCESS_TTL_SECONDS || 900);
export const ACCESS_TOKEN_TTL_SECONDS =
  Number.isFinite(rawAccessTtl) && rawAccessTtl >= 120 && rawAccessTtl <= 3600
    ? Math.floor(rawAccessTtl)
    : 900; // 15 minutes

const rawInactivityHours = Number(process.env.SESSION_INACTIVITY_HOURS || 24);
export const INACTIVITY_TIMEOUT_SECONDS =
  Number.isFinite(rawInactivityHours) && rawInactivityHours >= 1 && rawInactivityHours <= 168
    ? Math.floor(rawInactivityHours * 3600)
    : 24 * 3600; // 24 hours

// Server-side JWT signing key: reads process.env.JWT_SECRET or falls back to an in-memory CSPRNG key
const RUNTIME_JWT_SECRET =
  (process.env.JWT_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

const ACTIVITY_TOUCH_THROTTLE_MS = 60 * 1000;
const lastTouchedCache = new Map<string, number>();

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derivedBuf = crypto.scryptSync(plain, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateRefreshToken(): string {
  return crypto.randomBytes(40).toString('base64url');
}

interface JwtAccessClaims {
  sub: string;
  username: string;
  role: string;
  sid: string;
  typ: 'access';
  iat: number;
  exp: number;
}

export function signAccessToken(user: AuthUser, sessionId: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: JwtAccessClaims = {
    sub: user.id,
    username: user.username,
    role: user.role,
    sid: sessionId,
    typ: 'access',
    iat: nowSec,
    exp: nowSec + ACCESS_TOKEN_TTL_SECONDS,
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const signingInput = `${header}.${payload}`;
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', RUNTIME_JWT_SECRET).update(signingInput).digest(),
  );
  return `${signingInput}.${signature}`;
}

export function verifyAccessToken(token: string): JwtAccessClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', RUNTIME_JWT_SECRET).update(signingInput).digest(),
  );
  const sigBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const header = JSON.parse(base64UrlDecode(headerB64)) as { alg?: string; typ?: string };
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;
    const claims = JSON.parse(base64UrlDecode(payloadB64)) as Partial<JwtAccessClaims>;
    if (
      claims.typ !== 'access' ||
      typeof claims.sub !== 'string' ||
      typeof claims.username !== 'string' ||
      typeof claims.sid !== 'string' ||
      typeof claims.exp !== 'number'
    ) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (claims.exp <= nowSec) return null;
    return claims as JwtAccessClaims;
  } catch {
    return null;
  }
}

export async function ensureBootstrapUser(adapter: AuthPersistenceAdapter): Promise<void> {
  const nowIso = new Date().toISOString();
  const envPassword = (process.env.AUTH_DEFAULT_PASSWORD || '').trim();
  const targetUsername = (process.env.AUTH_DEFAULT_USER || INITIAL_ADMIN_USERNAME).trim() || 'eusradar';

  // If an explicit env override password is set, keep that user synced with it
  if (envPassword) {
    const existing = await adapter.findUserByUsername(targetUsername);
    if (!existing || !verifyPassword(envPassword, existing.passwordHash)) {
      await adapter.upsertUser({
        id: existing?.id || 'usr_admin_default',
        username: targetUsername,
        passwordHash: hashPassword(envPassword),
        role: existing?.role || 'admin',
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      });
    }
    return;
  }

  // Otherwise ensure at least the initial default account exists
  const userCount = await adapter.countUsers();
  if (userCount === 0) {
    await adapter.upsertUser({
      id: 'usr_admin_default',
      username: targetUsername,
      passwordHash: INITIAL_ADMIN_SCRYPT_HASH,
      role: 'admin',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }
}

function isSessionExpiredByInactivity(session: StoredSessionRecord): boolean {
  if (session.revoked) return true;
  const now = Date.now();
  const lastAct = new Date(session.lastActivityAt).getTime();
  const exp = new Date(session.expiresAt).getTime();
  if (!Number.isFinite(lastAct) || !Number.isFinite(exp)) return true;
  if (now > exp) return true;
  if (now - lastAct > INACTIVITY_TIMEOUT_SECONDS * 1000) return true;
  return false;
}

export async function authenticateWithCredentials(
  adapter: AuthPersistenceAdapter,
  username: string,
  password: string,
): Promise<AuthTokensPayload | null> {
  const cleanUser = username.trim();
  if (!cleanUser || !password) return null;

  const user = await adapter.findUserByUsername(cleanUser);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return null;
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresIso = new Date(now + INACTIVITY_TIMEOUT_SECONDS * 1000).toISOString();
  const sessionId = `ses_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const refreshToken = generateRefreshToken();

  await adapter.createSession({
    id: sessionId,
    userId: user.id,
    refreshTokenHash: hashRefreshToken(refreshToken),
    lastActivityAt: nowIso,
    expiresAt: expiresIso,
    revoked: false,
    createdAt: nowIso,
  });
  lastTouchedCache.set(sessionId, now);

  const authUser: AuthUser = { id: user.id, username: user.username, role: user.role };
  const accessToken = signAccessToken(authUser, sessionId);

  return {
    accessToken,
    refreshToken,
    expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
    inactivityTimeoutSeconds: INACTIVITY_TIMEOUT_SECONDS,
    user: authUser,
  };
}

export async function refreshAuthSession(
  adapter: AuthPersistenceAdapter,
  refreshToken: string,
): Promise<{ tokens?: AuthTokensPayload; code?: 'INVALID_REFRESH' | 'SESSION_IDLE_EXPIRED' }> {
  const cleanToken = refreshToken.trim();
  if (!cleanToken) return { code: 'INVALID_REFRESH' };

  const session = await adapter.findSessionByRefreshHash(hashRefreshToken(cleanToken));
  if (!session) return { code: 'INVALID_REFRESH' };

  if (isSessionExpiredByInactivity(session)) {
    if (!session.revoked) {
      await adapter.revokeSession(session.id);
    }
    lastTouchedCache.delete(session.id);
    return { code: 'SESSION_IDLE_EXPIRED' };
  }

  const user = await adapter.findUserById(session.userId);
  if (!user) {
    await adapter.revokeSession(session.id);
    return { code: 'INVALID_REFRESH' };
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresIso = new Date(now + INACTIVITY_TIMEOUT_SECONDS * 1000).toISOString();
  const nextRefreshToken = generateRefreshToken();

  await adapter.rotateSessionToken(
    session.id,
    hashRefreshToken(nextRefreshToken),
    nowIso,
    expiresIso,
  );
  lastTouchedCache.set(session.id, now);

  const authUser: AuthUser = { id: user.id, username: user.username, role: user.role };
  const accessToken = signAccessToken(authUser, session.id);

  return {
    tokens: {
      accessToken,
      refreshToken: nextRefreshToken,
      expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
      inactivityTimeoutSeconds: INACTIVITY_TIMEOUT_SECONDS,
      user: authUser,
    },
  };
}

export async function revokeSessionByRefreshOrId(
  adapter: AuthPersistenceAdapter,
  opts: { sessionId?: string; refreshToken?: string },
): Promise<void> {
  if (opts.sessionId) {
    await adapter.revokeSession(opts.sessionId);
    lastTouchedCache.delete(opts.sessionId);
  }
  if (opts.refreshToken?.trim()) {
    const sess = await adapter.findSessionByRefreshHash(hashRefreshToken(opts.refreshToken.trim()));
    if (sess) {
      await adapter.revokeSession(sess.id);
      lastTouchedCache.delete(sess.id);
    }
  }
}

export async function changeUserPassword(
  adapter: AuthPersistenceAdapter,
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: boolean; error?: string }> {
  if (newPassword.length < 8) {
    return { ok: false, error: 'Nové heslo musí mít alespoň 8 znaků.' };
  }
  const user = await adapter.findUserById(userId);
  if (!user || !verifyPassword(currentPassword, user.passwordHash)) {
    return { ok: false, error: 'Současné heslo není správné.' };
  }
  await adapter.upsertUser({
    ...user,
    passwordHash: hashPassword(newPassword),
    updatedAt: new Date().toISOString(),
  });
  return { ok: true };
}

export function createJwtAuthMiddleware(adapter: AuthPersistenceAdapter) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = String(req.headers.authorization || '');
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      res.status(401).json({
        error: 'Vyžadováno přihlášení (chybí JWT token).',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    const claims = verifyAccessToken(match[1].trim());
    if (!claims) {
      res.status(401).json({
        error: 'Neplatný nebo expirovaný JWT token.',
        code: 'TOKEN_EXPIRED',
      });
      return;
    }

    const session = await adapter.findSessionById(claims.sid);
    if (!session || isSessionExpiredByInactivity(session)) {
      if (session && !session.revoked) {
        await adapter.revokeSession(session.id);
      }
      lastTouchedCache.delete(claims.sid);
      res.status(401).json({
        error: 'Relace vypršela z důvodu nečinnosti (24 h). Přihlaste se prosím znovu.',
        code: 'SESSION_IDLE_EXPIRED',
      });
      return;
    }

    // Sliding activity touch (throttled to 60s to keep DB writes light)
    const now = Date.now();
    const lastTouched = lastTouchedCache.get(session.id) || 0;
    if (now - lastTouched >= ACTIVITY_TOUCH_THROTTLE_MS) {
      lastTouchedCache.set(session.id, now);
      const nowIso = new Date(now).toISOString();
      const expiresIso = new Date(now + INACTIVITY_TIMEOUT_SECONDS * 1000).toISOString();
      adapter.updateSessionActivity(session.id, nowIso, expiresIso).catch((err) => {
        console.warn('[Auth] Failed to touch session activity:', err);
      });
    }

    req.authUser = {
      id: claims.sub,
      username: claims.username,
      role: claims.role,
    };
    req.authSessionId = claims.sid;
    next();
  };
}
