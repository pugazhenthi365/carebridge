import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string | null;
  ticketId: string | null;
  ticketNumber: number | null;
  readAt: string | null;
  createdAt: string;
}

export function useNotifications(base: string, enabled: boolean, opts: { unreadOnly?: boolean; limit?: number } = {}) {
  return useQuery({
    queryKey: ['notifications', base, opts],
    queryFn: () => api<{ unread: number; items: NotificationItem[] }>(`${base}/notifications?limit=${opts.limit ?? 30}&unreadOnly=${opts.unreadOnly ?? false}`),
    enabled,
    refetchInterval: 30_000, // simple polling; no websockets needed at this scale
  });
}

export function useMarkRead(base: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'all') => (id === 'all' ? api(`${base}/notifications/read-all`, { method: 'POST' }) : api(`${base}/notifications/${id}/read`, { method: 'POST' })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications', base] }),
  });
}
