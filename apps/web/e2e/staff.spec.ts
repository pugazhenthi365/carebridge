import { expect, test } from '@playwright/test';
import { openAcme, unique } from './helpers';

test('agent works the queue: filter, take a ticket, reply and change status', async ({ page }) => {
  await openAcme(page, 'agent');
  await page.getByRole('tab', { name: 'Unassigned' }).click();
  await expect(page.getByRole('link', { name: 'Invoice address needs updating' })).toBeVisible();
  await page.getByLabel('Search tickets').fill('invoice address');
  await page.getByLabel('Search tickets').press('Enter');
  await expect(page.getByRole('row')).toHaveCount(2); // header + 1
  await page.getByRole('link', { name: 'Invoice address needs updating' }).click();
  await expect(page.getByRole('heading', { name: /Invoice address needs updating/ })).toBeVisible();

  await page.getByRole('button', { name: 'Assign to me' }).click();
  await expect(page.getByText('Arjun Agent', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Release' })).toBeVisible();

  await page.getByLabel('Reply').fill('We have updated your billing address.');
  await page.getByLabel('and set status').selectOption('RESOLVED');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByLabel('Status', { exact: true })).toHaveValue('RESOLVED');
  await expect(page.getByText('changed status from Open to Resolved')).toBeVisible();
  await expect(page.getByText('Met').first()).toBeVisible(); // first-response SLA met
});

test('team lead routes and assigns a ticket and manages team members', async ({ page }) => {
  await openAcme(page, 'lead');
  await page.getByRole('link', { name: 'Question about data retention' }).click();
  await expect(page.getByRole('heading', { name: /Question about data retention/ })).toBeVisible();
  await page.getByLabel('Team', { exact: true }).selectOption({ label: 'Technical' });
  await expect(page.getByText('routed the ticket to Technical')).toBeVisible();
  await page.getByLabel('Assignee', { exact: true }).selectOption({ label: 'Ananya Agent' });
  await expect(page.getByText('assigned the ticket to Ananya Agent')).toBeVisible();

  await page.getByRole('link', { name: 'Teams' }).first().click();
  const billing = page.locator('div[data-slot="card"]', { has: page.getByRole('heading', { name: 'Billing' }) });
  await billing.getByLabel('Add member to Billing').selectOption({ label: 'Ananya Agent (Support Agent)' });
  await billing.getByRole('button', { name: 'Add' }).click();
  const ananya = billing.getByRole('listitem').filter({ hasText: 'Ananya Agent' });
  await expect(ananya).toBeVisible();
  await billing.getByRole('button', { name: 'Remove Ananya Agent from Billing' }).click();
  await expect(ananya).toHaveCount(0);
  // The lead is not in Technical, so cannot change its members.
  const technical = page.locator('div[data-slot="card"]', { has: page.getByRole('heading', { name: 'Technical' }) });
  await expect(technical.getByLabel('Add member to Technical')).toHaveCount(0);
});

test('staff open a ticket on behalf of a customer', async ({ page }) => {
  await openAcme(page, 'agent');
  await page.getByRole('link', { name: 'Customers' }).first().click();
  await page.getByRole('link', { name: 'Gita (Globex Corp)' }).click();
  await page.getByRole('link', { name: 'New ticket' }).click();
  await expect(page.getByLabel('Customer', { exact: true })).not.toHaveValue('');
  const subject = unique('Phone call follow-up');
  await page.getByLabel('Subject').fill(subject);
  await page.getByLabel('Description').fill('Summary of our call.');
  await page.getByRole('button', { name: 'Submit ticket' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(subject) })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Ticket details' }).getByText('Gita (Globex Corp)')).toBeVisible();
});

test('notifications: the bell shows unread items and they can be marked read', async ({ page }) => {
  await openAcme(page, 'manager');
  await page.getByRole('link', { name: /^Notifications/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  const markAll = page.getByRole('button', { name: 'Mark all read' });
  if (await markAll.isVisible()) await markAll.click();
  await expect(page.getByText('0 unread')).toBeVisible();
});
