import { expect, test } from '@playwright/test';
import { demo, login, openAcme } from './helpers';

test('unknown ticket and organization show friendly not-found pages', async ({ page }) => {
  await openAcme(page, 'agent');
  const orgPath = new URL(page.url()).pathname.replace(/\/tickets.*/, '');
  await page.goto(`${orgPath}/tickets/00000000-0000-4000-8000-000000000000`);
  await expect(page.getByRole('heading', { name: 'Ticket not found' })).toBeVisible();
  await page.goto('/app/o/00000000-0000-4000-8000-000000000000/tickets');
  await expect(page.getByRole('heading', { name: 'Organization not found' })).toBeVisible();
  await page.goto('/definitely-not-a-page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('a session revoked elsewhere sends the user back to sign in', async ({ page, browser }) => {
  await openAcme(page, 'agent');
  // The same user signs out of every device from another browser.
  const other = await (await browser.newContext()).newPage();
  await login(other, demo('agent'));
  expect((await other.request.post('/api/auth/logout-all', { headers: { Origin: new URL(other.url()).origin } })).status()).toBe(204);

  // The first browser's next API call gets 401 and the app returns to sign-in instead of breaking.
  await page.getByRole('link', { name: 'Customers' }).first().click({ timeout: 5_000 }).catch(() => undefined);
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('validation errors are shown next to the fields', async ({ page }) => {
  await openAcme(page, 'customer');
  await page.getByRole('link', { name: 'New ticket' }).click();
  await page.getByRole('button', { name: 'Submit ticket' }).click();
  await expect(page.getByText('Subject must be at least 3 characters')).toBeVisible();
  await expect(page.getByLabel('Subject')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Attach files').setInputFiles({ name: 'evil.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  await expect(page.getByText('"evil.svg" is not an allowed file type.')).toBeVisible();
});

test('the production bundle runs under the strict Content-Security-Policy without violations', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  const response = await page.goto('/login');
  expect(response?.headers()['content-security-policy']).toContain("default-src 'self'");
  expect(response?.headers()['x-frame-options']).toBe('DENY');
  await openAcme(page, 'manager');
  await page.getByRole('link', { name: 'Dashboard' }).first().click();
  await expect(page.getByRole('img', { name: /Daily tickets/ })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await expect(page.getByRole('heading', { name: 'Business hours' })).toBeVisible();
  expect(violations).toEqual([]);
});
