import { describe, expect, it } from 'vitest';
import {
  assignableRoles, can, canAssignRole, canManageMember, createOrganizationSchema, customerSchema,
  isValidTimeZone, slugify, slugSchema, PERMISSIONS,
} from './index';

describe('permission map', () => {
  it('never grants customers any staff permission', () => {
    for (const [perm, roles] of Object.entries(PERMISSIONS)) {
      if (perm === 'org.read' || perm === 'tickets.use') continue;
      expect(roles, perm).not.toContain('CUSTOMER');
    }
  });
  it('restricts organization settings to admins', () => {
    expect(can('ADMIN', 'org.update')).toBe(true);
    expect(can('MANAGER', 'org.update')).toBe(false);
  });
  it('lets agents work with customers but not delete them', () => {
    expect(can('AGENT', 'customers.write')).toBe(true);
    expect(can('AGENT', 'customers.delete')).toBe(false);
  });
});

describe('role assignment rules', () => {
  it('admins can grant every staff role, never customer', () => {
    expect(assignableRoles('ADMIN')).toEqual(['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT']);
    expect(canAssignRole('ADMIN', 'CUSTOMER')).toBe(false);
  });
  it('managers can only grant roles below their own', () => {
    expect(canAssignRole('MANAGER', 'AGENT')).toBe(true);
    expect(canAssignRole('MANAGER', 'MANAGER')).toBe(false);
    expect(canAssignRole('MANAGER', 'ADMIN')).toBe(false);
  });
  it('team leads and agents cannot grant roles', () => {
    expect(assignableRoles('TEAM_LEAD')).toEqual([]);
    expect(assignableRoles('AGENT')).toEqual([]);
  });
  it('managers cannot manage admins or other managers', () => {
    expect(canManageMember('MANAGER', 'ADMIN')).toBe(false);
    expect(canManageMember('MANAGER', 'MANAGER')).toBe(false);
    expect(canManageMember('MANAGER', 'CUSTOMER')).toBe(true);
    expect(canManageMember('ADMIN', 'ADMIN')).toBe(true);
  });
});

describe('organization schemas', () => {
  it('slugifies names', () => {
    expect(slugify('  Acme Support, Inc. ')).toBe('acme-support-inc');
    expect(slugify('Café Zürich')).toBe('cafe-zurich');
  });
  it('rejects reserved and malformed slugs', () => {
    expect(slugSchema.safeParse('api').success).toBe(false);
    expect(slugSchema.safeParse('Bad Slug').success).toBe(false);
    expect(slugSchema.safeParse('good-slug-1').success).toBe(true);
  });
  it('validates IANA time zones', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(createOrganizationSchema.parse({ name: 'Acme' }).timezone).toBe('UTC');
  });
  it('normalises empty optional customer fields to null', () => {
    const c = customerSchema.parse({ name: 'Bo', email: 'BO@x.io', phone: '', company: ' Acme ' });
    expect(c).toMatchObject({ email: 'bo@x.io', phone: null, company: 'Acme' });
  });
});

describe('ticket rules', async () => {
  const { canStaffTransition, statusAfterCustomerReply, createMessageSchema, listTicketsQuerySchema, updateTicketSchema } = await import('./index');
  it('closed tickets can only be reopened', () => {
    expect(canStaffTransition('CLOSED', 'OPEN')).toBe(true);
    expect(canStaffTransition('CLOSED', 'RESOLVED')).toBe(false);
    expect(canStaffTransition('OPEN', 'ON_HOLD')).toBe(true);
  });
  it('a customer reply reopens pending and resolved tickets only', () => {
    expect(statusAfterCustomerReply('PENDING')).toBe('OPEN');
    expect(statusAfterCustomerReply('RESOLVED')).toBe('OPEN');
    expect(statusAfterCustomerReply('ON_HOLD')).toBe('ON_HOLD');
  });
  it('treats empty multipart fields as absent and defaults to a public reply', () => {
    expect(createMessageSchema.parse({ body: 'hi', type: '', status: '' })).toEqual({ body: 'hi', type: 'PUBLIC_REPLY' });
  });
  it('parses comma-separated filters and rejects unknown values', () => {
    expect(listTicketsQuerySchema.parse({ status: 'OPEN,PENDING' }).status).toEqual(['OPEN', 'PENDING']);
    expect(listTicketsQuerySchema.safeParse({ status: 'OPEN,NOPE' }).success).toBe(false);
  });
  it('allows null to unassign', () => {
    expect(updateTicketSchema.parse({ assigneeMembershipId: null })).toEqual({ assigneeMembershipId: null });
  });
});

describe('phase 4 settings schemas', async () => {
  const { updateSlaPoliciesSchema, businessHoursSchema, holidaySchema, DEFAULT_SLA, formatMinutes, minuteToTime, timeToMinute } = await import('./index');
  const all = (Object.keys(DEFAULT_SLA) as (keyof typeof DEFAULT_SLA)[]).map((priority) => ({ priority, ...DEFAULT_SLA[priority] }));
  it('accepts the defaults and requires all four priorities exactly once', () => {
    expect(updateSlaPoliciesSchema.safeParse({ policies: all }).success).toBe(true);
    expect(updateSlaPoliciesSchema.safeParse({ policies: all.slice(0, 3) }).success).toBe(false);
    expect(updateSlaPoliciesSchema.safeParse({ policies: [...all.slice(0, 3), all[0]] }).success).toBe(false);
  });
  it('rejects resolution shorter than first response', () => {
    const bad = all.map((p) => ({ ...p, resolutionMinutes: 1, firstResponseMinutes: 10 }));
    expect(updateSlaPoliciesSchema.safeParse({ policies: bad }).success).toBe(false);
  });
  it('validates business hours and holidays', () => {
    expect(businessHoursSchema.safeParse({ days: [] }).success).toBe(false);
    expect(businessHoursSchema.safeParse({ days: [{ dayOfWeek: 1, startMinute: 600, endMinute: 540 }] }).success).toBe(false);
    expect(businessHoursSchema.safeParse({ days: [{ dayOfWeek: 1, startMinute: 540, endMinute: 1020 }, { dayOfWeek: 1, startMinute: 0, endMinute: 60 }] }).success).toBe(false);
    expect(holidaySchema.safeParse({ date: '2026-02-30', name: 'x' }).success).toBe(false);
    expect(holidaySchema.safeParse({ date: '2026-01-26', name: 'Republic Day' }).success).toBe(true);
  });
  it('formats durations and times', () => {
    expect(formatMinutes(45)).toBe('45m');
    expect(formatMinutes(90)).toBe('1h 30m');
    expect(minuteToTime(540)).toBe('09:00');
    expect(timeToMinute('17:30')).toBe(1050);
  });
});
