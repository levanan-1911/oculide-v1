import { test, expect } from '@playwright/test';

const INSTRUCTOR_USER = process.env.E2E_INSTRUCTOR_USERNAME || '';
const INSTRUCTOR_PASS = process.env.E2E_INSTRUCTOR_PASSWORD || '';

test.describe('Instructor End-to-End Flows', () => {
  test.skip(!INSTRUCTOR_USER || !INSTRUCTOR_PASS, 'Set E2E_INSTRUCTOR_USERNAME and E2E_INSTRUCTOR_PASSWORD to run authenticated Instructor E2E tests');

  test('instructor can log in and access classes, questions, monitoring, and reports', async ({ page }) => {
    await page.goto('/login');
    await page.locator('input[type="text"], input[type="email"]').first().fill(INSTRUCTOR_USER);
    await page.locator('input[type="password"]').fill(INSTRUCTOR_PASS);
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/instructor/);

    for (const path of ['/instructor/classes', '/instructor/questions', '/instructor/schedules', '/instructor/monitoring', '/instructor/reports']) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(path));
    }
  });
});
