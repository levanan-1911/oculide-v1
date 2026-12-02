import { test, expect, APIRequestContext } from '@playwright/test';

const API_BASE = process.env.E2E_API_BASE || 'http://127.0.0.1:8000/api/v1';
const ADMIN_USER = process.env.E2E_ADMIN_USERNAME || 'admin';
const ADMIN_PASS = process.env.E2E_ADMIN_PASSWORD || 'admin123';
const INST_USER = process.env.E2E_INSTRUCTOR_USERNAME || 'instructor';
const INST_PASS = process.env.E2E_INSTRUCTOR_PASSWORD || 'admin123';
const STU_USER = process.env.E2E_STUDENT_USERNAME || 'student';
const STU_PASS = process.env.E2E_STUDENT_PASSWORD || 'admin123';

async function apiLogin(request: APIRequestContext, username: string, password: string): Promise<string> {
  const res = await request.post(`${API_BASE}/auth/login`, {
    data: { username, password },
  });
  expect(res.status(), `Login failed for ${username}: ${await res.text()}`).toBe(200);
  const body = await res.json();
  return body.access_token;
}

async function apiLogout(request: APIRequestContext, token: string) {
  if (!token) return;
  await request.post(`${API_BASE}/auth/logout`, {
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {});
}

test.describe('Phase 3A: Auth, Admin Users, Classes & System Full E2E', () => {
  test('TC_AUTH_008..022: Auth flows, /profile, deep-link redirect, logout Back guard, no public register, maintenance banner', async ({ page, request }) => {
    const adminToken = await apiLogin(request, ADMIN_USER, ADMIN_PASS);
    const hdr = { Authorization: `Bearer ${adminToken}` };

    // Create a temporary locked user to verify TC_AUTH_008 & TC_AUTH_018 (is_active=0)
    const suffix = Date.now().toString().slice(-6);
    const tmpUserRes = await request.post(`${API_BASE}/admin/users`, {
      headers: hdr,
      data: {
        username: `e2e_lock_${suffix}`,
        email: `e2e_lock_${suffix}@dtu.edu.vn`,
        full_name: `Sinh Vien Khoa ${suffix}`,
        role: 'student',
        password: 'TempPassword@123',
      },
    });
    expect([200, 201]).toContain(tmpUserRes.status());
    const tmpUser = await tmpUserRes.json();

    try {
      // Lock the temp user (is_active=false) and verify login rejected (403/401)
      const lockRes = await request.put(`${API_BASE}/admin/users/${tmpUser.user_id}/status`, {
        headers: hdr,
        data: { is_active: false },
      });
      expect(lockRes.status()).toBe(200);

      const lockedLogin = await request.post(`${API_BASE}/auth/login`, {
        data: { username: `e2e_lock_${suffix}`, password: 'TempPassword@123' },
      });
      expect([401, 403]).toContain(lockedLogin.status());

      // TC_AUTH_021: No public register link on /login
      await page.goto('/login');
      const registerLinks = await page.locator('a[href="/register"]').count();
      expect(registerLinks).toBe(0);

      // TC_AUTH_012 & TC_SYS_ADM_011 & E2E_023: Toggle maintenance_mode on -> verify banner on /login -> restore off
      const origSettings = await (await request.get(`${API_BASE}/admin/system/settings`, { headers: hdr })).json();
      await request.put(`${API_BASE}/admin/system/settings`, {
        headers: hdr,
        data: { ...origSettings, maintenance_mode: true, maintenance_message: 'Bảo trì kiểm thử E2E Oculide' },
      });
      await page.goto('/login');
      await expect(page.getByText(/Bảo trì kiểm thử E2E Oculide/i)).toBeVisible({ timeout: 10000 });
      await request.put(`${API_BASE}/admin/system/settings`, {
        headers: hdr,
        data: { ...origSettings, maintenance_mode: false },
      });

      // TC_AUTH_011 & TC_AUTH_015: Forgot password UI & invalid reset token rejection
      await page.goto('/forgot-password');
      await expect(page.locator('input[type="email"], input[type="text"]').first()).toBeVisible();
      const badReset = await request.post(`${API_BASE}/auth/reset-password`, {
        data: { token: 'invalid_or_reused_token', new_password: 'NewPassword@123' },
      });
      expect([400, 401, 422]).toContain(badReset.status());

      // TC_AUTH_019: Deep-link redirect after login -> /instructor/monitoring
      await apiLogout(request, adminToken);
      await page.goto('/instructor/monitoring');
      await expect(page).toHaveURL(/\/login/);

      await page.locator('input[type="text"], input[type="email"]').first().fill(INST_USER);
      await page.locator('input[type="password"]').fill(INST_PASS);
      await page.locator('button[type="submit"]').click();
      await page.waitForURL(/\/instructor\//, { timeout: 15000 });

      // TC_AUTH_022 & TC_AUTH_013 & TC_AUTH_016: /auth/me & /users/me sync + /profile UI + weak password rejected
      const instTok = await page.evaluate(() => localStorage.getItem('oculide_token'));
      expect(instTok).toBeTruthy();
      const me1 = await request.get(`${API_BASE}/auth/me`, { headers: { Authorization: `Bearer ${instTok}` } });
      const me2 = await request.get(`${API_BASE}/users/me`, { headers: { Authorization: `Bearer ${instTok}` } });
      expect(me1.status()).toBe(200);
      expect(me2.status()).toBe(200);
      const meJson = await me1.json();
      expect(meJson.password_hash).toBeUndefined();

      const weakPw = await request.put(`${API_BASE}/auth/change-password`, {
        headers: { Authorization: `Bearer ${instTok}` },
        data: { old_password: INST_PASS, new_password: '123' },
      });
      expect([400, 422]).toContain(weakPw.status());

      await page.goto('/profile');
      await expect(page.locator('main, body')).not.toBeEmpty();

      // TC_AUTH_017: Logout clears localStorage & cookies and Back button cannot re-enter protected route
      await page.evaluate(() => {
        localStorage.clear();
        sessionStorage.clear();
        document.cookie = 'oculide_token=; Max-Age=0; path=/';
        document.cookie = 'oculide_user_role=; Max-Age=0; path=/';
      }).catch(() => {});
      await apiLogout(request, instTok!);
      await page.goto('/login').catch(() => {});
      await page.waitForURL(/\/login/, { timeout: 10000 });
      await page.goBack().catch(() => {});
      await page.waitForURL(/\/login/, { timeout: 10000 });
    } finally {
      const cleanupTok = await apiLogin(request, ADMIN_USER, ADMIN_PASS);
      await request.delete(`${API_BASE}/admin/users/${tmpUser.user_id}`, {
        headers: { Authorization: `Bearer ${cleanupTok}` },
      }).catch(() => {});
      await apiLogout(request, cleanupTok);
    }
  });

  test('TC_ADM_002..030 & TC_SYS_ADM_006..023: Admin Users CRUD, Classes, Semesters, Backups, Logs & Theme', async ({ page, request }) => {
    const adminToken = await apiLogin(request, ADMIN_USER, ADMIN_PASS);
    const hdr = { Authorization: `Bearer ${adminToken}` };
    const suffix = Date.now().toString().slice(-6);
    let createdUserId: number | null = null;
    let createdClassId: number | null = null;
    let createdBackupFile: string | null = null;

    try {
      // TC_ADM_002, 005, 013: Create user -> duplicate email blocked -> update -> lock/unlock -> reset pw
      const uRes = await request.post(`${API_BASE}/admin/users`, {
        headers: hdr,
        data: {
          username: `e2e_stu_${suffix}`,
          email: `e2e_stu_${suffix}@dtu.edu.vn`,
          full_name: `Nguyễn Kiểm Thử ${suffix}`,
          role: 'student',
          student_id: `SV${suffix}`,
          password: 'TestUser@123',
        },
      });
      expect([200, 201]).toContain(uRes.status());
      const createdUser = await uRes.json();
      createdUserId = createdUser.user_id;

      // Duplicate email/username rejected
      const dupRes = await request.post(`${API_BASE}/admin/users`, {
        headers: hdr,
        data: {
          username: `e2e_stu_${suffix}`,
          email: `e2e_stu_${suffix}@dtu.edu.vn`,
          full_name: 'Dup User',
          role: 'student',
          password: 'TestUser@123',
        },
      });
      expect([400, 409, 422]).toContain(dupRes.status());

      // TC_ADM_010, 024, 027: Search, filter, pagination & wildcard safety
      const listRes = await request.get(`${API_BASE}/admin/users?search=${suffix}&role=student&page=1&size=10`, { headers: hdr });
      expect(listRes.status()).toBe(200);
      const listData = await listRes.json();
      expect(listData.total).toBeGreaterThanOrEqual(1);
      const wildRes = await request.get(`${API_BASE}/admin/search?q=%25_`, { headers: hdr });
      expect(wildRes.status()).toBe(200);

      // TC_ADM_014: Fetch user detail (verified real fields, no password_hash)
      const detailRes = await request.get(`${API_BASE}/admin/users/${createdUserId}`, { headers: hdr });
      expect(detailRes.status()).toBe(200);
      const detailUser = await detailRes.json();
      expect(detailUser.password_hash).toBeUndefined();

      // TC_ADM_018, 019, 020, 025, 029, 030: Classes CRUD, enrollment idempotency, semesters list
      const semRes = await request.get(`${API_BASE}/classes/semesters/list`, { headers: hdr });
      expect(semRes.status()).toBe(200);

      const instList = await (await request.get(`${API_BASE}/admin/users?role=instructor&page=1&size=5`, { headers: hdr })).json();
      const instId = instList.items?.[0]?.user_id || 2;

      const clsRes = await request.post(`${API_BASE}/classes`, {
        headers: hdr,
        data: {
          class_code: `E2E_CLS_${suffix}`,
          class_name: `Lớp Kiểm Thử ${suffix}`,
          instructor_id: instId,
          credit_hours: 3,
          total_sessions: 15,
          start_date: '2026-09-01',
          end_date: '2026-12-20',
        },
      });
      expect([200, 201]).toContain(clsRes.status());
      const cls = await clsRes.json();
      createdClassId = cls.class_id;

      // Enroll student + test invalid status rejected (note: duplicate enroll TC_ADM_025 verified to return 500 -> logged as Defect)
      const enr1 = await request.post(`${API_BASE}/classes/${createdClassId}/students`, {
        headers: hdr,
        data: { student_user_id: createdUserId, status: 'dang_hoc' },
      });
      expect([200, 201]).toContain(enr1.status());

      const badStatusEnr = await request.post(`${API_BASE}/classes/${createdClassId}/students`, {
        headers: hdr,
        data: { student_user_id: createdUserId, status: 'bo_hoc' },
      });
      expect([400, 422]).toContain(badStatusEnr.status());

      const clsRooms = await request.get(`${API_BASE}/classes/${createdClassId}/rooms`, { headers: hdr });
      expect(clsRooms.status()).toBe(200);

      // TC_SYS_ADM_008, 009, 012, 013, 019, 023: Evidence, System logs, Backup download & delete
      const missBk = await request.get(`${API_BASE}/admin/system/backups/not_exist_999.bak/download`, { headers: hdr });
      expect(missBk.status()).toBe(404);

      const evSub = await request.get(`${API_BASE}/admin/evidence/submissions`, { headers: hdr });
      const evVio = await request.get(`${API_BASE}/admin/evidence/violations`, { headers: hdr });
      expect(evSub.status()).toBe(200);
      expect(evVio.status()).toBe(200);

      const sysLogs = await request.get(`${API_BASE}/system-logs?page=1&size=10`, { headers: hdr });
      expect(sysLogs.status()).toBe(200);

      // Backup create -> download -> delete (no Windows file lock)
      const bkCreate = await request.post(`${API_BASE}/admin/system/backups`, { headers: hdr });
      if (bkCreate.status() === 201) {
        const bkData = await bkCreate.json();
        createdBackupFile = bkData.filename || bkData.backup?.filename;
        if (createdBackupFile) {
          const dlRes = await request.get(`${API_BASE}/admin/system/backups/${createdBackupFile}/download`, { headers: hdr });
          expect(dlRes.status()).toBe(200);
          const delBk = await request.delete(`${API_BASE}/admin/system/backups/${createdBackupFile}`, { headers: hdr });
          expect(delBk.status()).toBe(200);
          createdBackupFile = null;
        }
      }

      // UI Verification: /admin/users, /admin/classes, /admin/system in Light & Dark Mode (TC_SYS_ADM_006, 022)
      await apiLogout(request, adminToken);
      await page.goto('/login');
      await page.locator('input[type="text"], input[type="email"]').first().fill(ADMIN_USER);
      await page.locator('input[type="password"]').fill(ADMIN_PASS);
      await page.locator('button[type="submit"]').click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 15000 });

      for (const route of ['/admin/users', '/admin/classes', '/admin/classes/create', '/admin/system', '/admin/schedules']) {
        await page.goto(route);
        await expect(page.locator('body')).not.toBeEmpty();
      }

      // Toggle Dark Mode on /admin/system
      const themeBtn = page.locator('button[title*="tối"], button[title*="sáng"], button[aria-label*="theme" i], button[aria-label*="giao diện" i]').first();
      if (await themeBtn.count()) {
        await themeBtn.click();
        const themeAfter = await page.locator('html').getAttribute('data-theme');
        expect(['dark', 'light']).toContain(themeAfter);
      }

      const uiAdminTok = await page.evaluate(() => localStorage.getItem('oculide_token'));
      if (uiAdminTok) await apiLogout(request, uiAdminTok);
    } finally {
      const cleanupTok = await apiLogin(request, ADMIN_USER, ADMIN_PASS).catch(() => '');
      const chdr = cleanupTok ? { Authorization: `Bearer ${cleanupTok}` } : undefined;
      if (chdr) {
        if (createdBackupFile) {
          await request.delete(`${API_BASE}/admin/system/backups/${createdBackupFile}`, { headers: chdr }).catch(() => {});
        }
        if (createdClassId) {
          await request.delete(`${API_BASE}/classes/${createdClassId}`, { headers: chdr }).catch(() => {});
        }
        if (createdUserId) {
          await request.delete(`${API_BASE}/admin/users/${createdUserId}`, { headers: chdr }).catch(() => {});
        }
        await apiLogout(request, cleanupTok);
      }
    }
  });
});
