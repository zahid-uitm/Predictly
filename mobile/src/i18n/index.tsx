import { getLocales } from 'expo-localization';
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';

import { en, type TKey } from './en';
import { ms } from './ms';

export type Lang = 'en' | 'ms';
export type { TKey };

const DICTS: Record<Lang, Record<TKey, string>> = { en, ms };
const STORAGE_KEY = 'predictly.lang';

// The active language lives at module level so plain helpers (formatDate, errorMessage, t) can read it.
// Components re-render on change because they read it through useI18n(), which subscribes to the context.
let current: Lang = 'en';

export function getLang(): Lang {
  return current;
}

/** Translate a key, filling {placeholders} from vars. */
export function t(key: TKey, vars?: Record<string, string | number>): string {
  let s = DICTS[current][key] ?? en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

function deviceLang(): Lang {
  try {
    const code = getLocales()[0]?.languageCode?.toLowerCase();
    return code === 'ms' || code === 'id' ? 'ms' : 'en';
  } catch {
    return 'en';
  }
}

async function loadSaved(): Promise<Lang | null> {
  try {
    const v = Platform.OS === 'web' ? globalThis.localStorage?.getItem(STORAGE_KEY) : await SecureStore.getItemAsync(STORAGE_KEY);
    return v === 'en' || v === 'ms' ? v : null;
  } catch {
    return null;
  }
}

async function save(lang: Lang): Promise<void> {
  try {
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(STORAGE_KEY, lang);
    else await SecureStore.setItemAsync(STORAGE_KEY, lang);
  } catch {
    // Not fatal: the choice just will not survive a restart.
  }
}

type Ctx = { lang: Lang; setLang: (l: Lang) => void; ready: boolean };
const I18nContext = createContext<Ctx>({ lang: 'en', setLang: () => {}, ready: false });

/** Loads the saved language (or the phone's language the first time) before showing the app. */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    current = deviceLang();
    return current;
  });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    loadSaved().then((saved) => {
      if (!alive) return;
      if (saved) {
        current = saved;
        setLangState(saved);
      }
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const setLang = useCallback((l: Lang) => {
    current = l;
    setLangState(l);
    void save(l);
  }, []);

  const value = useMemo(() => ({ lang, setLang, ready }), [lang, setLang, ready]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Use in every component that shows text, so it re-renders when the language changes. */
export function useI18n() {
  const ctx = useContext(I18nContext);
  return { ...ctx, t };
}
