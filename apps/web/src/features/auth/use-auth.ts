import type {
  AuthUser,
  ChangePasswordInput,
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
} from '@carebridge/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';

type Message = { message: string };
export const meQueryKey = ['auth', 'me'] as const;

/** Current user, or null when signed out. The cookie itself is invisible to JS (HTTP-only). */
export function useMe() {
  return useQuery({
    queryKey: meQueryKey,
    queryFn: async () => {
      try {
        return (await api<{ user: AuthUser }>('/auth/me')).user;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => api<{ user: AuthUser }>('/auth/login', { body: input }),
    onSuccess: ({ user }) => qc.setQueryData(meQueryKey, user),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>('/auth/logout', { method: 'POST' }),
    onSettled: () => {
      qc.setQueryData(meQueryKey, null);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
    },
  });
}

export const useRegister = () =>
  useMutation({ mutationFn: (input: RegisterInput) => api<Message>('/auth/register', { body: input }) });

export const useVerifyEmail = () =>
  useMutation({ mutationFn: (token: string) => api<Message>('/auth/verify-email', { body: { token } }) });

export const useResendVerification = () =>
  useMutation({ mutationFn: (email: string) => api<Message>('/auth/resend-verification', { body: { email } }) });

export const useForgotPassword = () =>
  useMutation({ mutationFn: (input: ForgotPasswordInput) => api<Message>('/auth/forgot-password', { body: input }) });

export const useResetPassword = () =>
  useMutation({ mutationFn: (input: ResetPasswordInput) => api<Message>('/auth/reset-password', { body: input }) });

export const useChangePassword = () =>
  useMutation({ mutationFn: (input: ChangePasswordInput) => api<Message>('/auth/change-password', { body: input }) });
