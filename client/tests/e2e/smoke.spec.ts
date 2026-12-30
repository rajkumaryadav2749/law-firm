import { expect, test } from '@playwright/test';

test('renders 4-panel DEMO 1 shell with static Firm Badge, palette tokens, and zero runtime errors', async ({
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

  await expect(page).toHaveTitle('Multi-Firm Law Firm Management System');
  await expect(page.getByTestId('prototype-banner')).toBeVisible();
  await expect(page.getByTestId('static-firm-badge')).toContainText('FA · Verma & Associates LLP');
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.getByTestId('kpi-card')).toHaveCount(10);

  const bodyBackground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bodyBackground).toBe('rgb(245, 243, 238)');

  const mainBackground = await page
    .getByRole('main')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(mainBackground).toBe('rgb(245, 243, 238)');

  const panelPreview = page.getByRole('region', { name: /DEMO 1 panel preview selector/i });

  await panelPreview.getByRole('button', { name: 'Super Admin' }).click();
  await expect(page.getByTestId('platform-scope-badge')).toContainText('GLOBAL PLATFORM SCOPE');
  await expect(page.getByTestId('static-firm-badge')).toHaveCount(0);

  await panelPreview.getByRole('button', { name: 'User' }).click();
  await expect(page.getByTestId('kpi-card')).toHaveCount(8);

  await panelPreview.getByRole('button', { name: 'Staff' }).click();
  await expect(page.getByTestId('kpi-card')).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Counsel Payouts' })).toHaveCount(0);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
