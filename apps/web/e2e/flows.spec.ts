import { expect, test } from '@playwright/test';
import { expectNoSidewaysScroll, login, LOGINS, PASSWORD, tag } from './helpers';

test('login: a wrong password is refused, the right one opens the overview', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number or email').fill(LOGINS.member);
  await page.getByLabel('Password').fill(`${PASSWORD}-wrong`);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await login(page, 'member');
  // An ordinary member sees their own dashboard and no finance.
  await expect(page.getByText('My dues outstanding')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Finance' })).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});

test('the overview and finance pages fit the screen', async ({ page }) => {
  await login(page, 'president');
  await expectNoSidewaysScroll(page);
  await page.goto('/finance');
  await expect(page.getByText('Net recorded')).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('register a member', async ({ page }, info) => {
  const last = `E2e${tag(info)}`;
  await login(page, 'membershipLead');
  await page.goto('/members/new');
  await page.getByLabel('First name').fill('Ama');
  await page.getByLabel('Last name').fill(last);
  await page
    .getByLabel('Phone', { exact: true })
    .fill(info.project.name === 'desktop' ? '0245550101' : '0245550102');
  await page.getByRole('button', { name: 'Add member' }).click();
  await expect(page).toHaveURL(/\/members\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: new RegExp(`Ama ${last}`) })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('door check-in', async ({ page }, info) => {
  await login(page, 'membershipOfficer');
  await page.goto('/check-in');
  // With one meeting today the launcher jumps straight to it.
  await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/);
  const number = info.project.name === 'desktop' ? 'YEA-0030' : 'YEA-0031';
  await page.getByLabel('Find member to check in').fill(number);
  const row = page.getByRole('listitem').filter({ hasText: number });
  await row.getByRole('button', { name: 'Check in' }).click();
  await expect(row.getByText('Present')).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('record a subscription payment', async ({ page }) => {
  await login(page, 'financeOfficer');
  await page.goto('/subscriptions');
  await page.getByLabel('Status').selectOption('unpaid');
  const button = page.getByRole('button', { name: 'Record payment' }).first();
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Record payment' });
  await dialog.getByLabel('Amount (GH₵)').fill('50');
  await dialog.getByRole('button', { name: 'Save payment' }).click();
  await expect(dialog).toBeHidden();
  await expectNoSidewaysScroll(page);
});

test('record a breakfast ticket payment', async ({ page }) => {
  await login(page, 'financeOfficer');
  await page.goto('/breakfast');
  await page.locator('main a[href^="/breakfast/"]').first().click();
  await expect(page).toHaveURL(/\/breakfast\/[0-9a-f-]{36}$/);
  await page.getByRole('button', { name: 'Record payment' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Record payment' });
  await dialog.getByLabel('Amount (GH₵)').fill('150');
  await dialog.getByRole('button', { name: 'Save payment' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('import members from a spreadsheet', async ({ page }, info) => {
  const t = tag(info);
  const n = info.project.name === 'desktop' ? '7' : '8';
  const csv = [
    'First name,Last name,Phone',
    `Kofi,Import${t}One,02455502${n}1`,
    `Esi,Import${t}Two,02455502${n}2`,
  ].join('\n');
  await login(page, 'membershipLead');
  await page.goto('/members/import');
  await page.locator('input[type="file"]').setInputFiles({
    name: `members-${t}.csv`,
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await expect(page.getByText('2 rows in file')).toBeVisible();
  await page.getByRole('button', { name: '3. Confirm import' }).click();
  await expect(page.getByText('members imported')).toBeVisible();
  await expectNoSidewaysScroll(page);
});
