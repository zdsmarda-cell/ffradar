import type { AuthTokensPayload, AuthUser } from '../types/fulfillment';

/**
 * Resolves the backend API base URL.
 *
 * - In AI Studio preview / local Vite dev (or when already browsing on APP_PORT),
 *   uses same-origin relative URLs (`""`).
 * - In production builds where `.env` defines `APP_PORT` (e.g. `APP_PORT=3040`)
 *   and the frontend is served on standard port 80/443 (e.g. `https://ffradar.impossible.cz`),
 *   automatically targets `https://ffradar.impossible.cz:3040`.
 * - Can also be explicitly overridden via `VITE_API_BASE_URL` in `.env`.
 */
export function getApiBaseUrl(): string {
  const explicitBase = String(import.meta.env.VITE_API_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (explicitBase) {
    return explicitBase;
  }

  const appPort = String(import.meta.env.VITE_APP_PORT || '').trim();
  if (!appPort || !/^\d{1,5}$/.test(appPort)) {
    return '';
  }

  if (!import.meta.env.PROD || typeof window === 'undefined') {
    return '';
  }

  const { protocol, hostname, port } = window.location;
  if (!hostname || port === appPort) {
    return '';
  }

  return `${protocol}//${hostname}:${appPort}`;
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalized}`;
}

/* ==================== IN-MEMORY JWT AUTH & 24H INACTIVITY MANAGER ==================== */

export type LogoutReason = 'manual' | 'idle_timeout' | 'session_expired' | null;

export interface ClientAuthState {
  authenticated: boolean;
  restoring: boolean;
  user: AuthUser | null;
  logoutReason: LogoutReason;
}

const AUTH_REQUEST_HEADERS = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'FulfillRadar',
};

let accessToken: string | null = null;
let refreshToken: string | null = null;
let accessExpiresAtMs = 0;
let inactivityTimeoutMs = 24 * 60 * 60 * 1000;
let lastActivityMs = Date.now();
let currentUser: AuthUser | null = null;
let lastLogoutReason: LogoutReason = null;
let restoringSession = true;
let restorePromise: Promise<boolean> | null = null;
let refreshPromise: Promise<boolean> | null = null;
let monitorTimer: ReturnType<typeof setInterval> | null = null;
let activityListenersBound = false;

const authListeners = new Set<(state: ClientAuthState) => void>();

function emitAuthState() {
  const snapshot: ClientAuthState = {
    authenticated: Boolean(accessToken && currentUser),
    restoring: restoringSession,
    user: currentUser,
    logoutReason: lastLogoutReason,
  };
  for (const fn of authListeners) {
    fn(snapshot);
  }
}

export function getAuthState(): ClientAuthState {
  return {
    authenticated: Boolean(accessToken && currentUser),
    restoring: restoringSession,
    user: currentUser,
    logoutReason: lastLogoutReason,
  };
}

export function subscribeAuthState(listener: (state: ClientAuthState) => void): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

let lastActivityThrottle = 0;
function markUserActivity() {
  const now = Date.now();
  if (now - lastActivityThrottle >= 10_000) {
    lastActivityThrottle = now;
    lastActivityMs = now;
  }
}

function bindActivityListeners() {
  if (activityListenersBound || typeof window === 'undefined') return;
  activityListenersBound = true;
  const events: Array<keyof WindowEventMap> = [
    'mousemove',
    'mousedown',
    'keydown',
    'scroll',
    'touchstart',
  ];
  for (const evt of events) {
    window.addEventListener(evt, markUserActivity, { passive: true });
  }
}

function stopAuthMonitor() {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
}

function startAuthMonitor() {
  bindActivityListeners();
  stopAuthMonitor();
  monitorTimer = setInterval(async () => {
    if (!accessToken) return;
    const now = Date.now();
    // 24-hour inactivity auto-logout
    if (now - lastActivityMs >= inactivityTimeoutMs) {
      await logoutUser('idle_timeout');
      return;
    }
    // Auto-refresh JWT access token 2 minutes before expiry while session is active
    if (accessExpiresAtMs - now <= 2 * 60 * 1000) {
      await refreshSessionTokens();
    }
  }, 30_000);
}

export function setAuthSession(payload: AuthTokensPayload) {
  accessToken = payload.accessToken;
  refreshToken = payload.refreshToken;
  currentUser = payload.user;
  accessExpiresAtMs = Date.now() + Math.max(60, payload.expiresInSeconds) * 1000;
  inactivityTimeoutMs = Math.max(60, payload.inactivityTimeoutSeconds) * 1000;
  lastActivityMs = Date.now();
  lastLogoutReason = null;
  restoringSession = false;
  startAuthMonitor();
  emitAuthState();
}

export function clearAuthSession(reason: LogoutReason = 'manual') {
  accessToken = null;
  refreshToken = null;
  currentUser = null;
  accessExpiresAtMs = 0;
  lastLogoutReason = reason;
  restoringSession = false;
  stopAuthMonitor();
  emitAuthState();
}

/**
 * Restores an active login session on page reload via the server-managed HttpOnly refresh cookie.
 */
export async function restoreSession(): Promise<boolean> {
  if (accessToken && currentUser) {
    if (restoringSession) {
      restoringSession = false;
      emitAuthState();
    }
    return true;
  }
  if (restorePromise) return restorePromise;

  restoringSession = true;
  emitAuthState();

  restorePromise = (async () => {
    try {
      const res = await fetch(apiUrl('/api/auth/refresh'), {
        method: 'POST',
        credentials: 'include',
        headers: AUTH_REQUEST_HEADERS,
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.accessToken && json.user) {
        setAuthSession(json as AuthTokensPayload);
        return true;
      }
      if (json.code === 'SESSION_IDLE_EXPIRED') {
        clearAuthSession('idle_timeout');
        return false;
      }
      restoringSession = false;
      emitAuthState();
      return false;
    } catch {
      restoringSession = false;
      emitAuthState();
      return false;
    } finally {
      restorePromise = null;
    }
  })();

  return restorePromise;
}

export async function loginWithCredentials(
  username: string,
  password: string,
): Promise<AuthTokensPayload> {
  const res = await fetch(apiUrl('/api/auth/login'), {
    method: 'POST',
    credentials: 'include',
    headers: AUTH_REQUEST_HEADERS,
    body: JSON.stringify({ username, password }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || 'Neplatné přihlašovací údaje.');
  }
  const payload = json as AuthTokensPayload;
  setAuthSession(payload);
  return payload;
}

export async function logoutUser(reason: LogoutReason = 'manual'): Promise<void> {
  const tokenToRevoke = refreshToken;
  clearAuthSession(reason);
  try {
    await fetch(apiUrl('/api/auth/logout'), {
      method: 'POST',
      credentials: 'include',
      headers: AUTH_REQUEST_HEADERS,
      body: JSON.stringify(tokenToRevoke ? { refreshToken: tokenToRevoke } : {}),
    });
  } catch {
    // Ignore network errors during logout cleanup
  }
}

export async function refreshSessionTokens(): Promise<boolean> {
  if (Date.now() - lastActivityMs >= inactivityTimeoutMs) {
    await logoutUser('idle_timeout');
    return false;
  }
  if (refreshPromise) return refreshPromise;

  const activeRefresh = refreshToken;
  refreshPromise = (async () => {
    try {
      const res = await fetch(apiUrl('/api/auth/refresh'), {
        method: 'POST',
        credentials: 'include',
        headers: AUTH_REQUEST_HEADERS,
        body: JSON.stringify(activeRefresh ? { refreshToken: activeRefresh } : {}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        clearAuthSession(
          json.code === 'SESSION_IDLE_EXPIRED' ? 'idle_timeout' : 'session_expired',
        );
        return false;
      }
      setAuthSession(json as AuthTokensPayload);
      return true;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (accessToken && Date.now() - lastActivityMs >= inactivityTimeoutMs) {
    await logoutUser('idle_timeout');
    throw new Error('Relace vypršela po 24 hodinách nečinnosti.');
  }

  // Proactively refresh if access token is within 30s of expiry
  if (accessToken && accessExpiresAtMs - Date.now() <= 30_000) {
    await refreshSessionTokens();
  }

  lastActivityMs = Date.now();
  const buildHeaders = (): Headers => {
    const headers = new Headers(init.headers || {});
    if (accessToken) {
      headers.set('Authorization', `Bearer ${accessToken}`);
    }
    return headers;
  };

  let res = await fetch(apiUrl(path), { ...init, headers: buildHeaders() });
  if (res.status === 401) {
    const cloned = res.clone();
    const errJson = await cloned.json().catch(() => ({}));
    if (errJson.code === 'SESSION_IDLE_EXPIRED') {
      clearAuthSession('idle_timeout');
      return res;
    }
    const refreshed = await refreshSessionTokens();
    if (refreshed) {
      res = await fetch(apiUrl(path), { ...init, headers: buildHeaders() });
    }
  }

  return res;
}

export async function downloadAuthenticatedFile(
  path: string,
  fallbackFileName: string,
): Promise<void> {
  const res = await authFetch(path);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Soubor se nepodařilo stáhnout.');
  }
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const fileName = match?.[1] || fallbackFileName;

  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}
