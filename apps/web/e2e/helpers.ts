import { expect, type Page } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const PASSWORD = 'Demo-pass-123';
export const demo = (who: string) => `${who}@demo.carebridge.dev`;
const OUTBOX = path.join(import.meta.dirname, '.outbox');

export async function login(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

/** Signs in and opens the demo organization's ticket list. */
export async function openAcme(page: Page, who: string) {
  await login(page, demo(who));
  await page.getByRole('link', { name: 'Acme Support' }).click();
  await expect(page).toHaveURL(/\/app\/o\/[0-9a-f-]+\/tickets/);
}

/** Polls the file outbox for the newest email to `to` and returns the first link containing `pathPart`. */
export async function linkFromEmail(to: string, pathPart: string, timeoutMs = 15_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const files = readdirSync(OUTBOX).sort().reverse();
      for (const f of files) {
        const m = JSON.parse(readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string; text: string };
        if (m.to !== to) continue;
        const link = m.text.match(new RegExp(`https?://\\S*${pathPart.replace(/[/?]/g, '\\$&')}\\S*`))?.[0];
        if (link) return link;
      }
    } catch {
      /* outbox not created yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No email to ${to} containing ${pathPart}`);
}

export function emailsTo(to: string): { subject: string; text: string; html: string }[] {
  try {
    return readdirSync(OUTBOX)
      .sort()
      .map((f) => JSON.parse(readFileSync(path.join(OUTBOX, f), 'utf8')))
      .filter((m) => m.to === to);
  } catch {
    return [];
  }
}

export const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
