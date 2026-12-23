import { expect, test } from '@playwright/test';
import { openAcme } from './helpers';

test.describe('mobile layout (Pixel 7)', () => {
  test('navigation drawer, no horizontal page overflow, ticket detail usable', async ({ page }) => {
    await openAcme(page, 'agent');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0); // sidebar hidden
    await page.getByRole('button', { name: 'Open menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Navigation' });
    await drawer.getByRole('link', { name: 'Customers' }).click();
    await expect(page.getByRole('heading', { name: 'Customers' })).toBeVisible();
    await expect(drawer).toHaveCount(0);

    await page.goBack();
    await page.getByRole('link', { name: 'Cannot log in after password change' }).click();
    await expect(page.getByLabel('Reply')).toBeVisible();
    const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow2).toBeLessThanOrEqual(1);
  });

  test('customer portal on a phone', async ({ page }) => {
    await openAcme(page, 'customer2');
    await expect(page.getByRole('heading', { name: 'My tickets' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
