import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type AuthStatus = 'loading' | 'signedIn' | 'signedOut';

interface AuthState {
  token: string | null;
  status: AuthStatus;
}

const initialState: AuthState = { token: null, status: 'loading' };

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    // Persisting the token is done by the thunks in session.ts; the slice only holds it in memory.
    tokenRestored(state, action: PayloadAction<string | null>) {
      state.token = action.payload;
      state.status = action.payload ? 'signedIn' : 'signedOut';
    },
    signedIn(state, action: PayloadAction<string>) {
      state.token = action.payload;
      state.status = 'signedIn';
    },
    signedOut(state) {
      state.token = null;
      state.status = 'signedOut';
    },
  },
});

export const { tokenRestored, signedIn, signedOut } = authSlice.actions;
export default authSlice.reducer;
