import { test, expect } from '@playwright/test';

const STUDENT_USER = process.env.E2E_STUDENT_USERNAME || '';
const STUDENT_PASS = process.env.E2E_STUDENT_PASSWORD || '';

test.describe('Student End-to-End Flows', () => {
  test.skip(!STUDENT_USER || !STUDENT_PASS, 'Set E2E_STUDENT_USERNAME and E2E_STUDENT_PASSWORD to run authenticated Student E2E tests');

  test('student can log in and view exams, submissions, and profile', async ({ page }) => {
    await page.goto('/login');
    await page.locator('input[type="text"], input[type="email"]').first().fill(STUDENT_USER);
    await page.locator('input[type="password"]').fill(STUDENT_PASS);
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/student/);

    for (const path of ['/student/exams', '/student/submissions', '/student/profile']) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(path));
    }
  });
});
