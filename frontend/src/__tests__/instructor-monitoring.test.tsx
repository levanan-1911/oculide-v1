import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StudentDetailModal, { StudentDetailInfo } from '@/components/instructor/monitoring/StudentDetailModal';
import SendNotificationModal from '@/components/instructor/monitoring/SendNotificationModal';
import { MonitoringProvider, useMonitoring } from '@/components/instructor/monitoring/MonitoringContext';
import InstructorMonitoringPage from '@/app/instructor/monitoring/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams('room=ROOM99'),
}));

vi.mock('@/hooks/useLiveKitRoom', () => ({
  useLiveKitRoom: () => ({
    connectionState: 'connected',
    remoteTracks: {},
    participantTracks: {},
  }),
}));

vi.mock('@/components/livekit/LiveKitVideoFeed', () => ({
  default: ({ className }: { className?: string }) => (
    <div data-testid="livekit-video-feed" className={className}>
      LIVE_FEED
    </div>
  ),
}));

const sampleStudent: StudentDetailInfo = {
  id: '29201155630',
  userId: 101,
  name: 'Nguyễn Văn A',
  status: 'normal',
  statusText: 'Vắng mặt',
  violationsCount: 0,
  entryTime: 'Chưa vào phòng',
  fps: 0,
  trustScore: 100,
  studentClass: 'CS224',
  passedCases: '0/0',
  gazeStatus: 'Chính diện',
  faceDetected: 1,
  activeApp: 'Oculide Exam IDE',
  currentFile: 'main.cpp',
  codeSnippet: '',
  timeline: [],
};

