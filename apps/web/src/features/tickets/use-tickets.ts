import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useOrg } from '@/features/org/org-context';
import { api, qs } from '@/lib/api';
import type { CustomerTicketDetail, StaffMember, StaffTicketDetail, TicketPage } from './types';

export interface TicketFilters {
  status?: string;
  priority?: string;
  assignee?: string;
  teamId?: string;
  customerId?: string;
  search?: string;
  sort?: string;
  page?: number;
}

export function useTicketList(f: TicketFilters) {
  const { base } = useOrg();
  return useQuery({
    queryKey: ['tickets', base, f],
    queryFn: () => api<TicketPage>(`${base}/tickets${qs({ ...f, pageSize: 20 })}`),
    placeholderData: (prev) => prev,
  });
}

export function useTicket(ticketId: string) {
  const { base } = useOrg();
  return useQuery({
    queryKey: ['ticket', base, ticketId],
    queryFn: async () => (await api<{ ticket: StaffTicketDetail | CustomerTicketDetail }>(`${base}/tickets/${ticketId}`)).ticket,
  });
}

/** Invalidates everything a ticket change can affect. */
export function useTicketInvalidation() {
  const qc = useQueryClient();
  const { base } = useOrg();
  return (ticketId?: string) => {
    if (ticketId) void qc.invalidateQueries({ queryKey: ['ticket', base, ticketId] });
    void qc.invalidateQueries({ queryKey: ['tickets', base] });
    void qc.invalidateQueries({ queryKey: ['notifications', base] });
  };
}

export function useUpdateTicket(ticketId: string) {
  const { base } = useOrg();
  const invalidate = useTicketInvalidation();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`${base}/tickets/${ticketId}`, { method: 'PATCH', body }),
    onSuccess: () => invalidate(ticketId),
  });
}

export function usePostMessage(ticketId: string) {
  const { base } = useOrg();
  const invalidate = useTicketInvalidation();
  return useMutation({
    mutationFn: (form: FormData) => api(`${base}/tickets/${ticketId}/messages`, { body: form }),
    onSuccess: () => invalidate(ticketId),
  });
}

export function useStaffMembers(enabled = true) {
  const { base } = useOrg();
  return useQuery({
    queryKey: ['members', base, 'staff'],
    queryFn: async () => (await api<{ members: StaffMember[] }>(`${base}/members?type=staff`)).members,
    enabled,
    staleTime: 60_000,
  });
}

export function useTeamsList(enabled = true) {
  const { base } = useOrg();
  return useQuery({
    queryKey: ['teams', base],
    queryFn: async () => (await api<{ teams: { id: string; name: string; description: string | null; memberCount: number }[] }>(`${base}/teams`)).teams,
    enabled,
    staleTime: 60_000,
  });
}
