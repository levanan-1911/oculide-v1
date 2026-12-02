import { test, expect } from '@playwright/test';

const STUDENT_USER = process.env.E2E_STUDENT_USERNAME || 'student';
const STUDENT_PASS = process.env.E2E_STUDENT_PASSWORD || 'admin123';

test.describe('Student End-to-End Flows', () => {
  test('student can log in and view exams, schedule, submissions, violations, device-check, and profile', async ({ page }) => {
    const uncaughtErrors: string[] = [];
    page.on('pageerror', (err) => uncaughtErrors.push(err.message));

    await page.goto('/login');
    await page.locator('input[type="text"], input[type="email"]').first().fill(STUDENT_USER);
    await page.locator('input[type="password"]').fill(STUDENT_PASS);
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/student/, { timeout: 15000 });

    try {
      for (const path of [
        '/student/exams',
        '/student/schedule',
        '/student/submissions',
        '/student/violations',
        '/student/device-check',
        '/student/profile',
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
