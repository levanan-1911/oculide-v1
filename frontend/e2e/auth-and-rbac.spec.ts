import { test, expect } from '@playwright/test';

const STUDENT_USER = process.env.E2E_STUDENT_USERNAME || 'student';
const STUDENT_PASS = process.env.E2E_STUDENT_PASSWORD || 'admin123';

test.describe('Authentication & RBAC Guards', () => {
  test('renders login page in Light Mode by default with required fields', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('input[type="text"], input[type="email"]').first()).toBeVisible();
    await expect(page.locator('input[type="password"]')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeVisible();

    const theme = await page.locator('html').getAttribute('data-theme');
    expect(theme).toBe('light');
  });

  test('shows Vietnamese validation message when submitting empty login form', async ({ page }) => {
    await page.goto('/login');
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText(/Chưa nhập Email hoặc Tên đăng nhập/i)).toBeVisible();
  });

  test('rejects invalid credentials without authenticating', async ({ page }) => {
    await page.goto('/login');
    await page.locator('input[type="text"], input[type="email"]').first().fill('nonexistent_e2e_user_99');
    await page.locator('input[type="password"]').fill('WrongPassword@123');
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/login/);
    await expect(page.locator('button[type="submit"]')).toBeEnabled({ timeout: 10000 });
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

  test('blocks student user from accessing /admin/dashboard via RBAC redirect', async ({ page }) => {
    await page.goto('/login');
    await page.locator('input[type="text"], input[type="email"]').first().fill(STUDENT_USER);
    await page.locator('input[type="password"]').fill(STUDENT_PASS);
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/student/, { timeout: 15000 });
    try {
      await page.goto('/admin/dashboard');
      await expect(page).toHaveURL(/\/student\/dashboard|\/login/, { timeout: 10000 });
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
  });
});
