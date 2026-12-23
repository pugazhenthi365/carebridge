import type { CreateOrganizationInput, OrganizationSummary, Role } from '@carebridge/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { meQueryKey } from '@/features/auth/use-auth';

export interface InvitationPreview {
  organizationName: string;
  email: string;
  role: Role;
  invitedBy: string | null;
  expiresAt: string;
}

export function useCreateOrganization() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateOrganizationInput) => api<{ organization: OrganizationSummary }>('/orgs', { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: meQueryKey }),
  });
}

/** Preview is a POST so the token stays out of URLs and logs; it does not change anything. */
export function useInvitationPreview(token: string | null) {
  return useQuery({
    queryKey: ['invitation-preview', token],
    queryFn: async () => (await api<{ invitation: InvitationPreview }>('/invitations/preview', { body: { token } })).invitation,
    enabled: !!token,
    retry: false,
    staleTime: Infinity,
  });
}

export function useAcceptInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => api<{ organization: OrganizationSummary }>('/invitations/accept', { body: { token } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: meQueryKey }),
  });
}
