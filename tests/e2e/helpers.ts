import { expect, type Page } from '@playwright/test';

/** Local-only synthetic demo password (same default as scripts/seed-local.mjs). */
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'Cobot-Demo-2026';

export async function signIn(page: Page, key: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(`${key}@demo.cobot.local`);
  await page.getByLabel('Password').fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
  await expect(page.locator('main#main')).toBeVisible();
}

/** Let the core's entrance motion settle before capturing a review screenshot. */
export async function capture(page: Page, name: string) {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `docs/screenshots/${name}.png`, fullPage: true });
}
