import { QueryClient } from '@tanstack/react-query';
import { isApiError } from './client';

/** Error 4xx (validasi, akses, tidak ditemukan) tidak akan berubah jika diulang. */
const isClientError = (error) => isApiError(error) && error.status >= 400 && error.status < 500;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => !isClientError(error) && failureCount < 2,
    },
    mutations: {
      retry: false,
    },
  },
});
