import { test, expect } from '@playwright/test';

const BACKEND_UP = Boolean(process.env.BACKEND_URL);

test.describe('ArbMonitor arbitrage terminal', () => {
  test('renders the terminal shell', async ({ page }) => {
    await page.goto('/');

    // Brand + status bar exist (pill text starts with FEED).
    await expect(page.getByText('ARB·MONITOR')).toBeVisible();
    await expect(page.getByText(/^FEED /)).toBeVisible();

    // Arbitrage sections render their panels (data may still be loading).
    await expect(page.getByText('Best Net Edge')).toBeVisible();
    await expect(page.getByText(/All Routes Ranked/i)).toBeVisible();
    await expect(
        page.getByText('Cross-Exchange Quotes', { exact: true }),
      ).toBeVisible();
    await expect(page.getByText('Route Matrix', { exact: false }).first()).toBeVisible();
  });

  // Live-stream assertions only make sense with the NestJS backend running.
  (BACKEND_UP ? test : test.skip)('goes live over SSE and streams quotes', async ({ page }) => {
    await page.goto('/');
    // The connection pill reads exactly LIVE (not "3/4 live" or "Live Feed").
    await expect(page.getByText('LIVE', { exact: true })).toBeVisible({
      timeout: 20_000,
    });
    // Quotes arrive once venues respond ("n/m live" counter in the quotes panel).
    await expect(page.getByText(/\d+\/\d+ live/).first()).toBeVisible({
      timeout: 20_000,
    });
  });
});