describe('Instructor Monitoring & Vietnamese Violation Labels', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).ImageCapture;
  });

  it('StudentDetailModal shows empty screen state when student has no screenTrack (no cross-student leakage)', () => {
    render(
      <StudentDetailModal
        isOpen={true}
        onClose={vi.fn()}
        student={sampleStudent}
        sessionType="EXAM"
        requireCamera={true}
        videoTrack={undefined}
        screenTrack={undefined}
        onSendNotice={vi.fn()}
        onRecordViolation={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Nguyễn Văn A' })).toBeInTheDocument();
    expect(screen.getByText('Chưa nhận được luồng chia sẻ màn hình')).toBeInTheDocument();
    expect(screen.queryByTestId('livekit-video-feed')).not.toBeInTheDocument();
  });

  it('StudentDetailModal shows submitted state when student has completed exam', () => {
    render(
      <StudentDetailModal
        isOpen={true}
        onClose={vi.fn()}
        student={{ ...sampleStudent, status: 'submitted', statusText: 'Đã nộp bài' }}
        sessionType="LAB"
        requireCamera={false}
        onSendNotice={vi.fn()}
        onRecordViolation={vi.fn()}
      />
    );

    expect(screen.getByText('Thí sinh đã nộp bài thành công')).toBeInTheDocument();
  });

  it('StudentDetailModal supports Next/Prev student navigation callbacks', async () => {
    const user = userEvent.setup();
    const onNext = vi.fn();
    const onPrev = vi.fn();

    render(
      <StudentDetailModal
        isOpen={true}
        onClose={vi.fn()}
        student={sampleStudent}
        sessionType="EXAM"
        requireCamera={true}
        onSendNotice={vi.fn()}
        onRecordViolation={vi.fn()}
        onNextStudent={onNext}
        onPrevStudent={onPrev}
      />
    );

    await user.click(screen.getByRole('button', { name: /Trước/i }));
    await user.click(screen.getByRole('button', { name: /Sau/i }));
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('MonitoringContext maps backend English violation_type codes to Vietnamese labels', async () => {
    localStorage.setItem('oculide_token', 'inst-token');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/rooms')) {
        return new Response(
          JSON.stringify([
            {
              room_id: 77,
              room_code: '65KABC9B',
              room_name: 'Phòng kiểm tra CS224',
              room_type: 'exam',
              status: 'in_progress',
              is_active: true,
              duration_minutes: 60,
              class_code: 'CS224',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/violations/room/77')) {
        return new Response(
          JSON.stringify([
            {
              violation_id: 1,
              student_id: 101,
              student_code: '29201155630',
              student_name: 'rita',
              violation_type: 'looking_away',
              severity: 'high',
              detected_at: new Date().toISOString(),
              review_status: 'pending',
            },
            {
              violation_id: 2,
              student_id: 101,
              student_code: '29201155630',
              student_name: 'rita',
              violation_type: 'suspicious_object',
              severity: 'medium',
              detected_at: new Date().toISOString(),
              review_status: 'rejected',
            },
            {
              violation_id: 3,
              student_id: 101,
              student_code: '29201155630',
              student_name: 'rita',
              violation_type: 'copy_paste',
              severity: 'low',
              detected_at: new Date().toISOString(),
              review_status: 'pending',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    function ViolationsProbe() {
      const { violations } = useMonitoring();
      return (
        <ul>
          {violations.map((v) => (
            <li key={v.id}>{v.type}</li>
          ))}
        </ul>
      );
    }

    render(
      <MonitoringProvider>
        <ViolationsProbe />
      </MonitoringProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Quay đầu / Cúi mặt rời màn hình')).toBeInTheDocument();
      expect(screen.getByText('Vật thể / Màn hình khả nghi')).toBeInTheDocument();
    });
    expect(screen.queryByText('looking_away')).not.toBeInTheDocument();
    expect(screen.queryByText('suspicious_object')).not.toBeInTheDocument();
    expect(screen.queryByText('Dán mã nguồn (Paste)')).not.toBeInTheDocument();
  });

  it('StudentDetailModal renders real timeline events, dynamic environmentLabel, and unlock button when locked', async () => {
    const user = userEvent.setup();
    const onUnlock = vi.fn();

    const lockedStudent: StudentDetailInfo = {
      ...sampleStudent,
      isLocked: true,
      status: 'critical',
      statusText: 'Đã bị khóa bài thi',
      passedCases: '2/3 bài đạt',
      gazeStatus: 'Nhìn thẳng (AI Active)',
      faceDetected: 1,
      timeline: [
        {
          time: '10:05:12',
          text: 'Chuyển tab / Cửa sổ khác — Thoát khỏi trình duyệt thi',
          type: 'critical',
        },
        {
          time: '10:06:00',
          text: 'Yêu cầu mở khóa bài thi — Em lỡ ấn nhầm Alt+Tab',
          type: 'warning',
        },
      ],
    };

    render(
      <StudentDetailModal
        isOpen={true}
        onClose={vi.fn()}
        student={lockedStudent}
        sessionType="EXAM"
        requireCamera={true}
        environmentLabel="Full-screen Browser (Trình duyệt chuẩn)"
        onSendNotice={vi.fn()}
        onRecordViolation={vi.fn()}
        onUnlockStudent={onUnlock}
      />
    );

    expect(screen.getByText('Full-screen Browser (Trình duyệt chuẩn)')).toBeInTheDocument();
    expect(screen.queryByText('Kiosk Mode (Khóa tab)')).not.toBeInTheDocument();

    const unlockBtn = screen.getByRole('button', { name: /Mở khóa bài thi/i });
    await user.click(unlockBtn);
    expect(onUnlock).toHaveBeenCalledTimes(1);
    expect(onUnlock).toHaveBeenCalledWith(lockedStudent);

    await user.click(screen.getByRole('button', { name: /Nhật ký sự kiện/i }));
    expect(screen.getByText('Chuyển tab / Cửa sổ khác — Thoát khỏi trình duyệt thi')).toBeInTheDocument();
    expect(screen.getByText('Yêu cầu mở khóa bài thi — Em lỡ ấn nhầm Alt+Tab')).toBeInTheDocument();
  });

  it('MonitoringContext loads open supportRequests alongside violations for running room', async () => {
    localStorage.setItem('oculide_token', 'inst-token');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/rooms')) {
        return new Response(
          JSON.stringify([
            {
              room_id: 77,
              room_code: '65KABC9B',
              room_name: 'Phòng kiểm tra CS224',
              room_type: 'exam',
              status: 'in_progress',
              is_active: true,
              duration_minutes: 60,
              class_code: 'CS224',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/support/room/77')) {
        return new Response(
          JSON.stringify([
            {
              request_id: 501,
              room_id: 77,
              student_id: 101,
              student_name: 'Nguyễn Văn A',
              student_code: '29201155630',
              issue_type: 'permission',
              sos_message: 'Xin thầy mở khóa bài giúp em',
              sent_at: new Date().toISOString(),
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    function SupportProbe() {
      const { supportRequests } = useMonitoring();
      return (
        <ul>
          {supportRequests.map((req) => (
            <li key={req.requestId}>
              {req.studentName}: {req.message}
            </li>
          ))}
        </ul>
      );
    }

    render(
      <MonitoringProvider>
        <SupportProbe />
      </MonitoringProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn A: Xin thầy mở khóa bài giúp em')).toBeInTheDocument();
    });
  });

  it('StudentDetailModal reports empty stream when capturing without live tracks and saves real snapshot when screenTrack is live', async () => {
    const user = userEvent.setup();
    const onCapture = vi.fn().mockResolvedValue(true);

    const { rerender } = render(
      <StudentDetailModal
        isOpen={true}
        onClose={vi.fn()}
        student={sampleStudent}
        sessionType="LAB"
        requireCamera={false}
        onSendNotice={vi.fn()}
        onRecordViolation={vi.fn()}
        onCaptureSnapshot={onCapture}
      />
    );

    await user.click(screen.getByRole('button', { name: /Chụp ảnh bằng chứng/i }));
    expect(screen.getByText('Chưa có luồng màn hình/camera trực tiếp để chụp.')).toBeInTheDocument();
    expect(onCapture).not.toHaveBeenCalled();

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn().mockReturnValue({ drawImage: vi.fn() }),
      toDataURL: vi.fn().mockReturnValue('data:image/jpeg;base64,evidenceFrame'),
    } as unknown as HTMLCanvasElement;
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') return fakeCanvas;
      return origCreate(tagName);
    });
    (globalThis as Record<string, unknown>).ImageCapture = class {
      async grabFrame() {
        return { width: 1280, height: 720, close: vi.fn() };
      }
    };

    rerender(
      <StudentDetailModal
        isOpen={true}
        onClose={vi.fn()}
        student={sampleStudent}
        sessionType="LAB"
        requireCamera={false}
        screenTrack={{ mediaStreamTrack: { readyState: 'live' } }}
        onSendNotice={vi.fn()}
        onRecordViolation={vi.fn()}
        onCaptureSnapshot={onCapture}
      />
    );

    await user.click(screen.getByRole('button', { name: /Chụp ảnh bằng chứng/i }));
    await waitFor(() => {
      expect(onCapture).toHaveBeenCalledWith(sampleStudent, 'data:image/jpeg;base64,evidenceFrame');
      expect(screen.getByText('Đã chụp khung hình thực tế và lưu bằng chứng vào hệ thống!')).toBeInTheDocument();
    });
  });

  it('StudentDetailModal displays separate sessionStateText and latestAlertText when provided', () => {
    render(
      <StudentDetailModal
        isOpen={true}
        onClose={vi.fn()}
        student={{
          ...sampleStudent,
          status: 'warning',
          statusText: 'Cảnh báo: Chuyển tab / Cửa sổ khác',
          sessionStateText: 'Đang làm bài',
          latestAlertText: 'Cảnh báo: Chuyển tab / Cửa sổ khác',
          passedCases: '1/3 câu · 3.3đ (2 lần)',
        }}
        sessionType="EXAM"
        requireCamera={true}
        onSendNotice={vi.fn()}
        onRecordViolation={vi.fn()}
      />
    );

    expect(screen.getByText('1/3 câu · 3.3đ (2 lần)')).toBeInTheDocument();
    expect(screen.getByText('Đang làm bài')).toBeInTheDocument();
    expect(screen.getByText('Cảnh báo: Chuyển tab / Cửa sổ khác')).toBeInTheDocument();
  });

  it('InstructorMonitoringPage shows both progress and session status on grid cards without false absent label on warning', async () => {
    const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = btoa(
      JSON.stringify({
        sub: '9',
        role: 'instructor',
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    );
    localStorage.setItem('oculide_token', `${header}.${payload}.sig`);

    const nowIso = new Date().toISOString();
    const endIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/rooms/lobby/ROOM99')) {
        return new Response(
          JSON.stringify({
            room_id: 99,
            room_code: 'ROOM99',
            room_name: 'Kiểm tra Lập trình',
            room_type: 'exam',
            status: 'in_progress',
            is_active: true,
            duration_minutes: 60,
            start_time: nowIso,
            end_time: endIso,
            class_code: 'CS224',
            class_name: 'Lập trình cơ sở',
            attendees: [
              {
                student_id: '29211159451',
                user_id: 201,
                student_name: 'Lê Văn An',
                status: 'waiting',
                joined_at: nowIso,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/violations/room/99')) {
        return new Response(
          JSON.stringify([
            {
              violation_id: 901,
              student_id: 201,
              student_code: '29211159451',
              student_name: 'Lê Văn An',
              violation_type: 'tab_switch',
              severity: 'high',
              description: 'Rời cửa sổ làm bài',
              detected_at: nowIso,
              review_status: 'pending',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/rooms/99/scoreboard')) {
        return new Response(
          JSON.stringify([
            {
              student_id: 201,
              solved_questions: 1,
              total_questions: 3,
              total_submissions: 2,
              score_scale_10: 3.3,
              last_submission_time: nowIso,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/rooms')) {
        return new Response(
          JSON.stringify([
            {
              room_id: 99,
              room_code: 'ROOM99',
              room_name: 'Kiểm tra Lập trình',
              room_type: 'exam',
              status: 'in_progress',
              is_active: true,
              duration_minutes: 60,
              start_time: nowIso,
              end_time: endIso,
              class_code: 'CS224',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/auth/me')) {
        return new Response(JSON.stringify({ user_id: 9, role: 'instructor' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <MonitoringProvider>
        <InstructorMonitoringPage />
      </MonitoringProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('1/3 câu · 3.3đ (2 lần)')).toBeInTheDocument();
      expect(screen.getByText('Đang làm bài')).toBeInTheDocument();
      expect(screen.getByText('Cảnh báo: Chuyển tab / Cửa sổ khác')).toBeInTheDocument();
    });

    expect(screen.queryByText('Sinh viên chưa vào phòng')).not.toBeInTheDocument();
    expect(screen.getByText('Đang chờ tín hiệu Camera / Màn hình...')).toBeInTheDocument();
  });

  it('SendNotificationModal resolves numeric userId target to MSSV and validates MSSV before sending', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();

    render(
      <SendNotificationModal
        isOpen={true}
        onClose={vi.fn()}
        studentsList={[
          { id: '29201155630', userId: 101, studentCode: '29201155630', name: 'Nguyễn Văn A' },
          { id: '29211159451', userId: 201, studentCode: '29211159451', name: 'Lê Văn An' },
        ]}
        defaultTarget={{ type: 'individual', studentId: '201', studentName: 'Lê Văn An' }}
        onSend={onSend}
      />
    );

    const mssvInput = screen.getByLabelText('Mã số sinh viên') as HTMLInputElement;
    expect(mssvInput.value).toBe('29211159451');
    expect(screen.getByText(/Hợp lệ: Lê Văn An/)).toBeInTheDocument();

    // Nhập MSSV không thuộc phòng -> chặn gửi và hiện thông báo lỗi
    await user.clear(mssvInput);
    await user.type(mssvInput, 'SV_INVALID');
    await user.type(screen.getByPlaceholderText(/Nhập nội dung muốn thông báo/), 'Kiểm tra lại camera');
    await user.click(screen.getByRole('button', { name: /Gửi thông báo ngay/i }));

    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByText(/không hợp lệ hoặc không thuộc phòng thi này/i)).toBeInTheDocument();

    // Nhập lại đúng MSSV hợp lệ -> gửi đúng cho Lê Văn An
    await user.clear(mssvInput);
    await user.type(mssvInput, '29211159451');
    await user.click(screen.getByRole('button', { name: /Gửi thông báo ngay/i }));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith(
      'individual',
      'Sinh viên: Lê Văn An (29211159451)',
      'Kiểm tra lại camera',
      'info',
      '29211159451'
    );
  });

  it('InstructorMonitoringPage enables extending duration on EXAM rooms and calls backend /extend API', async () => {
    const user = userEvent.setup();
    const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = btoa(
      JSON.stringify({
        sub: '9',
        role: 'instructor',
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    );
    localStorage.setItem('oculide_token', `${header}.${payload}.sig`);

    const nowIso = new Date().toISOString();
    const endIso = new Date(Date.now() + 45 * 60 * 1000).toISOString();
    const extendBodies: any[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/rooms/99/extend')) {
        extendBodies.push(JSON.parse(String(init?.body || '{}')));
        return new Response(
          JSON.stringify({
            room_id: 99,
            duration_minutes: 75,
            end_time: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/rooms/lobby/ROOM99')) {
        return new Response(
          JSON.stringify({
            room_id: 99,
            room_code: 'ROOM99',
            room_name: 'Kỳ thi giữa kỳ',
            room_type: 'exam',
            status: 'in_progress',
            is_active: true,
            duration_minutes: 60,
            start_time: nowIso,
            end_time: endIso,
            class_code: 'CS224',
            class_name: 'Kỹ thuật lập trình',
            proctoring_config: { requireCamera: false },
            attendees: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/rooms')) {
        return new Response(
          JSON.stringify([
            {
              room_id: 99,
              room_code: 'ROOM99',
              room_name: 'Kỳ thi giữa kỳ',
              room_type: 'exam',
              status: 'in_progress',
              is_active: true,
              duration_minutes: 60,
              start_time: nowIso,
              end_time: endIso,
              class_code: 'CS224',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/auth/me')) {
        return new Response(JSON.stringify({ user_id: 9, role: 'instructor' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <MonitoringProvider>
        <InstructorMonitoringPage />
      </MonitoringProvider>
    );

    const extendBtn = await screen.findByRole('button', { name: /Gia hạn\.\.\./i });
    expect(extendBtn).toBeInTheDocument();
    expect(screen.queryByText('Thời gian cố định')).not.toBeInTheDocument();

    await user.click(extendBtn);
    expect(screen.getByText('Gia hạn thời gian phòng thi')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Xác nhận gia hạn/i }));

    await waitFor(() => {
      expect(extendBodies).toHaveLength(1);
    });
    expect(extendBodies[0]).toMatchObject({
      extend_minutes: 15,
      notify: true,
    });
  });
});
