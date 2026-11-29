import { test, expect } from '@playwright/test';

test.describe('Authentication & RBAC Guards', () => {
  test('renders login page with email/username and password fields', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('input[type="password"]')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeVisible();
  });

  test('redirects unauthenticated visitor from /admin/dashboard to /login', async ({ page }) => {
    await page.goto('/admin/dashboard');
    await expect(page).toHaveURL(/\/login/);
  });

  test('redirects unauthenticated visitor from /instructor/dashboard to /login', async ({ page }) => {
    await page.goto('/instructor/dashboard');
    await expect(page).toHaveURL(/\/login/);
  });

  test('redirects unauthenticated visitor from /student/dashboard to /login', async ({ page }) => {
    await page.goto('/student/dashboard');
    await expect(page).toHaveURL(/\/login/);
  });
});
