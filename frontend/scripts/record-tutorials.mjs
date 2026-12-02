/**
 * Oculide-v1: Automated HD (1280x720) Tutorial Video Recorder using Playwright.
 * Synchronizes every visual step strictly to pre-measured TTS clip durations in
 * docs/demo_videos/_tmp/narration_manifest.json so voiceovers NEVER overlap.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASE_URL = process.env.DEMO_BASE_URL || 'http://localhost:3000';
const API_BASE = process.env.DEMO_API_BASE || 'http://127.0.0.1:8000/api/v1';
const OUT_DIR = path.resolve(__dirname, '../../docs/demo_videos');
const TMP_DIR = path.join(OUT_DIR, '_tmp');
const MANIFEST_PATH = path.join(TMP_DIR, 'narration_manifest.json');
const CLEAN_XLSX = path.resolve(__dirname, '../../docs/test_data/students_clean_dtu.xlsx');

const INST_USER = process.env.E2E_INSTRUCTOR_USERNAME || 'instructor';
const INST_PASS = process.env.E2E_INSTRUCTOR_PASSWORD || 'admin123';
const STU_USER = process.env.E2E_STUDENT_USERNAME || 'student';
const STU_PASS = process.env.E2E_STUDENT_PASSWORD || 'admin123';

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

async function apiJson(method, endpoint, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

async function apiLogin(username, password) {
  const res = await apiJson('POST', '/auth/login', null, { username, password });
  if (res.status !== 200 || !res.json?.access_token) {
    throw new Error(`API login failed for ${username}: ${res.status} ${res.text}`);
  }
  return res.json.access_token;
}

async function apiLogout(token) {
  if (!token) return;
  await apiJson('POST', '/auth/logout', token).catch(() => {});
}

async function renderCaption(page, badge, captionText) {
  await page.evaluate(({ badge, text }) => {
    let el = document.getElementById('oculide-demo-caption');
    if (!el) {
      el = document.createElement('div');
      el.id = 'oculide-demo-caption';
      Object.assign(el.style, {
        position: 'fixed',
        bottom: '22px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        maxWidth: '92vw',
        padding: '12px 22px',
        borderRadius: '999px',
        background: 'rgba(15, 23, 42, 0.92)',
        color: '#f8fafc',
        fontFamily: 'Segoe UI, Inter, system-ui, sans-serif',
        fontSize: '16px',
        fontWeight: '600',
        boxShadow: '0 10px 30px rgba(0, 0, 0, 0.35)',
        border: '1px solid rgba(59, 130, 246, 0.45)',
        pointerEvents: 'none',
        backdropFilter: 'blur(8px)',
      });
      document.body.appendChild(el);
    }
    el.innerHTML = `<span style="background:#2563eb;color:#fff;padding:4px 12px;border-radius:999px;font-size:13px;font-weight:700;letter-spacing:0.3px;white-space:nowrap;">${badge}</span><span style="line-height:1.35;">${text}</span>`;
  }, { badge, text: captionText }).catch(() => {});
}

async function runNarratedStep(page, badge, captionText, manifestEntry, timeline, videoStart, actionFn = null, padMs = 800) {
  const stepStart = Date.now();
  timeline.push({
    startMs: Math.max(0, stepStart - videoStart),
    mp3: manifestEntry.mp3,
    durationMs: manifestEntry.durationMs,
    text: manifestEntry.text,
  });
  await renderCaption(page, badge, captionText);
  if (actionFn) {
    await actionFn();
  }
  const elapsed = Date.now() - stepStart;
  const remaining = Math.max(400, manifestEntry.durationMs + padMs - elapsed);
  await page.waitForTimeout(remaining);
}

async function smoothScroll(page, pixels = 350, pauseMs = 900) {
  await page.evaluate((y) => window.scrollBy({ top: y, behavior: 'smooth' }), pixels).catch(() => {});
  await page.waitForTimeout(pauseMs);
}

async function createDemoRoomAndQuestion() {
  const suffix = Date.now().toString().slice(-4);
  let instTok = '';
  let stuTok = '';
  try {
    instTok = await apiLogin(INST_USER, INST_PASS);
    stuTok = await apiLogin(STU_USER, STU_PASS);
    const stuMe = await apiJson('GET', '/auth/me', stuTok);
    const stuId = stuMe.json.user_id;

    const vnNowMs = Date.now() + 7 * 60 * 60 * 1000;
    const startIso = new Date(vnNowMs - 5 * 60 * 1000).toISOString().slice(0, 19);
    const endIso = new Date(vnNowMs + 60 * 60 * 1000).toISOString().slice(0, 19);

    const roomCode = `DEMO${suffix}`;
    const passcode = 'DEMO2026';

    const rmRes = await apiJson('POST', '/rooms', instTok, {
      room_code: roomCode,
      room_name: 'Kiểm tra Lập trình Python — Minh họa Oculide',
      room_type: 'exam',
      session_type: 'MIDTERM',
      start_time: startIso,
      end_time: endIso,
      duration_minutes: 60,
      max_attempts: 5,
      passcode,
    });
    if (![200, 201].includes(rmRes.status)) {
      throw new Error(`Create demo room failed: ${rmRes.status} ${rmRes.text}`);
    }
    const roomId = rmRes.json.room_id;

    const qRes = await apiJson('POST', '/questions', instTok, {
      room_id: roomId,
      question_order: 1,
      question_title: 'Bài 1: Tính tổng hai số nguyên A + B',
      question_description: 'Cho hai số nguyên A và B trên một dòng, cách nhau bởi dấu cách. Hãy in ra tổng A + B.',
      question_type: 'coding',
      programming_language: 'python',
      max_points: 10.0,
      test_cases: [
        { input_data: '3 5\n', expected_output: '8', is_hidden: false, points: 5.0 },
        { input_data: '100 250\n', expected_output: '350', is_hidden: true, points: 5.0 },
      ],
    });
    const questionId = qRes.json?.question_id || null;

    await apiJson('POST', `/rooms/${roomId}/enrollments`, instTok, { student_ids: [stuId] });
    await apiJson('PATCH', `/rooms/${roomId}/status`, instTok, {
      status: 'dang_dien_ra',
      force_close_conflicts: true,
    });
    await apiJson('POST', '/rooms/join', stuTok, { room_code: roomCode, passcode });

    return { roomId, roomCode, passcode, questionId };
  } finally {
    await apiLogout(stuTok);
    await apiLogout(instTok);
  }
}

async function cleanupDemoData({ roomId, questionId }) {
  const instTok = await apiLogin(INST_USER, INST_PASS).catch(() => '');
  if (instTok) {
    if (roomId) await apiJson('DELETE', `/rooms/${roomId}`, instTok).catch(() => {});
    if (questionId) await apiJson('DELETE', `/questions/${questionId}`, instTok).catch(() => {});
    await apiLogout(instTok);
  }
}

async function recordStudentVideo(browser, demo, m) {
  console.log('Recording Video 1: Hướng dẫn Sinh viên...');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    permissions: ['camera', 'microphone'],
    recordVideo: { dir: TMP_DIR, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();
  const videoStart = Date.now();
  const timeline = [];

  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'OCULIDE — SINH VIÊN',
    'Hướng dẫn sử dụng Nền tảng Học & Thi Lập trình Trực tuyến Giám sát AI',
    m.intro,
    timeline,
    videoStart,
    () => smoothScroll(page, 260, 1000),
  );

  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 1 / 6',
    'Đăng nhập bằng tài khoản hoặc email @dtu.edu.vn do nhà trường cấp',
    m.login_form,
    timeline,
    videoStart,
    async () => {
      const userInput = page.locator('input[type="text"], input[type="email"]').first();
      const passInput = page.locator('input[type="password"]').first();
      await userInput.click();
      await userInput.type(STU_USER, { delay: 75 });
      await passInput.click();
      await passInput.type(STU_PASS, { delay: 65 });
    },
  );
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/student\/dashboard/, { timeout: 15000 });
  await page.waitForLoadState('networkidle');

  await runNarratedStep(
    page,
    'BƯỚC 1 / 6',
    'Màn hình Tổng quan (Dashboard) hiển thị ca thi sắp tới và tiến độ học tập',
    m.dashboard,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/student/schedule`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 2 / 6',
    'Xem Lịch học & Lịch thi theo tuần để nắm rõ thời gian mở phòng',
    m.schedule,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/student/exams`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 2 / 6',
    'Vào mục Phòng thi để chọn phòng hoặc nhập Mã phòng & Passcode',
    m.exams,
    timeline,
    videoStart,
  );

  await page.evaluate(({ roomId, roomCode }) => {
    sessionStorage.setItem(
      'oculide_student_pending_exam',
      JSON.stringify({
        roomId,
        roomCode,
        examTitle: 'Kiểm tra Lập trình Python — Minh họa Oculide',
        subject: 'Python',
        duration: 60,
      }),
    );
  }, { roomId: demo.roomId, roomCode: demo.roomCode });

  await page.goto(`${BASE_URL}/student/device-check?roomCode=${demo.roomCode}`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 3 / 6',
    'Kiểm tra Camera, Micro và kết nối mạng trước khi vào phòng thi',
    m.device_check,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/student/exam-room?roomId=${demo.roomId}&roomCode=${demo.roomCode}`, {
    waitUntil: 'networkidle',
  });
  await page.waitForTimeout(1500);
  const examBodyText = (await page.innerText('body')) || '';
  if (examBodyText.includes('This page could not be found')) {
    throw new Error('Exam room returned 404 This page could not be found!');
  }
  await runNarratedStep(
    page,
    'BƯỚC 4 / 6',
    'Làm bài trực tiếp trên IDE (Python/C++/Java), chạy thử & nộp bài tự động chấm',
    m.exam_room,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/student/submissions`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 5 / 6',
    'Theo dõi Lịch sử bài nộp, trạng thái chấm (AC/WA/TLE) và điểm số sau công bố',
    m.submissions,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/student/violations`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 5 / 6',
    'Kiểm tra Nhật ký cảnh báo giám sát AI để đảm bảo tuân thủ quy chế thi',
    m.violations,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/student/profile`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 6 / 6',
    'Cập nhật Hồ sơ cá nhân và đổi mật khẩu bảo mật tài khoản',
    m.profile,
    timeline,
    videoStart,
  );

  await runNarratedStep(
    page,
    'HOÀN TẤT',
    'Chúc các bạn Sinh viên hoàn thành tốt kỳ thi cùng Oculide!',
    m.outro,
    timeline,
    videoStart,
    null,
    1200,
  );

  const tok = await page.evaluate(() => localStorage.getItem('oculide_token'));
  if (tok) await apiLogout(tok);

  const videoPath = await page.video().path();
  await context.close();

  const dest = path.join(OUT_DIR, 'huong_dan_sinh_vien.webm');
  fs.copyFileSync(videoPath, dest);
  fs.writeFileSync(path.join(TMP_DIR, 'student_timeline.json'), JSON.stringify(timeline, null, 2), 'utf-8');
  console.log(`Saved: ${dest} (${(fs.statSync(dest).size / 1024 / 1024).toFixed(2)} MB)`);
}

async function recordInstructorVideo(browser, m) {
  console.log('Recording Video 2: Hướng dẫn Giảng viên...');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    permissions: ['camera', 'microphone'],
    recordVideo: { dir: TMP_DIR, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();
  const videoStart = Date.now();
  const timeline = [];

  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'OCULIDE — GIẢNG VIÊN',
    'Hướng dẫn Tổ chức Thi, Import Danh sách Excel & Giám sát AI Thời gian thực',
    m.intro,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 1 / 6',
    'Đăng nhập tài khoản Giảng viên trên cổng xác thực Oculide',
    m.login_form,
    timeline,
    videoStart,
    async () => {
      const userInput = page.locator('input[type="text"], input[type="email"]').first();
      const passInput = page.locator('input[type="password"]').first();
      await userInput.click();
      await userInput.type(INST_USER, { delay: 75 });
      await passInput.click();
      await passInput.type(INST_PASS, { delay: 65 });
    },
  );
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/instructor\/dashboard/, { timeout: 15000 });
  await page.waitForLoadState('networkidle');

  await runNarratedStep(
    page,
    'BƯỚC 1 / 6',
    'Dashboard Giảng viên tổng hợp lớp học phần, ca thi đang mở và cảnh báo',
    m.dashboard,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/instructor/classes`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 2 / 6',
    'Quản lý danh sách Lớp học phần và sinh viên ghi danh',
    m.classes,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/instructor/classes/create`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 2 / 6',
    'Tạo lớp mới và Import danh sách sinh viên hàng loạt từ file Excel (@dtu.edu.vn)',
    m.classes_create,
    timeline,
    videoStart,
  );

  const fileInput = page.locator('input[type="file"]').first();
  if ((await fileInput.count()) && fs.existsSync(CLEAN_XLSX)) {
    await runNarratedStep(
      page,
      'BƯỚC 2 / 6',
      'Hệ thống tự động nhận diện cột MSSV, Họ tên, Email & hiển thị bảng xem trước',
      m.excel_preview,
      timeline,
      videoStart,
      async () => {
        await fileInput.setInputFiles(CLEAN_XLSX);
        await page.waitForTimeout(800);
        await smoothScroll(page, 380, 900);
      },
    );
  }

  await page.goto(`${BASE_URL}/instructor/questions`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 3 / 6',
    'Xây dựng Ngân hàng Câu hỏi lập trình (Test case công khai & ẩn) và Bộ đề thi',
    m.questions,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/instructor/schedules`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 4 / 6',
    'Tạo phòng Thực hành (LAB) / Giữa kỳ (MIDTERM), quản lý Passcode & Mở/Đóng phòng',
    m.schedules,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/instructor/monitoring`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 5 / 6',
    'Giám sát phòng thi thời gian thực: lưới webcam LiveKit, điểm rủi ro AI & Chat riêng',
    m.monitoring,
    timeline,
    videoStart,
  );

  await page.goto(`${BASE_URL}/instructor/reports`, { waitUntil: 'networkidle' });
  await runNarratedStep(
    page,
    'BƯỚC 6 / 6',
    'Xem Bảng điểm tổng hợp, Quét đạo văn mã nguồn, Công bố điểm & Xuất Excel',
    m.reports,
    timeline,
    videoStart,
  );

  await runNarratedStep(
    page,
    'HOÀN TẤT',
    'Cảm ơn Quý Giảng viên đã đồng hành cùng Hệ thống Oculide!',
    m.outro,
    timeline,
    videoStart,
    null,
    1200,
  );

  const tok = await page.evaluate(() => localStorage.getItem('oculide_token'));
  if (tok) await apiLogout(tok);

  const videoPath = await page.video().path();
  await context.close();

  const dest = path.join(OUT_DIR, 'huong_dan_giang_vien.webm');
  fs.copyFileSync(videoPath, dest);
  fs.writeFileSync(path.join(TMP_DIR, 'instructor_timeline.json'), JSON.stringify(timeline, null, 2), 'utf-8');
  console.log(`Saved: ${dest} (${(fs.statSync(dest).size / 1024 / 1024).toFixed(2)} MB)`);
}

async function main() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Missing TTS manifest: ${MANIFEST_PATH}`);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8'));
  const demo = await createDemoRoomAndQuestion();
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  try {
    await recordStudentVideo(browser, demo, manifest.student);
    await recordInstructorVideo(browser, manifest.instructor);
  } finally {
    await browser.close();
    await cleanupDemoData(demo);
  }
  console.log('ALL TUTORIAL VIDEOS & SYNCED TIMELINES RECORDED SUCCESSFULLY!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
