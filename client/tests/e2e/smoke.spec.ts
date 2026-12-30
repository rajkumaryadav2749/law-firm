import { expect, test } from '@playwright/test';

test('renders built client preview with locked palette tokens and zero runtime errors', async ({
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
  await expect(
    page.getByRole('heading', { level: 1, name: 'Multi-Firm Law Firm Management System' }),
  ).toBeVisible();
  await expect(page.getByText('SCAFFOLDING · NON-PRODUCTION')).toBeVisible();

  const bodyBackground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bodyBackground).toBe('rgb(245, 243, 238)');

  const mainBackground = await page
    .getByRole('main')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(mainBackground).toBe('rgb(245, 243, 238)');

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
