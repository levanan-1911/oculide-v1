import path from 'path';
import { test, expect, APIRequestContext } from '@playwright/test';

const API_BASE = process.env.E2E_API_BASE || 'http://127.0.0.1:8000/api/v1';
const ADMIN_USER = process.env.E2E_ADMIN_USERNAME || 'admin';
const ADMIN_PASS = process.env.E2E_ADMIN_PASSWORD || 'admin123';
const INST_USER = process.env.E2E_INSTRUCTOR_USERNAME || 'instructor';
const INST_PASS = process.env.E2E_INSTRUCTOR_PASSWORD || 'admin123';

const TEST_DATA_DIR = path.resolve(__dirname, '../../docs/test_data');
const CLEAN_XLSX = path.join(TEST_DATA_DIR, 'students_clean_dtu.xlsx');
const SPLIT_XLSX = path.join(TEST_DATA_DIR, 'students_split_columns_and_missing_email.xlsx');
const DUP_XLSX = path.join(TEST_DATA_DIR, 'students_duplicate_and_invalid.xlsx');

async function apiLogin(request: APIRequestContext, username: string, password: string): Promise<string> {
  const res = await request.post(`${API_BASE}/auth/login`, { data: { username, password } });
  expect(res.status(), `Login failed for ${username}: ${await res.text()}`).toBe(200);
  return (await res.json()).access_token;
}

