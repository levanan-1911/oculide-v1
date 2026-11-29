import { test, expect } from '@playwright/test';

const ADMIN_USER = process.env.E2E_ADMIN_USERNAME || '';
const ADMIN_PASS = process.env.E2E_ADMIN_PASSWORD || '';

test.describe('Admin End-to-End Flows', () => {
  test.skip(!ADMIN_USER || !ADMIN_PASS, 'Set E2E_ADMIN_USERNAME and E2E_ADMIN_PASSWORD to run authenticated Admin E2E tests');

  test('admin can log in and navigate across core management modules', async ({ page }) => {
    await page.goto('/login');
    await page.locator('input[type="text"], input[type="email"]').first().fill(ADMIN_USER);
    await page.locator('input[type="password"]').fill(ADMIN_PASS);
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/admin/);

    for (const path of ['/admin/users', '/admin/classes', '/admin/templates', '/admin/schedules', '/admin/logs']) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(path));
    }
  });
});
