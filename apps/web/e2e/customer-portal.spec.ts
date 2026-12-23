import { expect, test } from '@playwright/test';
import path from 'node:path';
import { emailsTo, linkFromEmail, openAcme, PASSWORD, unique } from './helpers';

test('a new customer signs up, joins the portal, opens a ticket with a file, and sees only public replies', async ({ browser }) => {
  const email = `${unique('cust')}@example.com`;
  const page = await (await browser.newContext()).newPage();

  // Register and verify through the emailed link.
  await page.goto('/register');
  await page.getByLabel('Full name').fill('Riya Customer');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto(await linkFromEmail(email, '/verify-email?token='));
  await expect(page.getByText('Your email is verified')).toBeVisible();

  // Portal: sign in and come back to join.
  await page.goto('/portal/acme');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/portal\/acme$/);
  await page.getByRole('button', { name: 'Join Acme Support support' }).click();
  await expect(page.getByRole('heading', { name: 'My tickets' })).toBeVisible();

  // Open a ticket with an attachment.
  await page.getByRole('link', { name: 'New ticket' }).click();
  const subject = unique('Printer offline');
  await page.getByLabel('Subject').fill(subject);
  await page.getByLabel('Description').fill('The office printer shows as offline since this morning.');
  await page.getByLabel('Priority').selectOption('HIGH');
  await page.getByLabel('Attach files').setInputFiles({ name: 'error.txt', mimeType: 'text/plain', buffer: Buffer.from('E-42 printer offline\n') });
  await page.getByRole('button', { name: 'Submit ticket' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(subject) })).toBeVisible();
  await expect(page.getByRole('link', { name: /error\.txt/ })).toBeVisible();
  const ticketUrl = page.url();

  // Confirmation email arrives via the background job worker.
  await expect.poll(() => emailsTo(email).map((m) => m.subject).join('|'), { timeout: 20_000 }).toContain('We received your request');

  // An agent answers publicly and adds a private note.
  const agent = await (await browser.newContext()).newPage();
  await openAcme(agent, 'agent');
  await agent.goto(ticketUrl);
  await expect(agent.getByRole('heading', { name: new RegExp(subject) })).toBeVisible();
  await agent.getByRole('radio', { name: 'Internal note' }).click();
  await agent.getByLabel('Internal note').fill('PRIVATE: customer is on the legacy printer contract');
  await agent.getByRole('button', { name: 'Add note' }).click();
  await expect(agent.getByText('PRIVATE: customer is on the legacy printer contract')).toBeVisible();
  await agent.getByRole('radio', { name: 'Public reply' }).click();
  await agent.getByLabel('Reply').fill('Please power-cycle the printer and tell us if it comes back.');
  await agent.getByLabel('and set status').selectOption('PENDING');
  await agent.getByRole('button', { name: 'Send reply' }).click();
  await expect(agent.getByLabel('Status', { exact: true })).toHaveValue('PENDING');

  // The customer sees the reply, never the note.
  await page.reload();
  await expect(page.getByText('Please power-cycle the printer')).toBeVisible();
  await expect(page.getByText('PRIVATE:')).toHaveCount(0);
  await expect(page.getByText('Internal note')).toHaveCount(0);
  await expect.poll(() => emailsTo(email).filter((m) => m.subject.startsWith('[Acme Support] Re:')).length, { timeout: 20_000 }).toBe(1);
  expect(JSON.stringify(emailsTo(email))).not.toContain('PRIVATE');

  // The customer replies; the ticket returns to Open for staff.
  await page.getByLabel('Reply').fill('Power-cycled it, still offline.');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByText('Power-cycled it, still offline.')).toBeVisible();
  await agent.reload();
  await expect(agent.getByLabel('Status', { exact: true })).toHaveValue('OPEN');
});

test('the attachment downloads with the original content', async ({ page }) => {
  await openAcme(page, 'customer');
  await page.getByRole('link', { name: 'New ticket' }).click();
  await page.getByLabel('Subject').fill(unique('Logs attached'));
  await page.getByLabel('Description').fill('See log.');
  await page.getByLabel('Attach files').setInputFiles(path.join(import.meta.dirname, 'fixtures', 'sample.log'));
  await page.getByRole('button', { name: 'Submit ticket' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: /sample\.log/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('sample.log');
  const content = await (await file.createReadStream()).toArray();
  expect(Buffer.concat(content).toString()).toContain('sample log line');
});

test('a customer cannot see other customers\' tickets or staff pages', async ({ page }) => {
  await openAcme(page, 'customer');
  await expect(page.getByRole('link', { name: 'Question about data retention' })).toHaveCount(0); // Dana's ticket
  await expect(page.getByRole('link', { name: 'Customers' })).toHaveCount(0);
  const orgPath = new URL(page.url()).pathname.replace(/\/tickets.*/, '');
  await page.goto(`${orgPath}/members`);
  await expect(page.getByRole('alert')).toContainText(/permission/i);
});