async function apiLogout(request: APIRequestContext, token: string) {
  if (!token) return;
  await request.post(`${API_BASE}/auth/logout`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
}

test.describe('Phase 7: Real .xlsx Import (@dtu.edu.vn) & Multi-Student Scenarios', () => {
  test('TC_ADM_004, 011, 016, 023, TC_STU_015, 025, TC_EXAM_025, TC_MON_018, E2E_015, E2E_017', async ({ page, request }) => {
    const suffix = Date.now().toString().slice(-4);
    const adminToken = await apiLogin(request, ADMIN_USER, ADMIN_PASS);
    const admHdr = { Authorization: `Bearer ${adminToken}` };

    const importedUsernames = [
      `qa.sv1.${suffix}`,
      `qa.sv2.${suffix}`,
      `qa.sv3.${suffix}`,
    ];
    const importedIds: number[] = [];
    let classId: string | null = null;
    let roomId: number | null = null;
    let questionId: number | null = null;
    let questionId2: number | null = null;

    try {
      // 1. Batch import 3 synthetic @dtu.edu.vn students + 1 duplicate + 1 invalid email (TC_ADM_004, TC_ADM_011, E2E_015)
      const batchRes = await request.post(`${API_BASE}/admin/users/batch-import`, {
        headers: admHdr,
        data: {
          role: 'student',
          users: [
            {
              username: importedUsernames[0],
              password: 'QaStudent@123',
              email: `qa.sv1.${suffix}@dtu.edu.vn`,
              full_name: 'Nguyễn Minh An',
              student_id: `292199${suffix}1`,
              lop_sinh_hoat: 'K29-TPM1',
            },
            {
              username: importedUsernames[1],
              password: 'QaStudent@123',
              email: `qa.sv2.${suffix}@dtu.edu.vn`,
              full_name: 'Trần Thị Bảo',
              student_id: `292199${suffix}2`,
              lop_sinh_hoat: 'K29-TPM1',
            },
            {
              username: importedUsernames[2],
              password: 'QaStudent@123',
              email: `qa.sv3.${suffix}@dtu.edu.vn`,
              full_name: 'Lê Hoàng Cường',
              student_id: `292199${suffix}3`,
              lop_sinh_hoat: 'K29-TPM1',
            },
            // Duplicate of SV1 -> must be safely reported in failed_count/errors without crashing DB
            {
              username: importedUsernames[0],
              password: 'QaStudent@123',
              email: `qa.sv1.${suffix}@dtu.edu.vn`,
              full_name: 'Nguyễn Minh An Trùng',
              student_id: `292199${suffix}1`,
            },
            // Invalid email format -> must be rejected
            {
              username: `qabad_${suffix}`,
              password: 'QaStudent@123',
              email: 'not-an-email',
              full_name: 'Bad Email',
            },
          ],
        },
      });
      expect(batchRes.status(), await batchRes.text()).toBe(200);
      const batchData = await batchRes.json();
      expect(batchData.total_imported).toBe(3);
      expect(batchData.failed_count).toBeGreaterThanOrEqual(1);

      // Lookup created user IDs & test TC_ADM_016 student search by MSSV
      const searchRes = await request.get(`${API_BASE}/classes/students/search?q=292199${suffix}`, { headers: admHdr });
      expect(searchRes.status()).toBe(200);
      const foundStudents = await searchRes.json();
      expect(foundStudents.length).toBe(3);
      for (const uname of importedUsernames) {
        const match = foundStudents.find((s: { username?: string; email?: string; user_id: number }) =>
          s.username === uname || (s.email || '').startsWith(`${uname}@`)
        );
        expect(match, `Missing student ${uname}`).toBeTruthy();
        importedIds.push(match.user_id);
      }

      // 2. Test UI real .xlsx upload on /admin/classes/create (TC_ADM_004, TC_ADM_023)
      await apiLogout(request, adminToken);
      await page.goto('/login');
      await page.locator('input[type="text"], input[type="email"]').first().fill(ADMIN_USER);
      await page.locator('input[type="password"]').fill(ADMIN_PASS);
      await page.locator('button[type="submit"]').click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 15000 });

      await page.goto('/admin/classes/create');
      const fileInput = page.locator('input[type="file"]').first();
      if (await fileInput.count()) {
        await fileInput.setInputFiles(CLEAN_XLSX);
        await expect(page.getByText(/Nguyễn Minh An/i).first()).toBeVisible({ timeout: 10000 });
        await fileInput.setInputFiles(SPLIT_XLSX);
        await expect(page.getByText(/Trần Thị Mai/i).first()).toBeVisible({ timeout: 10000 });
        await fileInput.setInputFiles(DUP_XLSX);
        await expect(page.getByText(/Nguyễn Minh An/i).first()).toBeVisible({ timeout: 10000 });
      }
      const uiAdmTok = await page.evaluate(() => localStorage.getItem('oculide_token'));
      if (uiAdmTok) await apiLogout(request, uiAdmTok);

      // 3. E2E_015 & TC_STU_025: Newly imported unenrolled SV3 logs in -> sees clean Empty State /student/dashboard -> changes password
      const sv3Page = page;
      await sv3Page.evaluate(() => {
        localStorage.clear();
        sessionStorage.clear();
        document.cookie = 'oculide_token=; Max-Age=0; path=/';
        document.cookie = 'oculide_user_role=; Max-Age=0; path=/';
      });
      await sv3Page.goto('/login');
      const pageErrors: string[] = [];
      sv3Page.on('pageerror', (e) => pageErrors.push(e.message));
      await sv3Page.locator('input[type="text"], input[type="email"]').first().fill(importedUsernames[2]);
      await sv3Page.locator('input[type="password"]').fill('QaStudent@123');
      await sv3Page.locator('button[type="submit"]').click();
      await sv3Page.waitForURL(/\/student\/dashboard/, { timeout: 15000 });
      expect(pageErrors).toEqual([]);
      const sv3UiTok = await sv3Page.evaluate(() => localStorage.getItem('oculide_token'));
      expect(sv3UiTok).toBeTruthy();

      const chPwRes = await request.put(`${API_BASE}/auth/change-password`, {
        headers: { Authorization: `Bearer ${sv3UiTok}` },
        data: { current_password: 'QaStudent@123', new_password: 'QaStudentNew@456' },
      });
      expect(chPwRes.status()).toBe(200);
      await apiLogout(request, sv3UiTok!);

      // 4. Multi-student room scenarios: SV1 & SV2 enrolled; SV3 NOT enrolled (TC_STU_015, E2E_017, TC_EXAM_025, TC_MON_018)
      const instTok = await apiLogin(request, INST_USER, INST_PASS);
      const instHdr = { Authorization: `Bearer ${instTok}` };
      const vnNowMs = Date.now() + 7 * 60 * 60 * 1000;
      const startIso = new Date(vnNowMs - 5 * 60 * 1000).toISOString().slice(0, 19);
      const endIso = new Date(vnNowMs + 60 * 60 * 1000).toISOString().slice(0, 19);
      const todayStr = new Date(vnNowMs).toISOString().slice(0, 10);
      const nextMonthStr = new Date(vnNowMs + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

      // Create temp class and enroll ONLY SV1 & SV2 (NOT SV3) -> verifies TC_ADM_023 & TC_STU_015
      const clsRes = await request.post(`${API_BASE}/classes`, {
        headers: instHdr,
        data: {
          class_code: `QA-CLS-${suffix}`,
          class_name: `Lớp QA Đa Sinh Viên ${suffix}`,
          start_date: todayStr,
          end_date: nextMonthStr,
          total_sessions: 15,
          credit_hours: 3,
        },
      });
      expect([200, 201], await clsRes.text()).toContain(clsRes.status());
      classId = (await clsRes.json()).class_id;

      for (const sid of [importedIds[0], importedIds[1]]) {
        const enrCls = await request.post(`${API_BASE}/classes/${classId}/students`, {
          headers: instHdr,
          data: { student_user_id: sid },
        });
        expect([200, 201], await enrCls.text()).toContain(enrCls.status());
      }

      const rmRes = await request.post(`${API_BASE}/rooms`, {
        headers: instHdr,
        data: {
          room_code: `MS${suffix}`,
          room_name: `Multi Student QA ${suffix}`,
          room_type: 'exam',
          session_type: 'MIDTERM',
          class_id: classId,
          start_time: startIso,
          end_time: endIso,
          duration_minutes: 60,
          max_attempts: 3,
          passcode: 'MULTI123',
        },
      });
      expect([200, 201]).toContain(rmRes.status());
      roomId = (await rmRes.json()).room_id;

      const qRes = await request.post(`${API_BASE}/questions`, {
        headers: instHdr,
        data: {
          room_id: roomId,
          question_order: 1,
          question_title: `Plagiarism Check Q ${suffix}`,
          question_description: 'Tính tổng mảng số nguyên.',
          question_type: 'coding',
          programming_language: 'python',
          max_points: 10.0,
          test_cases: [{ input_data: '3\n1 2 3\n', expected_output: '6', is_hidden: false, points: 10.0 }],
        },
      });
      expect([200, 201]).toContain(qRes.status());
      questionId = (await qRes.json()).question_id;

      // Enroll ONLY SV1 & SV2 (NOT SV3) and open room
      await request.post(`${API_BASE}/rooms/${roomId}/enrollments`, {
        headers: instHdr,
        data: { student_ids: [importedIds[0], importedIds[1]] },
      });
      await request.patch(`${API_BASE}/rooms/${roomId}/status`, {
        headers: instHdr,
        data: { status: 'dang_dien_ra', force_close_conflicts: true },
      });

      const sv1Tok = await apiLogin(request, importedUsernames[0], 'QaStudent@123');
      const sv2Tok = await apiLogin(request, importedUsernames[1], 'QaStudent@123');
      const sv3Tok = await apiLogin(request, importedUsernames[2], 'QaStudentNew@456');

      // TC_STU_015: Unenrolled SV3 blocked 403 even with right passcode
      const sv3Join = await request.post(`${API_BASE}/rooms/join`, {
        headers: { Authorization: `Bearer ${sv3Tok}` },
        data: { room_code: `MS${suffix}`, passcode: 'MULTI123' },
      });
      expect(sv3Join.status()).toBe(403);

      // SV1 & SV2 join and submit identical algorithm with renamed variables -> E2E_017 Plagiarism detection
      expect((await request.post(`${API_BASE}/rooms/join`, { headers: { Authorization: `Bearer ${sv1Tok}` }, data: { room_code: `MS${suffix}`, passcode: 'MULTI123' } })).status()).toBe(200);
      expect((await request.post(`${API_BASE}/rooms/join`, { headers: { Authorization: `Bearer ${sv2Tok}` }, data: { room_code: `MS${suffix}`, passcode: 'MULTI123' } })).status()).toBe(200);

      const s1 = await (await request.post(`${API_BASE}/sessions`, { headers: { Authorization: `Bearer ${sv1Tok}` }, data: { room_id: roomId } })).json();
      const s2 = await (await request.post(`${API_BASE}/sessions`, { headers: { Authorization: `Bearer ${sv2Tok}` }, data: { room_id: roomId } })).json();

      const codeA = `def calc_total(arr):\n    res = 0\n    for val in arr:\n        if val > 0:\n            res += val\n    return res\nn = int(input())\nnums = list(map(int, input().split()))\nprint(calc_total(nums))\n`;
      const codeB = `def sum_items(data):\n    total = 0\n    for item in data:\n        if item > 0:\n            total += item\n    return total\nk = int(input())\nxs = list(map(int, input().split()))\nprint(sum_items(xs))\n`;

      await request.post(`${API_BASE}/submissions`, {
        headers: { Authorization: `Bearer ${sv1Tok}` },
        data: { room_id: roomId, question_id: questionId, session_id: s1.session_id, language: 'python', code_content: codeA, attempt_number: 1 },
      });
      await request.post(`${API_BASE}/submissions`, {
        headers: { Authorization: `Bearer ${sv2Tok}` },
        data: { room_id: roomId, question_id: questionId, session_id: s2.session_id, language: 'python', code_content: codeB, attempt_number: 1 },
      });

      const plagRes = await request.get(`${API_BASE}/submissions/room/${roomId}/plagiarism`, { headers: instHdr });
      expect(plagRes.status()).toBe(200);
      const plagData = await plagRes.json();
      const pairs = plagData.flagged_pairs || plagData.pairs || [];
      expect(pairs.length).toBeGreaterThanOrEqual(1);

      // TC_EXAM_025: Two completely different algorithms on Question 2 must NOT trigger false-positive plagiarism
      const q2Res = await request.post(`${API_BASE}/questions`, {
        headers: instHdr,
        data: {
          room_id: roomId,
          question_order: 2,
          question_title: `Distinct Algorithms Q2 ${suffix}`,
          question_description: 'Bài toán kiểm tra không báo giả đạo văn.',
          question_type: 'coding',
          programming_language: 'python',
          max_points: 10.0,
          test_cases: [{ input_data: '5\n', expected_output: '5', is_hidden: false, points: 10.0 }],
        },
      });
      expect([200, 201]).toContain(q2Res.status());
      questionId2 = (await q2Res.json()).question_id;

      const fibCode = `def fib(n):\n    if n <= 1:\n        return n\n    return fib(n - 1) + fib(n - 2)\nprint(fib(int(input())))\n`;
      const twoSumCode = `def two_sum(nums, target):\n    seen = {}\n    for idx, x in enumerate(nums):\n        if target - x in seen:\n            return seen[target - x], idx\n        seen[x] = idx\n    return -1, -1\nprint(two_sum([2, 7, 11, 15], 9))\n`;
      await request.post(`${API_BASE}/submissions`, {
        headers: { Authorization: `Bearer ${sv1Tok}` },
        data: { room_id: roomId, question_id: questionId2, session_id: s1.session_id, language: 'python', code_content: fibCode, attempt_number: 1 },
      });
      await request.post(`${API_BASE}/submissions`, {
        headers: { Authorization: `Bearer ${sv2Tok}` },
        data: { room_id: roomId, question_id: questionId2, session_id: s2.session_id, language: 'python', code_content: twoSumCode, attempt_number: 1 },
      });
      const plagRes2 = await request.get(`${API_BASE}/submissions/room/${roomId}/plagiarism`, { headers: instHdr });
      expect(plagRes2.status()).toBe(200);
      const plagData2 = await plagRes2.json();
      const allPairs2 = plagData2.flagged_pairs || plagData2.pairs || [];
      const falsePositives = allPairs2.filter((p: { question_id?: number }) => p.question_id === questionId2);
      expect(falsePositives.length).toBe(0);

      // TC_MON_018: Private chat between Instructor and SV1 is isolated from SV2
      await request.post(`${API_BASE}/chat`, {
        headers: instHdr,
        data: { room_id: roomId, recipient_id: importedIds[0], message_content: 'Tin nhắn riêng cho SV1' },
      });
      const convSv1 = await (await request.get(`${API_BASE}/chat/conversation/${importedIds[0]}`, { headers: instHdr })).json();
      const convSv2 = await (await request.get(`${API_BASE}/chat/conversation/${importedIds[1]}`, { headers: instHdr })).json();
      expect(JSON.stringify(convSv1)).toContain('Tin nhắn riêng cho SV1');
      expect(JSON.stringify(convSv2)).not.toContain('Tin nhắn riêng cho SV1');

      await apiLogout(request, sv1Tok);
      await apiLogout(request, sv2Tok);
      await apiLogout(request, sv3Tok);
      await apiLogout(request, instTok);
    } finally {
      const cleanInst = await apiLogin(request, INST_USER, INST_PASS).catch(() => '');
      if (cleanInst) {
        if (roomId) await request.delete(`${API_BASE}/rooms/${roomId}`, { headers: { Authorization: `Bearer ${cleanInst}` } }).catch(() => {});
        if (questionId) await request.delete(`${API_BASE}/questions/${questionId}`, { headers: { Authorization: `Bearer ${cleanInst}` } }).catch(() => {});
        if (questionId2) await request.delete(`${API_BASE}/questions/${questionId2}`, { headers: { Authorization: `Bearer ${cleanInst}` } }).catch(() => {});
        if (classId) await request.delete(`${API_BASE}/classes/${classId}`, { headers: { Authorization: `Bearer ${cleanInst}` } }).catch(() => {});
        await apiLogout(request, cleanInst);
      }
      const cleanAdm = await apiLogin(request, ADMIN_USER, ADMIN_PASS).catch(() => '');
      if (cleanAdm) {
        for (const uid of importedIds) {
          await request.delete(`${API_BASE}/admin/users/${uid}`, { headers: { Authorization: `Bearer ${cleanAdm}` } }).catch(() => {});
        }
        await apiLogout(request, cleanAdm);
      }
    }
  });
});
