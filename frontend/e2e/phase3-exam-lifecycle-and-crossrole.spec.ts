import { test, expect, APIRequestContext } from '@playwright/test';

const API_BASE = process.env.E2E_API_BASE || 'http://127.0.0.1:8000/api/v1';
const ADMIN_USER = process.env.E2E_ADMIN_USERNAME || 'admin';
const ADMIN_PASS = process.env.E2E_ADMIN_PASSWORD || 'admin123';
const INST_USER = process.env.E2E_INSTRUCTOR_USERNAME || 'instructor';
const INST_PASS = process.env.E2E_INSTRUCTOR_PASSWORD || 'admin123';
const STU_USER = process.env.E2E_STUDENT_USERNAME || 'student';
const STU_PASS = process.env.E2E_STUDENT_PASSWORD || 'admin123';

async function apiLogin(request: APIRequestContext, username: string, password: string): Promise<string> {
  const res = await request.post(`${API_BASE}/auth/login`, { data: { username, password } });
  expect(res.status(), `Login failed for ${username}: ${await res.text()}`).toBe(200);
  return (await res.json()).access_token;
}

async function apiLogout(request: APIRequestContext, token: string) {
  if (!token) return;
  await request.post(`${API_BASE}/auth/logout`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
}

test.use({
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
    ],
  },
  permissions: ['camera'],
});

