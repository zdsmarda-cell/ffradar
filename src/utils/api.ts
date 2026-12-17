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
