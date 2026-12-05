import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, useColorScheme } from 'react-native';

import { applyPalette, colors, type Scheme } from '@/constants/theme';

export type ThemeMode = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'predictly.theme';

async function loadSaved(): Promise<ThemeMode | null> {
  try {
    const v = Platform.OS === 'web' ? globalThis.localStorage?.getItem(STORAGE_KEY) : await SecureStore.getItemAsync(STORAGE_KEY);
    return v === 'system' || v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

async function save(mode: ThemeMode): Promise<void> {
  try {
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(STORAGE_KEY, mode);
    else await SecureStore.setItemAsync(STORAGE_KEY, mode);
  } catch {
    // Not fatal: the choice just will not survive a restart.
  }
}

type Ctx = { mode: ThemeMode; setMode: (m: ThemeMode) => void; scheme: Scheme; ready: boolean };
const ThemeContext = createContext<Ctx>({ mode: 'system', setMode: () => {}, scheme: 'light', ready: false });

/** System, light or dark. "System" follows the phone's setting and changes with it. */
export function ThemeModeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('system');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    loadSaved().then((saved) => {
      if (!alive) return;
      if (saved) setModeState(saved);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const scheme: Scheme = mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode;
  // Swap the live palette before any child renders with it.
  applyPalette(scheme);

  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    void save(m);
  }, []);

  const value = useMemo(() => ({ mode, setMode, scheme, ready }), [mode, setMode, scheme, ready]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/**
 * Call in every component that reads `colors` or `styles`, so it re-renders when the theme changes.
 * Returns the live palette for convenience.
 */
export function useTheme() {
  const ctx = useContext(ThemeContext);
  return { ...ctx, colors };
}
