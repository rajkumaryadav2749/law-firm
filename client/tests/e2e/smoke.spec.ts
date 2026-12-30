import { expect, test } from '@playwright/test';

test('renders all auth UI states cleanly with zero web-storage tokens and verifies /prototype DEMO 1 shell', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  await page.goto('/');

  await expect(page).toHaveURL(/\/login$/);
  await expect(page).toHaveTitle('Multi-Firm Law Firm Management System');
  await expect(
    page.getByRole('heading', { level: 1, name: /Sign in to Law Firm Workspace/i }),
  ).toBeVisible();
  await expect(page.getByRole('combobox')).toHaveCount(0);

  const bodyBackground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bodyBackground).toBe('rgb(245, 243, 238)');

  const storageCounts = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
  }));
  expect(storageCounts).toEqual({ local: 0, session: 0 });

  await page.goto('/platform/login');
  await expect(
    page.getByRole('heading', { level: 1, name: /Platform Administrator Sign In/i }),
  ).toBeVisible();
  await expect(page.getByLabel('Firm Code')).toHaveCount(0);

  await page.goto('/forgot-password');
  await expect(page.getByRole('heading', { level: 1, name: /Forgot Password/i })).toBeVisible();

  await page.goto('/reset-password');
  await expect(page.getByRole('heading', { level: 1, name: /Reset Password/i })).toBeVisible();

  await page.goto('/accept-invite');
  await expect(page.getByRole('heading', { level: 1, name: /Accept Invitation/i })).toBeVisible();

  await page.goto('/session-expired');
  await expect(page.getByRole('heading', { level: 1, name: /Session Expired/i })).toBeVisible();

  await page.goto('/account-disabled');
  await expect(page.getByRole('heading', { level: 1, name: /Account Unavailable/i })).toBeVisible();

  await page.goto('/unauthorized');
  await expect(page.getByRole('heading', { level: 1, name: /Unauthorized Route/i })).toBeVisible();

  await page.goto('/prototype');
  await expect(page.getByTestId('prototype-banner')).toBeVisible();
  await expect(page.getByTestId('static-firm-badge')).toContainText('FA · Verma & Associates LLP');
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.getByTestId('kpi-card')).toHaveCount(10);

  const panelPreview = page.getByRole('region', { name: /DEMO 1 panel preview selector/i });
  await panelPreview.getByRole('button', { name: 'Super Admin' }).click();
  await expect(page.getByTestId('platform-scope-badge')).toContainText('GLOBAL PLATFORM SCOPE');
  await panelPreview.getByRole('button', { name: 'User' }).click();
  await expect(page.getByTestId('kpi-card')).toHaveCount(8);
  await panelPreview.getByRole('button', { name: 'Staff' }).click();
  await expect(page.getByTestId('kpi-card')).toHaveCount(7);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
