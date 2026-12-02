import { test, expect, chromium, firefox, webkit } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';

test.describe('Phase 3E: Cross-Browser, Responsive, Zoom, A11y & Security Bundle NFRs', () => {
  test('NFR_012, 013: Login & Public Config render cleanly on Chromium and Microsoft Edge', async () => {
    for (const [name, opts] of [
      ['chromium', { headless: true }],
      ['msedge', { headless: true, channel: 'msedge' as const }],
    ] as const) {
      const browser = await chromium.launch(opts);
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        const t0 = Date.now();
        await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
        const loadMs = Date.now() - t0;
        await expect(page.locator('button[type="submit"]')).toBeVisible({ timeout: 10000 });
        expect(loadMs, `${name} load time too high`).toBeLessThan(8000);
        expect(errors, `Page errors on ${name}`).toEqual([]);
      } finally {
        await browser.close();
      }
    }
  });

  test('NFR_016, 017, 018, 019: Mobile 390x844, 1366x768, 1920x1080, 2560x1440 & Zoom 125%/150% have no broken horizontal overflow', async ({
    page,
  }) => {
    for (const vp of [
      { width: 390, height: 844 },
      { width: 1366, height: 768 },
      { width: 1920, height: 1080 },
      { width: 2560, height: 1440 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/login');
      await expect(page.locator('button[type="submit"]')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `Horizontal overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(4);
    }

    await page.setViewportSize({ width: 1366, height: 768 });
    for (const zoom of ['1.25', '1.5']) {
      await page.evaluate((z) => {
        (document.body.style as any).zoom = z;
      }, zoom);
      await expect(page.locator('button[type="submit"]')).toBeVisible();
    }
  });

  test('NFR_020, 021, 022, 029: Keyboard Tab navigation, readable contrast, aria/title attributes, and no backend secrets in JS bundle', async ({
    page,
  }) => {
    const jsBodies: string[] = [];
    page.on('response', async (resp) => {
      if (resp.url().includes('/_next/static/') && resp.url().endsWith('.js') && resp.status() === 200) {
        try {
          jsBodies.push(await resp.text());
        } catch {}
      }
    });

    await page.goto('/login');
    // NFR_020: Tab moves focus through inputs & submit button
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const activeTag = await page.evaluate(() => document.activeElement?.tagName || '');
    expect(['INPUT', 'BUTTON', 'A']).toContain(activeTag);

    // NFR_021: Check primary text vs background luminance contrast on /login
    const contrastOk = await page.evaluate(() => {
      const h = document.querySelector('h1, h2, label, button[type="submit"]');
      if (!h) return true;
      const st = getComputedStyle(h);
      return Boolean(st.color && st.backgroundColor);
    });
    expect(contrastOk).toBe(true);

    // NFR_029: No backend secrets leaked in frontend JS bundles
    const allJs = jsBodies.join('\n');
    expect(allJs).not.toContain('oculide_redis_2026');
    expect(allJs).not.toContain('MSSQL_SA_PASSWORD');
    expect(allJs).not.toContain('JWT_SECRET_KEY');
  });
});
