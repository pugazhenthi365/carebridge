import { z } from 'zod';
import { TICKET_PRIORITIES, type TicketPriority } from './tickets';

/** Phase 4: SLA policies, business hours, holidays, notifications, analytics, audit. */

export const DEFAULT_SLA: Record<TicketPriority, { firstResponseMinutes: number; resolutionMinutes: number }> = {
  URGENT: { firstResponseMinutes: 60, resolutionMinutes: 240 },
  HIGH: { firstResponseMinutes: 120, resolutionMinutes: 480 },
  MEDIUM: { firstResponseMinutes: 240, resolutionMinutes: 1440 },
  LOW: { firstResponseMinutes: 480, resolutionMinutes: 2880 },
};

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

const MAX_SLA_MINUTES = 60 * 24 * 90; // 90 days of business time

export const slaPolicySchema = z
  .object({
    priority: z.enum(TICKET_PRIORITIES),
    firstResponseMinutes: z.number().int().min(1, 'At least 1 minute').max(MAX_SLA_MINUTES),
    resolutionMinutes: z.number().int().min(1, 'At least 1 minute').max(MAX_SLA_MINUTES),
  })
  .refine((p) => p.resolutionMinutes >= p.firstResponseMinutes, {
    path: ['resolutionMinutes'],
    message: 'Resolution target must not be shorter than the first-response target',
  });

export const updateSlaPoliciesSchema = z.object({
  policies: z
    .array(slaPolicySchema)
    .length(4, 'Provide a policy for each of the four priorities')
    .refine((ps) => new Set(ps.map((p) => p.priority)).size === 4, 'Each priority must appear exactly once'),
});
export type UpdateSlaPoliciesInput = z.infer<typeof updateSlaPoliciesSchema>;

const minuteOfDay = z.number().int().min(0).max(1440);
export const businessHoursSchema = z.object({
  days: z
    .array(
      z
        .object({ dayOfWeek: z.number().int().min(0).max(6), startMinute: minuteOfDay, endMinute: minuteOfDay })
        .refine((d) => d.endMinute > d.startMinute, { path: ['endMinute'], message: 'Closing time must be after opening time' }),
    )
    .min(1, 'At least one working day is required')
    .max(7)
    .refine((ds) => new Set(ds.map((d) => d.dayOfWeek)).size === ds.length, 'Each day may appear only once'),
});
export type BusinessHoursInput = z.infer<typeof businessHoursSchema>;

export const holidaySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
    .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'Invalid date'),
  name: z.string().trim().min(1, 'Name is required').max(100),
});
export type HolidayInput = z.infer<typeof holidaySchema>;

export const analyticsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  teamId: z.uuid().optional(),
});

export const auditQuerySchema = z.object({
  action: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export const notificationsQuerySchema = z.object({
  unreadOnly: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export function formatMinutes(total: number): string {
  if (total < 60) return `${total}m`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function minuteToTime(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function timeToMinute(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
