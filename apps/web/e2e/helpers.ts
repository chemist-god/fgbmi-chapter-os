import { expect, type Page, type TestInfo } from '@playwright/test';

/** Demo logins from apps/api/prisma/seed.ts (password from SEED_PASSWORD, default below). */
export const LOGINS = {
  president: 'president@demo.chapter-os.app',
  membershipLead: 'membership@demo.chapter-os.app',
  membershipOfficer: 'officer@demo.chapter-os.app',
  financeOfficer: 'finance.officer@demo.chapter-os.app',
  member: 'member@demo.chapter-os.app',
} as const;
export const PASSWORD = process.env.SEED_PASSWORD ?? 'Password123!';

export async function login(page: Page, who: keyof typeof LOGINS) {
  await page.goto('/login');
  await page.getByLabel('Phone number or email').fill(LOGINS[who]);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: /^Welcome/ })).toBeVisible();
}

/** A per-project tag, so phone and desktop runs create different records in the shared data. */
export const tag = (info: TestInfo) => (info.project.name === 'desktop' ? 'Desk' : 'Phone');

/** Pages must not scroll sideways at 360 px. */
export async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}
