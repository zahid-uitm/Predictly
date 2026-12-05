import { predictlyApi } from '@/api/api';
import { clearToken, loadToken, saveToken } from '@/lib/tokenStorage';
import { signedIn, signedOut, tokenRestored } from './authSlice';
import type { AppDispatch } from './index';

export const restoreSession = () => async (dispatch: AppDispatch) => {
  let token: string | null = null;
  try {
    token = await loadToken();
  } catch {
    token = null; // unreadable storage: treat as signed out
  }
  dispatch(tokenRestored(token));
};

export const startSession = (token: string) => async (dispatch: AppDispatch) => {
  await saveToken(token);
  dispatch(predictlyApi.util.resetApiState()); // never show a previous account's cached data
  dispatch(signedIn(token));
};

export const endSession = () => async (dispatch: AppDispatch) => {
  await clearToken();
  dispatch(signedOut());
  dispatch(predictlyApi.util.resetApiState());
};