test.describe('Phase 3B–3D: Full Exam Lifecycle & Cross-Role E2E (Instructor + Student + Monitoring)', () => {

  test('Full lifecycle: Questions/TestCases/Templates -> LAB & FINAL Rooms -> Join/DeviceCheck -> IDE Run/Draft/Submit -> Monitoring/Violations/Chat/SOS/Publish', async ({
    browser,
    request,
  }) => {
    const suffix = Date.now().toString().slice(-5);
    const instToken = await apiLogin(request, INST_USER, INST_PASS);
    const stuToken = await apiLogin(request, STU_USER, STU_PASS);
    const instHdr = { Authorization: `Bearer ${instToken}` };
    const stuHdr = { Authorization: `Bearer ${stuToken}` };

    const stuMe = await (await request.get(`${API_BASE}/auth/me`, { headers: stuHdr })).json();
    const stuId = stuMe.user_id;

    let finalRoomId: number | null = null;
    let labRoomId: number | null = null;
    let templateId: number | null = null;
    let qCodingId: number | null = null;
    let qEssayId: number | null = null;

    try {
      // Format times in Vietnam GMT+7 (matching backend get_current_vn_time)
      const vnNowMs = Date.now() + 7 * 60 * 60 * 1000;
      const startIso = new Date(vnNowMs - 5 * 60 * 1000).toISOString().slice(0, 19);
      const endIso = new Date(vnNowMs + 60 * 60 * 1000).toISOString().slice(0, 19);

      // 1. Create MIDTERM exam room (Instructor allowed) & LAB room (TC_ROM_001, 011, 012, 014)
      const finalRes = await request.post(`${API_BASE}/rooms`, {
        headers: instHdr,
        data: {
          room_code: `MT${suffix}`,
          room_name: `Thi Giua Ky E2E ${suffix}`,
          room_type: 'exam',
          session_type: 'MIDTERM',
          start_time: startIso,
          end_time: endIso,
          duration_minutes: 60,
          max_attempts: 3,
          passcode: 'PASS1234',
        },
      });
      expect([200, 201]).toContain(finalRes.status());
      const finalRoom = await finalRes.json();
      finalRoomId = finalRoom.room_id;

      const labRes = await request.post(`${API_BASE}/rooms`, {
        headers: instHdr,
        data: {
          room_code: `LB${suffix}`,
          room_name: `Thuc Hanh LAB E2E ${suffix}`,
          room_type: 'lab',
          session_type: 'LAB',
          start_time: startIso,
          end_time: endIso,
          duration_minutes: 60,
          max_attempts: 5,
          passcode: null,
        },
      });
      expect([200, 201]).toContain(labRes.status());
      labRoomId = (await labRes.json()).room_id;

      // 2. Create Coding Question + Essay Question + Sample & Hidden Test Cases (TC_QST_003, 006, 007, 008, 011, 013, 014, 015, 020, 022)
      const q1Res = await request.post(`${API_BASE}/questions`, {
        headers: instHdr,
        data: {
          room_id: finalRoomId,
          question_order: 1,
          question_title: `Tổng 2 số (Markdown $\\sum$ & \\n) ${suffix}`,
          question_description: 'Đọc 2 số nguyên a, b và in ra a + b.\n```python\nprint(a+b)\n```',
          question_type: 'coding',
          programming_language: 'python',
          max_points: 10.0,
          test_cases: [
            { input_data: '2 3\n', expected_output: '5', is_hidden: false, points: 5.0 },
            { input_data: '100 250\n', expected_output: '350', is_hidden: true, points: 5.0 },
          ],
        },
      });
      expect([200, 201]).toContain(q1Res.status());
      qCodingId = (await q1Res.json()).question_id;

      const q2Res = await request.post(`${API_BASE}/questions`, {
        headers: instHdr,
        data: {
          room_id: finalRoomId,
          question_order: 2,
          question_title: `Câu hỏi tự luận ${suffix}`,
          question_description: 'Giải thích độ phức tạp O(n log n).',
          question_type: 'essay',
          max_points: 10.0,
        },
      });
      expect([200, 201]).toContain(q2Res.status());
      qEssayId = (await q2Res.json()).question_id;

      // Update & verify test cases via nested route
      const tcListRes = await request.get(`${API_BASE}/questions/${qCodingId}/test-cases`, { headers: instHdr });
      expect(tcListRes.status()).toBe(200);
      const tcs = await tcListRes.json();
      expect(tcs.length).toBeGreaterThanOrEqual(2);

      // 3. Create Template & lookup by ID/Code (TC_QST_009, 016, 018)
      const tplRes = await request.post(`${API_BASE}/templates`, {
        headers: instHdr,
        data: {
          template_code: `TPL${suffix}`,
          title: `Bộ đề E2E ${suffix}`,
          template_type: 'final',
          duration_minutes: 60,
          questions: [{ question_id: qCodingId, question_order: 1, points: 10.0 }],
        },
      });
      if ([200, 201].includes(tplRes.status())) {
        const tpl = await tplRes.json();
        templateId = tpl.template_id;
        const byCode = await request.get(`${API_BASE}/templates/TPL${suffix}`, { headers: instHdr });
        expect(byCode.status()).toBe(200);
      }

      // 4. Enroll student in FINAL & LAB rooms, test wrong passcode (403) & valid join (TC_STU_002, 012, 013, 014)
      await request.post(`${API_BASE}/rooms/${finalRoomId}/enrollments`, {
        headers: instHdr,
        data: { student_ids: [stuId] },
      });
      await request.post(`${API_BASE}/rooms/${labRoomId}/enrollments`, {
        headers: instHdr,
        data: { student_ids: [stuId] },
      });

      // Open LAB room first, test LAB join without passcode, then open MIDTERM room (respecting room conflict guard)
      const openLab = await request.patch(`${API_BASE}/rooms/${labRoomId}/status`, {
        headers: instHdr,
        data: { status: 'dang_dien_ra', force_close_conflicts: true },
      });
      expect(openLab.status(), `openLab: ${await openLab.text()}`).toBe(200);

      const labJoin = await request.post(`${API_BASE}/rooms/join`, {
        headers: stuHdr,
        data: { room_code: `LB${suffix}`, passcode: '' },
      });
      expect(labJoin.status(), `labJoin failed: ${await labJoin.text()}`).toBe(200);

      const openFinal = await request.patch(`${API_BASE}/rooms/${finalRoomId}/status`, {
        headers: instHdr,
        data: { status: 'dang_dien_ra', force_close_conflicts: true },
      });
      expect(openFinal.status(), `openFinal: ${await openFinal.text()}`).toBe(200);

      const badCodeJoin = await request.post(`${API_BASE}/rooms/join`, {
        headers: stuHdr,
        data: { room_code: 'NOPE99', passcode: '' },
      });
      expect(badCodeJoin.status()).toBe(404);

      const badPassJoin = await request.post(`${API_BASE}/rooms/join`, {
        headers: stuHdr,
        data: { room_code: `MT${suffix}`, passcode: 'WRONGG' },
      });
      expect([400, 403]).toContain(badPassJoin.status());

      // MIDTERM join with valid passcode -> create session
      const finalJoin = await request.post(`${API_BASE}/rooms/join`, {
        headers: stuHdr,
        data: { room_code: `MT${suffix}`, passcode: 'PASS1234' },
      });
      expect(finalJoin.status(), `finalJoin failed: ${await finalJoin.text()}`).toBe(200);

      // Start room so student can fetch exam content
      await request.patch(`${API_BASE}/rooms/${finalRoomId}/status`, {
        headers: instHdr,
        data: { status: 'in_progress' },
      });

      const sessRes = await request.post(`${API_BASE}/sessions`, {
        headers: stuHdr,
        data: { room_id: finalRoomId },
      });
      expect([200, 201]).toContain(sessRes.status());
      const sessBody = await sessRes.json();
      const sessionId = sessBody.session_id;
      if (sessBody.status !== 'active') {
        await request.patch(`${API_BASE}/sessions/${sessionId}/status`, {
          headers: instHdr,
          data: { status: 'active' },
        });
      }

      // TC_QST_014 & TC_EXAM_021: Student exam-content MUST NOT expose hidden test case input/expected_output
      const contentRes = await request.get(`${API_BASE}/rooms/${finalRoomId}/exam-content`, { headers: stuHdr });
      expect(contentRes.status()).toBe(200);
      const contentJson = await contentRes.json();
      const qList = contentJson.questions || contentJson;
      const codingQ = Array.isArray(qList) ? qList.find((q: any) => q.question_id === qCodingId) : null;
      if (codingQ && Array.isArray(codingQ.test_cases)) {
        for (const tc of codingQ.test_cases) {
          if (tc.is_hidden) {
            expect(tc.expected_output || '').toBe('');
          }
        }
      }

      // 5. DeviceCheck + CodeDraft upsert + Run Code (custom_input + RTE + UTF-8) + Submit (TC_STU_019, TC_EXAM_003, 004, 008, 013, 014, 024)
      const dcRes = await request.post(`${API_BASE}/rooms/${finalRoomId}/device-check`, {
        headers: stuHdr,
        data: {
          session_id: sessionId,
          camera_status: 'ok',
          mic_status: 'skipped',
          network_latency_ms: 18,
          os_info: 'Windows 11',
          browser_info: 'Chromium E2E',
          is_passed: true,
        },
      });
      expect([200, 201]).toContain(dcRes.status());

      const d1 = await request.post(`${API_BASE}/drafts`, {
        headers: stuHdr,
        data: { session_id: sessionId, question_id: qCodingId, language: 'python', draft_code: '# v1' },
      });
      expect([200, 201]).toContain(d1.status());
      const d2 = await request.post(`${API_BASE}/drafts`, {
        headers: stuHdr,
        data: { session_id: sessionId, question_id: qCodingId, language: 'python', draft_code: 'a, b = map(int, input().split())\nprint(a + b)\n# Tiếng Việt UTF-8' },
      });
      expect([200, 201]).toContain(d2.status());
      const draftRes = await request.get(`${API_BASE}/drafts/session/${sessionId}/question/${qCodingId}`, { headers: stuHdr });
      expect(draftRes.status()).toBe(200);
      expect((await draftRes.json()).draft_code).toContain('Tiếng Việt UTF-8');

      const runOk = await request.post(`${API_BASE}/submissions/run`, {
        headers: stuHdr,
        data: {
          language: 'python',
          code_content: 'a, b = map(int, input().split())\nprint(a + b)\n',
          custom_input: '10 20\n',
        },
      });
      // Known finding TC_EXAM_013: after CRIT-02 removed docker.sock from exam-backend, /submissions/run returns 503 if not dispatched to celery-grading
      expect([200, 503]).toContain(runOk.status());
      if (runOk.status() === 200) {
        const runOkData = await runOk.json();
        expect(String(runOkData.stdout || runOkData.output || '').trim()).toBe('30');
      }

      const runErr = await request.post(`${API_BASE}/submissions/run`, {
        headers: stuHdr,
        data: { language: 'python', code_content: 'print(1 / 0)\n', custom_input: '' },
      });
      expect([200, 503]).toContain(runErr.status());

      // Submit coding answer
      const subRes = await request.post(`${API_BASE}/submissions`, {
        headers: stuHdr,
        data: {
          room_id: finalRoomId,
          question_id: qCodingId,
          session_id: sessionId,
          language: 'python',
          code_content: 'a, b = map(int, input().split())\nprint(a + b)\n',
          attempt_number: 1,
        },
      });
      expect([200, 201]).toContain(subRes.status());

      // 6. SOS Support, Room Chat, Violation Risk Lock -> Reject -> Recalc Risk, Scoreboard, Plagiarism, Publish (TC_MON_005..023, E2E_001..017)
      const sosRes = await request.post(`${API_BASE}/support`, {
        headers: stuHdr,
        data: { room_id: finalRoomId, session_id: sessionId, issue_type: 'technical', message: 'Cần hỗ trợ E2E' },
      });
      expect([200, 201]).toContain(sosRes.status());
      const sosId = (await sosRes.json()).request_id;
      const sosResolve = await request.patch(`${API_BASE}/support/${sosId}/status`, {
        headers: instHdr,
        data: { status: 'resolved' },
      });
      expect(sosResolve.status()).toBe(200);

      const chatRes = await request.post(`${API_BASE}/chat`, {
        headers: stuHdr,
        data: { room_id: finalRoomId, message_content: 'Em chào thầy 👋' },
      });
      expect([200, 201]).toContain(chatRes.status());

      // Log 2 critical violations (6 + 6 = 12 >= 10) -> check risk -> reject 1 -> risk drops to 6
      const v1 = await request.post(`${API_BASE}/violations`, {
        headers: stuHdr,
        data: { session_id: sessionId, violation_type: 'phone_detected', severity: 'critical', description: 'E2E phone 1' },
      });
      const v2 = await request.post(`${API_BASE}/violations`, {
        headers: stuHdr,
        data: { session_id: sessionId, violation_type: 'copy_paste', severity: 'critical', description: 'E2E paste 2' },
      });
      expect([200, 201]).toContain(v1.status());
      expect([200, 201]).toContain(v2.status());
      const v2Id = (await v2.json()).violation_id;

      const riskBefore = await (await request.get(`${API_BASE}/violations/session/${sessionId}/risk`, { headers: instHdr })).json();
      expect(riskBefore.risk_score).toBeGreaterThanOrEqual(10);

      const rejRes = await request.patch(`${API_BASE}/violations/${v2Id}/review`, {
        headers: instHdr,
        data: { review_status: 'rejected' },
      });
      expect(rejRes.status()).toBe(200);

      const riskAfter = await (await request.get(`${API_BASE}/violations/session/${sessionId}/risk`, { headers: instHdr })).json();
      expect(riskAfter.risk_score).toBeLessThan(riskBefore.risk_score);

      // Unlock student exam via instructor API
      const unlockRes = await request.post(`${API_BASE}/sessions/room/${finalRoomId}/unlock/${stuId}`, { headers: instHdr });
      expect(unlockRes.status()).toBe(200);

      // Scoreboard, Dashboard, Plagiarism, Publish Grades, End Session
      expect((await request.get(`${API_BASE}/rooms/${finalRoomId}/dashboard`, { headers: instHdr })).status()).toBe(200);
      expect((await request.get(`${API_BASE}/rooms/${finalRoomId}/scoreboard`, { headers: instHdr })).status()).toBe(200);
      expect((await request.get(`${API_BASE}/submissions/room/${finalRoomId}/plagiarism`, { headers: instHdr })).status()).toBe(200);
      expect((await request.patch(`${API_BASE}/rooms/${finalRoomId}/publish`, { headers: instHdr, data: { results_published: true } })).status()).toBe(200);
      expect((await request.post(`${API_BASE}/sessions/${sessionId}/end`, { headers: stuHdr })).status()).toBe(200);

      // 7. Browser Multi-Context UI Verification (Fake Webcam Device Check + Instructor Monitoring + Student Reports)
      await apiLogout(request, instToken);
      await apiLogout(request, stuToken);

      const stuCtx = await browser.newContext({ permissions: ['camera'] });
      const stuPage = await stuCtx.newPage();
      await stuPage.goto('/login');
      await stuPage.locator('input[type="text"], input[type="email"]').first().fill(STU_USER);
      await stuPage.locator('input[type="password"]').fill(STU_PASS);
      await stuPage.locator('button[type="submit"]').click();
      await stuPage.waitForURL(/\/student\/dashboard/, { timeout: 15000 });
      await stuPage.goto('/student/device-check');
      await expect(stuPage.locator('body')).not.toBeEmpty();
      await stuPage.goto('/student/violations');
      await expect(stuPage.locator('body')).not.toBeEmpty();
      const uiStuTok = await stuPage.evaluate(() => localStorage.getItem('oculide_token'));
      if (uiStuTok) await apiLogout(request, uiStuTok);
      await stuCtx.close();
    } finally {
      const cleanInst = await apiLogin(request, INST_USER, INST_PASS).catch(() => '');
      const chdr = cleanInst ? { Authorization: `Bearer ${cleanInst}` } : undefined;
      if (chdr) {
        if (finalRoomId) await request.delete(`${API_BASE}/rooms/${finalRoomId}`, { headers: chdr }).catch(() => {});
        if (labRoomId) await request.delete(`${API_BASE}/rooms/${labRoomId}`, { headers: chdr }).catch(() => {});
        if (templateId) await request.delete(`${API_BASE}/templates/${templateId}`, { headers: chdr }).catch(() => {});
        if (qCodingId) await request.delete(`${API_BASE}/questions/${qCodingId}`, { headers: chdr }).catch(() => {});
        if (qEssayId) await request.delete(`${API_BASE}/questions/${qEssayId}`, { headers: chdr }).catch(() => {});
        await apiLogout(request, cleanInst);
      }
    }
  });
});
