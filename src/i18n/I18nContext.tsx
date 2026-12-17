import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AppLanguage } from '../types/fulfillment';

const STORAGE_KEY = 'fulfillradar_lang';

interface I18nContextValue {
  lang: AppLanguage;
  setLang: (next: AppLanguage) => void;
  t: (cs: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'cs',
  setLang: () => {},
  t: (cs) => cs,
});

function readInitialLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'cs';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'cs') return saved;
  } catch {
    // Ignore storage access errors in restricted iframes
  }
  return 'cs';
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(readInitialLanguage);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const t = useCallback((cs: string, en: string) => (lang === 'en' ? en : cs), [lang]);

  return (
    <I18nContext.Provider value={{ lang, setLang, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
