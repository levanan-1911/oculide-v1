import { test, expect } from '@playwright/test';

const ADMIN_USER = process.env.E2E_ADMIN_USERNAME || 'admin';
const ADMIN_PASS = process.env.E2E_ADMIN_PASSWORD || 'admin123';

test.describe('Admin End-to-End Flows', () => {
  test('admin can log in and navigate across all core management modules', async ({ page }) => {
    const uncaughtErrors: string[] = [];
    page.on('pageerror', (err) => uncaughtErrors.push(err.message));

    await page.goto('/login');
    await page.locator('input[type="text"], input[type="email"]').first().fill(ADMIN_USER);
    await page.locator('input[type="password"]').fill(ADMIN_PASS);
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/admin/, { timeout: 15000 });

    try {
      for (const path of [
        '/admin/users',
        '/admin/classes',
        '/admin/questions',
        '/admin/schedules',
        '/admin/system',
        '/admin/profile',
      ]) {
        await page.goto(path);
        await expect(page).toHaveURL(new RegExp(path));
        await expect(page.locator('body')).not.toBeEmpty();
      }
    } finally {
      await page.evaluate(async () => {
        const token = localStorage.getItem('oculide_token');
        if (token) {
          await fetch('/api/v1/auth/logout', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => {});
        }
      });
    }

    expect(uncaughtErrors).toEqual([]);
  });
});
