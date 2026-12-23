import { expect, test } from '@playwright/test';
import { linkFromEmail, openAcme, unique } from './helpers';

test('manager dashboard shows metrics, chart and workload', async ({ page }) => {
  await openAcme(page, 'manager');
  await page.getByRole('link', { name: 'Dashboard' }).first().click();
  await expect(page.getByText('Open tickets', { exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: /Daily tickets created and resolved/ })).toBeVisible();
  await page.getByRole('button', { name: 'Show as table' }).click();
  await expect(page.getByRole('cell', { name: /\d{4}-\d{2}-\d{2}/ }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Agent workload' })).toBeVisible();
  await page.getByLabel('Period').selectOption('7');
  await expect(page.getByText(/^Last 7 days · times in/)).toBeVisible();
});

test('manager invites an agent, who accepts through the email link', async ({ page, browser }) => {
  await openAcme(page, 'manager');
  await page.getByRole('link', { name: 'Members' }).first().click();
  const email = `${unique('newagent')}@example.com`;
  await page.getByLabel('Email').fill(email);
  await expect(page.getByLabel('Role', { exact: true })).not.toContainText('Admin'); // managers cannot grant admin
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('list', { name: 'Pending invitations' })).toContainText(email);

  const invitee = await (await browser.newContext()).newPage();
  await invitee.goto(await linkFromEmail(email, '/invitations/accept?token='));
  await expect(invitee.getByRole('heading', { name: 'Join Acme Support' })).toBeVisible();
});

test('admin changes SLA targets and holidays; the audit log records it; others see read-only settings', async ({ page, browser }) => {
  await openAcme(page, 'admin');
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await page.getByLabel('First response (min)').first().fill('45');
  await page.getByRole('button', { name: 'Save SLA targets' }).click();
  await expect(page.getByText('SLA targets saved.')).toBeVisible();
  await page.getByLabel('Date').fill('2027-08-15');
  await page.getByLabel('Name', { exact: true }).last().fill('Independence Day');
  await page.getByRole('button', { name: 'Add holiday' }).click();
  await expect(page.getByText('2027-08-15 · Independence Day')).toBeVisible();

  await page.getByRole('link', { name: 'Audit log' }).first().click();
  await expect(page.getByRole('cell', { name: 'holiday.created' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'sla.policies_updated' })).toBeVisible();

  const agent = await (await browser.newContext()).newPage();
  await openAcme(agent, 'agent');
  await agent.getByRole('link', { name: 'Settings' }).first().click();
  await expect(agent.getByText('Only admins can change these settings.')).toBeVisible();
  await expect(agent.getByRole('button', { name: 'Save SLA targets' })).toHaveCount(0);
  await expect(agent.getByRole('link', { name: 'Audit log' })).toHaveCount(0);
});
