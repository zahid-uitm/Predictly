import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';

import { API_URL } from '@/lib/config';
import { clearToken } from '@/lib/tokenStorage';
import { signedOut } from '@/store/authSlice';
import type {
  ColumnField,
  Dataset,
  Evaluation,
  Explanation,
  Forecast,
  ImportResponse,
  Me,
  Overview,
  PickedFile,
  ProductDetail,
  ProductForecastDetail,
  ProductForecasts,
  Products,
  ProductSort,
  ReviewImportResponse,
  ReviewList,
  ReviewSummary,
  Sentiment,
  Aspect,
  ReviewSalesLink,
  FeedbackLink,
  FeedbackFormInfo,
  SalesDrivers,
  SalesTrend,
  TokenResponse,
  TrainingJob,
  UnusualPeriods,
} from './types';

const rawBaseQuery = fetchBaseQuery({
  baseUrl: API_URL,
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as { auth: { token: string | null } }).auth.token;
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  },
});

/** An expired or invalid token signs the user out instead of leaving every screen in an error state. */
const baseQuery: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (args, api, extra) => {
  const result = await rawBaseQuery(args, api, extra);
  const hadToken = Boolean((api.getState() as { auth: { token: string | null } }).auth.token);
  if (result.error?.status === 401 && hadToken) {
    await clearToken();
    api.dispatch(signedOut());
    api.dispatch(predictlyApi.util.resetApiState());
  }
  return result;
};

function csvFormData(file: PickedFile, columns?: Partial<Record<string, string | null>>): FormData {
  const form = new FormData();
  if (columns) form.append('columns', JSON.stringify(columns));
  if (file.file) {
    form.append('file', file.file, file.name); // web
  } else if (file.bytes) {
    // Expo's fetch encodes any part that has bytes(), taking the filename and type from it.
    const part = { name: file.name, type: file.mimeType ?? 'text/csv', bytes: file.bytes };
    form.append('file', part as unknown as Blob);
  } else {
    throw new Error('This file cannot be read. Choose it again.');
  }
  return form;
}

/** Which column of the file the owner chose for each field (null = none). */
export type ColumnChoice = Partial<Record<ColumnField, string | null>>;

export interface ImportArgs {
  file: PickedFile;
  preview?: boolean;
  mode?: 'replace' | 'append';
  columns?: ColumnChoice;
}

export interface ReviewImportArgs {
  file: PickedFile;
  preview?: boolean;
  columns?: Partial<Record<string, string | null>>;
}

