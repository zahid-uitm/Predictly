import { configureStore } from '@reduxjs/toolkit';
import { useDispatch, useSelector } from 'react-redux';

import { predictlyApi } from '@/api/api';
import authReducer from './authSlice';

export const store = configureStore({
  reducer: {
    auth: authReducer,
    [predictlyApi.reducerPath]: predictlyApi.reducer,
  },
  middleware: (getDefault) => getDefault().concat(predictlyApi.middleware),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
