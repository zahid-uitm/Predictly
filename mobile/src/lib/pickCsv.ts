import * as DocumentPicker from 'expo-document-picker';
import { File as FileSystemFile } from 'expo-file-system';
import { Platform } from 'react-native';

import type { PickedFile } from '@/api/types';

export const CSV_TYPES = ['text/csv', 'text/comma-separated-values', 'application/csv', 'application/vnd.ms-excel', 'text/plain'];

/**
 * Let the user choose a CSV. Returns null if they cancel.
 *
 * Expo's fetch cannot upload React Native's `{ uri }` file parts, so on phones the file's bytes are read
 * with expo-file-system at upload time. Where the file comes from matters, because Expo Go only lets
 * expo-file-system read some locations:
 * - Web: the browser hands over a real `File`, uploaded as is.
 * - Android: the document picker's own `content://` link (not its cache copy, which Expo Go blocks),
 *   which also gives the real filename.
 * - iOS: expo-file-system's picker, which copies the file under its original name.
 */
export async function pickCsv(): Promise<PickedFile | null> {
  if (Platform.OS === 'web' || Platform.OS === 'android') {
    const res = await DocumentPicker.getDocumentAsync({
      type: CSV_TYPES,
      multiple: false,
      base64: false,
      copyToCacheDirectory: Platform.OS === 'web',
    });
    if (res.canceled || !res.assets?.length) return null;
    const a = res.assets[0];
    if (Platform.OS === 'web') return { uri: a.uri, name: a.name, mimeType: a.mimeType, file: a.file };
    const local = new FileSystemFile(a.uri);
    return { uri: a.uri, name: a.name, mimeType: a.mimeType, bytes: () => local.bytes() };
  }
  const res = await FileSystemFile.pickFileAsync({ mimeTypes: CSV_TYPES });
  if (res.canceled || !res.result) return null;
  const f = res.result;
  return { uri: f.uri, name: f.name || 'sales.csv', mimeType: f.type || 'text/csv', bytes: () => f.bytes() };
}
