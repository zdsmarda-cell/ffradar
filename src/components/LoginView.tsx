import { useState } from 'react';
import { Lock, LogIn, ShieldCheck } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { loginWithCredentials, type LogoutReason } from '../utils/api';

interface LoginViewProps {
  logoutReason: LogoutReason;
}

export function LoginView({ logoutReason }: LoginViewProps) {
  const { lang, setLang, t } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setSubmitting(true);
    setError(null);
    try {
      await loginWithCredentials(username.trim(), password);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Přihlášení selhalo. Zkontrolujte přihlašovací údaje.', 'Sign-in failed. Check your credentials.'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col justify-between p-6">
      <div className="flex items-center justify-between max-w-5xl w-full mx-auto">
        <div>
          <div className="text-sm font-bold tracking-tight text-slate-900">FulfillRadar EU</div>
          <div className="text-[11px] font-mono text-slate-500 uppercase tracking-wider">
            {t('Zabezpečený analytický přístup', 'Secured Intelligence Access')}
          </div>
        </div>

        <div
          className="inline-flex items-center p-0.5 bg-white border border-slate-200 rounded-md"
          role="group"
          aria-label={t('Jazyk aplikace', 'Application language')}
        >
          <button
            type="button"
            onClick={() => setLang('cs')}
            className={`px-2 py-1 text-[11px] font-mono font-semibold rounded transition-colors cursor-pointer ${
              lang === 'cs' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            CS
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`px-2 py-1 text-[11px] font-mono font-semibold rounded transition-colors cursor-pointer ${
              lang === 'en' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            EN
          </button>
        </div>
      </div>

      <main className="w-full max-w-md mx-auto my-auto py-10">
        <div className="bg-white border border-slate-200 rounded-lg p-7">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-10 h-10 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                {t('Přihlášení do FulfillRadar EU', 'Sign in to FulfillRadar EU')}
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {t(
                  'Přístup k datům a API je chráněn JWT tokenem s automatickým obnovováním.',
                  'Data and API access is protected by JWT authentication with auto-refresh.',
                )}
              </p>
            </div>
          </div>

          {logoutReason === 'idle_timeout' && (
            <div className="mb-4 px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-800">
              {t(
                'Byli jste automaticky odhlášeni po 24 hodinách nečinnosti. Přihlaste se prosím znovu.',
                'You were automatically signed out after 24 hours of inactivity. Please sign in again.',
              )}
            </div>
          )}

          {logoutReason === 'session_expired' && (
            <div className="mb-4 px-3.5 py-2.5 bg-slate-100 border border-slate-200 rounded-md text-xs text-slate-700">
              {t(
                'Platnost vaší relace vypršela. Přihlaste se prosím znovu.',
                'Your session has expired. Please sign in again.',
              )}
            </div>
          )}

          {error && (
            <div className="mb-4 px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login-username"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                {t('Přihlašovací jméno', 'Username')}
              </label>
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="eusradar"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                {t('Heslo', 'Password')}
              </label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>
                {submitting
                  ? t('Ověřuji přihlášení...', 'Signing in...')
                  : t('Přihlásit se', 'Sign in')}
              </span>
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-slate-100 flex items-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>
              {t(
                'Automatické odhlášení po 24 hodinách nečinnosti · JWT Bearer API',
                'Auto-logout after 24h of inactivity · JWT Bearer API',
              )}
            </span>
          </div>
        </div>
      </main>

      <footer className="text-center text-[11px] text-slate-400 font-mono">
        FulfillRadar EU · European 3PL Intelligence
      </footer>
    </div>
  );
}
