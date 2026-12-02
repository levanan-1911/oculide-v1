import { test, expect } from '@playwright/test';

const INSTRUCTOR_USER = process.env.E2E_INSTRUCTOR_USERNAME || 'instructor';
const INSTRUCTOR_PASS = process.env.E2E_INSTRUCTOR_PASSWORD || 'admin123';

test.describe('Instructor End-to-End Flows', () => {
  test('instructor can log in and access classes, questions, rooms, schedules, monitoring, and reports', async ({ page }) => {
    const uncaughtErrors: string[] = [];
    page.on('pageerror', (err) => uncaughtErrors.push(err.message));

    await page.goto('/login');
    await page.locator('input[type="text"], input[type="email"]').first().fill(INSTRUCTOR_USER);
    await page.locator('input[type="password"]').fill(INSTRUCTOR_PASS);
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/instructor/, { timeout: 15000 });

    try {
      for (const path of [
        '/instructor/classes',
        '/instructor/questions',
        '/instructor/room',
        '/instructor/schedules',
        '/instructor/monitoring',
        '/instructor/reports',
        '/instructor/profile',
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
