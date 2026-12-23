import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { meQueryKey } from './features/auth/use-auth';
import { ApiError } from './lib/api';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import './index.css';
import { router } from './router';

/**
 * A 401 anywhere means the session expired or was revoked (logout elsewhere,
 * password reset): mark the user signed out so the route guard sends them to
 * the login page instead of showing a broken screen.
 */
const onAuthError = (err: unknown) => {
  if (err instanceof ApiError && err.status === 401) queryClient.setQueryData(meQueryKey, null);
};

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onAuthError }),
  mutationCache: new MutationCache({ onError: onAuthError }),
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // Retry only transient failures; 4xx answers will not change on retry.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
