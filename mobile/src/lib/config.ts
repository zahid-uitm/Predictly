import Constants from 'expo-constants';
import { Platform } from 'react-native';

const API_PORT = 8000;

/**
 * Where the FastAPI backend lives.
 *
 * 1. EXPO_PUBLIC_API_URL, if set (e.g. in mobile/.env.local), always wins.
 * 2. On a phone running Expo Go, the dev machine's LAN IP is taken from the
 *    Metro host, so the backend must listen on 0.0.0.0 (see README).
 * 3. Android emulator: 10.0.2.2 is the host machine.
 * 4. Otherwise (web, iOS simulator): localhost.
 */
function resolveApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');

  if (Platform.OS !== 'web') {
    const host = Constants.expoConfig?.hostUri?.split(':')[0];
    if (host && host !== 'localhost' && host !== '127.0.0.1') return `http://${host}:${API_PORT}`;
    if (Platform.OS === 'android') return `http://10.0.2.2:${API_PORT}`;
  }
  return `http://localhost:${API_PORT}`;
}

export const API_URL = resolveApiUrl();
