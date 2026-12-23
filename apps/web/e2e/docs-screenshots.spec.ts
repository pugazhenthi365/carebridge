import { expect, test } from '@playwright/test';
import path from 'node:path';
import { openAcme } from './helpers';

/**
 * Regenerates the README screenshots (docs/screenshots). Skipped unless
 * SCREENSHOTS=1:  SCREENSHOTS=1 npx playwright test docs-screenshots --project=desktop
 */
test.skip(!process.env.SCREENSHOTS, 'Set SCREENSHOTS=1 to regenerate documentation screenshots');
const out = (name: string) => path.join(import.meta.dirname, '..', '..', '..', 'docs', 'screenshots', `${name}.png`);

test('capture documentation screenshots', async ({ browser }) => {
  const shot = async (who: string, name: string, go: (p: import('@playwright/test').Page) => Promise<void>, size = { width: 1360, height: 860 }) => {
    const page = await (await browser.newContext({ viewport: size, deviceScaleFactor: 1 })).newPage();
    await openAcme(page, who);
    await go(page);
    await page.screenshot({ path: out(name) });
  };
  await shot('agent', 'agent-queue', async (p) => {
    await expect(p.getByRole('table')).toBeVisible();
  });
  await shot('agent', 'agent-ticket', async (p) => {
    await p.getByRole('link', { name: 'Export to CSV is missing columns' }).click();
    await expect(p.getByText('Reproduced on staging')).toBeVisible();
  });
  await shot('customer', 'customer-ticket', async (p) => {
    await p.getByRole('link', { name: 'Export to CSV is missing columns' }).click();
    await expect(p.getByText('Thanks for reporting')).toBeVisible();
  });
  await shot('manager', 'manager-dashboard', async (p) => {
    await p.getByRole('link', { name: 'Dashboard' }).first().click();
    await expect(p.getByRole('img', { name: /Daily tickets/ })).toBeVisible();
  });
  await shot('admin', 'admin-settings', async (p) => {
    await p.getByRole('link', { name: 'Settings' }).first().click();
    await expect(p.getByRole('heading', { name: 'Holidays' })).toBeVisible();
  });
  await shot('lead', 'team-lead-teams', async (p) => {
    await p.getByRole('link', { name: 'Teams' }).first().click();
    await expect(p.getByRole('heading', { name: 'Billing' })).toBeVisible();
  });
  await shot('agent', 'mobile-queue', async (p) => {
    await expect(p.getByRole('table')).toBeVisible();
  }, { width: 390, height: 844 });
});
