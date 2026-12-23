import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { openAcme } from './helpers';

/** Fails on serious or critical WCAG 2.1 A/AA violations reported by axe-core. */
async function audit(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${label}: ${v.id} – ${v.help} (${v.nodes.length})`)).toEqual([]);
}

test('public pages', async ({ page }) => {
  for (const [path, heading] of [
    ['/login', 'Sign in'],
    ['/register', 'Create your account'],
    ['/forgot-password', 'Reset your password'],
    ['/portal/acme', 'Acme Support support'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await audit(page, path);
  }
});

test('staff workspace pages', async ({ page }) => {
  await openAcme(page, 'admin');
  await audit(page, 'queue');
  await page.getByRole('link', { name: 'Export to CSV is missing columns' }).click();
  await expect(page.getByText('Reproduced on staging')).toBeVisible();
  await audit(page, 'ticket (staff)');
  for (const [link, check] of [
    ['Dashboard', 'Agent workload'],
    ['Customers', 'Gita (Globex Corp)'],
    ['Teams', 'Billing'],
    ['Members', 'Invite staff'],
    ['Settings', 'Business hours'],
    ['Audit log', 'Audit log'],
  ] as const) {
    await page.getByRole('link', { name: link }).first().click();
    await expect(page.getByText(check).first()).toBeVisible();
    await audit(page, link);
  }
});

test('customer portal pages', async ({ page }) => {
  await openAcme(page, 'customer');
  await audit(page, 'my tickets');
  await page.getByRole('link', { name: 'Export to CSV is missing columns' }).click();
  await audit(page, 'ticket (customer)');
  await page.goto(page.url().replace(/tickets\/.*/, 'tickets/new'));
  await audit(page, 'new ticket');
});

test('keyboard: skip link moves focus to the main content', async ({ page }) => {
  await openAcme(page, 'agent');
  await expect(page.getByRole('table')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
});
