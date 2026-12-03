import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import en, { type Dict } from './en';
import ru from './ru';

export type Lang = 'ru' | 'en';
const DICTS: Record<Lang, Dict> = { ru, en };
const STORAGE_KEY = 'aso.lang';

export function initialLang(): Lang {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'ru' || v === 'en') return v;
  } catch { /* storage unavailable */ }
  return 'ru';
}

function lookup(dict: any, key: string): unknown {
  return key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), dict);
}

export type TFn = (key: string, params?: Record<string, string | number>) => string;

interface Ctx { lang: Lang; setLang: (l: Lang) => void; t: TFn; tl: <T = unknown>(key: string) => T }
const I18nContext = createContext<Ctx | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try { localStorage.setItem(STORAGE_KEY, l); } catch { /* ignore */ }
    document.documentElement.lang = l;
  }, []);
  const value = useMemo<Ctx>(() => {
    const dict = DICTS[lang];
    const t: TFn = (key, params) => {
      let s = lookup(dict, key);
      if (typeof s !== 'string') {
        s = lookup(en, key);
        if (typeof s !== 'string') return key;
      }
      if (!params) return s as string;
      return (s as string).replace(/\{(\w+)\}/g, (_, k) => (params[k] !== undefined ? String(params[k]) : `{${k}}`));
    };
    const tl = <T,>(key: string) => lookup(dict, key) as T;
    return { lang, setLang, t, tl };
  }, [lang, setLang]);
  document.documentElement.lang = lang;
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const c = useContext(I18nContext);
  if (!c) throw new Error('useI18n outside provider');
  return c;
}