export const predictlyApi = createApi({
  reducerPath: 'api',
  baseQuery,
  tagTypes: ['Me', 'Sales', 'Datasets', 'Training', 'Model', 'Periods', 'Reviews', 'Feedback'],
  endpoints: (b) => ({
    login: b.mutation<TokenResponse, { email: string; password: string }>({
      query: ({ email, password }) => ({
        url: '/auth/login',
        method: 'POST',
        // OAuth2 password form, as FastAPI's OAuth2PasswordRequestForm expects.
        body: new URLSearchParams({ username: email, password }).toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }),
    }),
    register: b.mutation<TokenResponse, { email: string; password: string; business_name: string }>({
      query: (body) => ({ url: '/auth/register', method: 'POST', body }),
    }),
    googleLogin: b.mutation<TokenResponse, { id_token: string; business_name?: string }>({
      query: (body) => ({ url: '/auth/google', method: 'POST', body }),
    }),
    me: b.query<Me, void>({ query: () => '/auth/me', providesTags: ['Me'] }),

    datasets: b.query<Dataset[], void>({ query: () => '/datasets', providesTags: ['Datasets'] }),
    importDataset: b.mutation<ImportResponse, ImportArgs>({
      query: ({ file, preview = false, mode = 'replace', columns }) => ({
        url: `/datasets/import?preview=${preview}&mode=${mode}&train=true`,
        method: 'POST',
        body: csvFormData(file, columns),
      }),
      invalidatesTags: (res) => (res?.imported ? ['Sales', 'Datasets', 'Training'] : []),
    }),
    loadDemo: b.mutation<ImportResponse, void>({
      query: () => ({ url: '/datasets/demo?train=true', method: 'POST' }),
      invalidatesTags: ['Sales', 'Datasets', 'Training'],
    }),

    overview: b.query<Overview, { days: number }>({
      query: ({ days }) => `/analytics/overview?days=${days}`,
      providesTags: ['Sales'],
    }),
    salesTrend: b.query<SalesTrend, { days: number; granularity?: 'day' | 'week' | 'month' }>({
      query: ({ days, granularity = 'day' }) => `/analytics/sales?days=${days}&granularity=${granularity}`,
      providesTags: ['Sales'],
    }),
    products: b.query<Products, { days: number; limit?: number; sort?: ProductSort }>({
      query: ({ days, limit = 5, sort = 'revenue' }) => `/analytics/products?days=${days}&limit=${limit}&sort=${sort}`,
      providesTags: ['Sales'],
    }),
    productDetail: b.query<ProductDetail, { id: string; days: number }>({
      query: ({ id, days }) => `/analytics/products/${encodeURIComponent(id)}?days=${days}`,
      providesTags: ['Sales'],
    }),

    forecast: b.query<Forecast, { horizon: number }>({
      query: ({ horizon }) => `/forecasts?horizon=${horizon}`,
      providesTags: ['Training', 'Sales', 'Model'],
    }),
    evaluation: b.query<Evaluation, void>({ query: () => '/models/evaluation', providesTags: ['Training', 'Model'] }),
    explanation: b.query<Explanation, { horizon: number }>({
      query: ({ horizon }) => `/forecasts/explanation?horizon=${horizon}`,
      providesTags: ['Training', 'Sales', 'Model'],
    }),
    productForecasts: b.query<ProductForecasts, { horizon: number }>({
      query: ({ horizon }) => `/forecasts/products?horizon=${horizon}`,
      providesTags: ['Training', 'Sales', 'Model'],
    }),
    productForecast: b.query<ProductForecastDetail, { id: string; horizon: number }>({
      query: ({ id, horizon }) => `/forecasts/products/${encodeURIComponent(id)}?horizon=${horizon}`,
      providesTags: ['Training', 'Sales', 'Model'],
    }),
    drivers: b.query<SalesDrivers, void>({ query: () => '/models/drivers', providesTags: ['Training', 'Model'] }),
    retrain: b.mutation<TrainingJob, void>({
      query: () => ({ url: '/models/train', method: 'POST' }),
      invalidatesTags: ['Training'],
    }),

    periods: b.query<UnusualPeriods, void>({ query: () => '/periods', providesTags: ['Periods', 'Model', 'Training'] }),
    addPeriod: b.mutation<UnusualPeriods, { start: string; end: string; label: string }>({
      query: (body) => ({ url: '/periods', method: 'POST', body }),
      invalidatesTags: ['Periods'],
    }),
    deletePeriod: b.mutation<UnusualPeriods, number>({
      query: (id) => ({ url: `/periods/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Periods'],
    }),

    reviewSummary: b.query<ReviewSummary, void>({ query: () => '/reviews/summary', providesTags: ['Reviews'] }),
    reviews: b.query<ReviewList, { limit: number; sentiment?: Sentiment; aspect?: Aspect }>({
      query: ({ limit, sentiment, aspect }) =>
        `/reviews?limit=${limit}${sentiment ? `&sentiment=${sentiment}` : ''}${aspect ? `&aspect=${aspect}` : ''}`,
      providesTags: ['Reviews'],
    }),
    importReviews: b.mutation<ReviewImportResponse, ReviewImportArgs>({
      query: ({ file, preview = false, columns }) => ({
        url: `/reviews/import?preview=${preview}`,
        method: 'POST',
        body: csvFormData(file, columns),
      }),
      invalidatesTags: (res) => (res?.imported ? ['Reviews'] : []),
    }),
    reviewSalesLink: b.query<ReviewSalesLink, void>({ query: () => '/reviews/sales-link', providesTags: ['Reviews', 'Sales'] }),
    deleteReview: b.mutation<{ deleted: number }, number>({
      query: (id) => ({ url: `/reviews/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Reviews', 'Feedback'],
    }),
    feedbackLink: b.query<FeedbackLink, void>({ query: () => '/feedback/link', providesTags: ['Feedback'] }),
    newFeedbackLink: b.mutation<FeedbackLink, void>({
      query: () => ({ url: '/feedback/link/new', method: 'POST' }),
      invalidatesTags: ['Feedback'],
    }),
    setFeedbackActive: b.mutation<FeedbackLink, boolean>({
      query: (active) => ({ url: '/feedback/link', method: 'PUT', body: { active } }),
      invalidatesTags: ['Feedback'],
    }),
    // The customers' side: no sign-in needed.
    feedbackForm: b.query<FeedbackFormInfo, string>({ query: (token) => `/f/${encodeURIComponent(token)}` }),
    sendFeedback: b.mutation<{ ok: boolean }, { token: string; rating: number; comment?: string; website?: string }>({
      query: ({ token, ...body }) => ({ url: `/f/${encodeURIComponent(token)}`, method: 'POST', body }),
    }),
    analyseReviews: b.mutation<{ started: boolean }, void>({
      query: () => ({ url: '/reviews/analyse', method: 'POST' }),
      invalidatesTags: ['Reviews'],
    }),
    clearReviews: b.mutation<{ deleted: number }, void>({
      query: () => ({ url: '/reviews', method: 'DELETE' }),
      invalidatesTags: ['Reviews'],
    }),

    trainingStatus: b.query<TrainingJob, void>({ query: () => '/models/status', providesTags: ['Training'] }),
  }),
});

export const {
  useLoginMutation,
  useGoogleLoginMutation,
  useRegisterMutation,
  useMeQuery,
  useDatasetsQuery,
  useImportDatasetMutation,
  useLoadDemoMutation,
  useOverviewQuery,
  useSalesTrendQuery,
  useProductsQuery,
  useProductDetailQuery,
  useForecastQuery,
  useEvaluationQuery,
  useExplanationQuery,
  useDriversQuery,
  useProductForecastsQuery,
  useProductForecastQuery,
  useRetrainMutation,
  useTrainingStatusQuery,
  usePeriodsQuery,
  useAddPeriodMutation,
  useDeletePeriodMutation,
  useReviewSummaryQuery,
  useReviewsQuery,
  useImportReviewsMutation,
  useClearReviewsMutation,
  useAnalyseReviewsMutation,
  useReviewSalesLinkQuery,
  useDeleteReviewMutation,
  useFeedbackLinkQuery,
  useNewFeedbackLinkMutation,
  useSetFeedbackActiveMutation,
  useFeedbackFormQuery,
  useSendFeedbackMutation,
} = predictlyApi;
