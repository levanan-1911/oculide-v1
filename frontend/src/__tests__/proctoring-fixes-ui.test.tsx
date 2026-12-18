import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LiveRoomConfigModal from '@/components/instructor/monitoring/LiveRoomConfigModal';

const fetchWithAuthMock = vi.fn();

vi.mock('@/services/apiClient', () => ({
  fetchWithAuth: (...args: any[]) => fetchWithAuthMock(...args),
  ensureValidAccessToken: vi.fn().mockResolvedValue('mock-token'),
  getAuthToken: vi.fn().mockReturnValue('mock-token'),
}));

vi.mock('@/hooks/useLiveKitRoom', () => ({
  useLiveKitRoom: () => ({
    connectionState: 'connected',
    localVideoTrack: null,
    localScreenTrack: { mediaStreamTrack: { readyState: 'live' }, attach: vi.fn(), detach: vi.fn() },
    localScreenStream: null,
    isScreenSharing: true,
    enableScreenShare: vi.fn().mockResolvedValue(true),
    disableScreenShare: vi.fn().mockResolvedValue(undefined),
    toggleCamera: vi.fn().mockResolvedValue(true),
  }),
}));

vi.mock('@/components/livekit/LiveKitVideoFeed', () => ({
  default: () => <div data-testid="livekit-video-feed" />,
}));

describe('Proctoring Fixes UI (Lock Threshold, Tab Switch & Non-Overlapping Dock)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fetchWithAuthMock.mockReset();
    vi.restoreAllMocks();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(new Error('No camera in test')),
        getDisplayMedia: vi.fn().mockRejectedValue(new Error('No screen in test')),
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  });

  it('LiveRoomConfigModal defaults lock threshold to 3 and submits updated maxTabSwitches', async () => {
    const user = userEvent.setup();
    const onSaveConfig = vi.fn();

    render(
      <LiveRoomConfigModal
        isOpen={true}
        onClose={vi.fn()}
        roomCode="EXAM03"
        initialConfig={{
          requireCamera: true,
          lockdownFullscreen: true,
          allowTabSwitch: false,
          aiFaceDetection: true,
          aiObjectDetection: true,
          requireScreenShare: true,
        }}
        exemptStudents={[]}
        onSaveConfig={onSaveConfig}
        onRevokeExempt={vi.fn()}
      />
    );

    const thresholdInput = screen.getByRole('spinbutton') as HTMLInputElement;
    expect(thresholdInput.value).toBe('3');

    await user.clear(thresholdInput);
    await user.type(thresholdInput, '4');
    await user.click(screen.getByRole('button', { name: /Áp dụng cho phòng thi/i }));

    expect(onSaveConfig).toHaveBeenCalledTimes(1);
    expect(onSaveConfig.mock.calls[0][0].maxTabSwitches).toBe(4);
    expect(onSaveConfig.mock.calls[0][0].autoLock).toBe(true);
  });

  it('ExamWorkspacePage reminds immediately on 1st tab leave and logs violation immediately on 2nd leave via unified dock', async () => {
    sessionStorage.setItem(
      'oculide_student_pending_exam',
      JSON.stringify({
        roomId: 15,
        roomCode: 'EXAM15',
        roomType: 'exam',
        proctoringConfig: {
          requireCamera: false,
          lockdownFullscreen: false,
          allowTabSwitch: false,
          requireScreenShare: false,
          maxTabSwitches: 3,
          autoLock: true,
        },
      })
    );
    localStorage.setItem('oculide_user', JSON.stringify({ user_id: 3, role: 'student' }));

    fetchWithAuthMock.mockImplementation(async (url: string) => {
      if (url.includes('/exam-content')) {
        return {
          room_id: 15,
          room_code: 'EXAM15',
          room_name: 'Thi thử C++',
          room_type: 'exam',
          duration_minutes: 60,
          proctoring_config: {
            requireCamera: false,
            lockdownFullscreen: false,
            allowTabSwitch: false,
            requireScreenShare: false,
            maxTabSwitches: 3,
            autoLock: true,
          },
          questions: [
            {
              question_id: 1,
              title: 'Bài 1',
              max_points: 10,
              programming_language: 'cpp',
              description: 'Viết hello world',
              test_cases: [{ input: '', expectedOutput: 'hi' }],
            },
          ],
        };
      }
      if (url === '/api/v1/sessions') {
        return { session_id: 881, status: 'active', tab_warned: false };
      }
      if (url === '/api/v1/auth/me') {
        return { user_id: 3, role: 'student' };
      }
      if (url.includes('/api/v1/violations/session/')) {
        return [];
      }
      return { success: true };
    });

    const ExamWorkspacePage = (await import('@/app/student/exam-room/page')).default;
    const { container } = render(<ExamWorkspacePage />);

    await screen.findByText('Bài 1');

    // 1st tab switch -> immediate reminder (no 4s wait) + tab-warned persisted, NO violation POST
    await act(async () => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      fireEvent(document, new Event('visibilitychange'));
    });

    await screen.findByText(/Nhắc nhở rời màn hình thi \(Lần 1\)/i);
    expect(fetchWithAuthMock).toHaveBeenCalledWith('/api/v1/sessions/881/tab-warned', { method: 'POST' });
    expect(fetchWithAuthMock).not.toHaveBeenCalledWith(
      '/api/v1/violations',
      expect.objectContaining({ method: 'POST' })
    );

    // Return to tab, then 2nd tab switch immediately (>400ms later) -> immediate violation POST
    await act(async () => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      fireEvent(document, new Event('visibilitychange'));
      fireEvent(window, new Event('focus'));
    });

    // Advance past 400ms episode deduplication guard cleanly
    const origNow = Date.now;
    const baseNow = origNow();
    vi.spyOn(Date, 'now').mockImplementation(() => baseNow + 1000);

    await act(async () => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      fireEvent(document, new Event('visibilitychange'));
    });

    await waitFor(() => {
      expect(fetchWithAuthMock).toHaveBeenCalledWith(
        '/api/v1/violations',
        expect.objectContaining({ method: 'POST' })
      );
    });
    expect(await screen.findByText(/Vi phạm chuyển tab \/ rời màn hình/i)).toBeInTheDocument();

    // Verify single unified notification dock container (no bottom-6 right-6 overlapping divs)
    const dock = container.querySelector('[aria-live="polite"]');
    expect(dock).not.toBeNull();
    expect(dock?.className).toContain('top-16');
    expect(container.querySelector('.fixed.bottom-6.right-6')).toBeNull();

    vi.restoreAllMocks();
  });

  it('ExamWorkspacePage displays live violation count and auto-locks on the 3rd violation', async () => {
    let fakeNow = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    sessionStorage.setItem(
      'oculide_student_pending_exam',
      JSON.stringify({
        roomId: 16,
        roomCode: 'EXAM16',
        roomType: 'exam',
        sessionType: 'MIDTERM',
        proctoringConfig: {
          requireCamera: false,
          lockdownFullscreen: false,
          allowTabSwitch: false,
          requireScreenShare: false,
          maxTabSwitches: 3,
          autoLock: true,
        },
      })
    );
    localStorage.setItem('oculide_user', JSON.stringify({ user_id: 3, role: 'student' }));

    fetchWithAuthMock.mockImplementation(async (url: string) => {
      if (url.includes('/exam-content')) {
        return {
          room_id: 16,
          room_code: 'EXAM16',
          room_name: 'Thi giữa kỳ',
          room_type: 'exam',
          duration_minutes: 60,
          proctoring_config: {
            requireCamera: false,
            lockdownFullscreen: false,
            allowTabSwitch: false,
            requireScreenShare: false,
            maxTabSwitches: 3,
            autoLock: true,
          },
          questions: [
            {
              question_id: 1,
              title: 'Bài 1',
              max_points: 10,
              programming_language: 'cpp',
              description: 'Viết hello world',
              test_cases: [{ input: '', expectedOutput: 'hi' }],
            },
          ],
        };
      }
      if (url === '/api/v1/sessions') {
        return { session_id: 882, status: 'active', tab_warned: true };
      }
      if (url === '/api/v1/auth/me') {
        return { user_id: 3, role: 'student' };
      }
      if (url.includes('/api/v1/violations/session/')) {
        return [];
      }
      return { success: true };
    });

    const ExamWorkspacePage = (await import('@/app/student/exam-room/page')).default;
    render(<ExamWorkspacePage />);

    await screen.findByText('Bài 1');
    const badge = screen.getByTestId('student-violation-badge');
    expect(badge.textContent).toContain('0 / 3');

    for (let i = 1; i <= 3; i++) {
      fakeNow += 2000;
      await act(async () => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        fireEvent(document, new Event('visibilitychange'));
      });
      expect(screen.getByTestId('student-violation-badge').textContent).toContain(`${i} / 3`);

      if (i < 3) {
        fakeNow += 500;
        await act(async () => {
          Object.defineProperty(document, 'hidden', { configurable: true, value: false });
          fireEvent(document, new Event('visibilitychange'));
          fireEvent(window, new Event('focus'));
        });
      }
    }

    await screen.findByText(/BÀI THI BỊ TẠM KHÓA/i);
    expect(screen.getByText(/Đã ghi nhận 3 \/ 3 sự kiện vi phạm/i)).toBeInTheDocument();
    expect(fetchWithAuthMock).toHaveBeenCalledWith(
      '/api/v1/sessions/882/status',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ status: 'locked' }),
      })
    );
  });

  it('ExamWorkspacePage does not flood student notifications or send premature camera_off before camera/screen-share settles', async () => {
    sessionStorage.setItem(
      'oculide_student_pending_exam',
      JSON.stringify({
        roomId: 17,
        roomCode: 'EXAM17',
        roomType: 'exam',
        proctoringConfig: {
          requireCamera: true,
          lockdownFullscreen: false,
          allowTabSwitch: false,
          requireScreenShare: false,
          maxTabSwitches: 3,
          autoLock: true,
        },
      })
    );
    localStorage.setItem('oculide_user', JSON.stringify({ user_id: 3, role: 'student' }));

    fetchWithAuthMock.mockImplementation(async (url: string) => {
      if (url.includes('/exam-content')) {
        return {
          room_id: 17,
          room_code: 'EXAM17',
          room_name: 'Thi thử không spam thông báo',
          room_type: 'exam',
          duration_minutes: 60,
          proctoring_config: {
            requireCamera: true,
            lockdownFullscreen: false,
            allowTabSwitch: false,
            requireScreenShare: false,
            maxTabSwitches: 3,
            autoLock: true,
          },
          questions: [
            {
              question_id: 1,
              title: 'Bài 1',
              max_points: 10,
              programming_language: 'cpp',
              description: 'Hello',
              test_cases: [{ input: '', expectedOutput: 'hi' }],
            },
          ],
        };
      }
      if (url === '/api/v1/sessions') {
        return { session_id: 883, status: 'active', tab_warned: false };
      }
      if (url === '/api/v1/auth/me') {
        return { user_id: 3, role: 'student' };
      }
      if (url.includes('/api/v1/violations/session/')) {
        return [];
      }
      return { success: true };
    });

    const ExamWorkspacePage = (await import('@/app/student/exam-room/page')).default;
    const { container } = render(<ExamWorkspacePage />);

    await screen.findByText('Bài 1');

    // Khi mới vào phòng (trong 4.5s camera warmup), KHÔNG có thông báo rác hay POST camera_off nào
    expect(container.querySelector('[aria-live="polite"]')).toBeNull();
    expect(fetchWithAuthMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/violations/analyze'),
      expect.anything()
    );
  });

  it('ExamWorkspacePage does NOT lock on 1/3 or 2/3 face_mismatch alerts when session_locked is false', async () => {
    const apiClient = await import('@/services/apiClient');
    vi.mocked(apiClient.ensureValidAccessToken).mockResolvedValue('mock-token');
    const OrigWS = globalThis.WebSocket;
    const sockets: any[] = [];
    class MockWS {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send = vi.fn();
      close = vi.fn();
      constructor() {
        sockets.push(this);
        setTimeout(() => this.onopen?.(), 0);
      }
    }
    vi.stubGlobal('WebSocket', MockWS);

    try {
      sessionStorage.setItem(
        'oculide_student_pending_exam',
        JSON.stringify({
          roomId: 18,
          roomCode: 'EXAM18',
          roomType: 'exam',
          proctoringConfig: {
            requireCamera: false,
            lockdownFullscreen: false,
            allowTabSwitch: true,
            requireScreenShare: false,
            maxTabSwitches: 3,
            autoLock: true,
          },
        })
      );
      localStorage.setItem('oculide_user', JSON.stringify({ user_id: 3, role: 'student' }));

      fetchWithAuthMock.mockImplementation(async (url: string) => {
        if (url.includes('/exam-content')) {
          return {
            room_id: 18,
            room_code: 'EXAM18',
            room_name: 'Thi thử face mismatch',
            room_type: 'exam',
            duration_minutes: 60,
            proctoring_config: {
              requireCamera: false,
              lockdownFullscreen: false,
              allowTabSwitch: true,
              requireScreenShare: false,
              maxTabSwitches: 3,
              autoLock: true,
            },
            questions: [
              {
                question_id: 1,
                title: 'Bài 1',
                max_points: 10,
                programming_language: 'cpp',
                description: 'Hello',
                test_cases: [{ input: '', expectedOutput: 'hi' }],
              },
            ],
          };
        }
        if (url === '/api/v1/sessions') {
          return { session_id: 884, status: 'active', tab_warned: false };
        }
        if (url === '/api/v1/auth/me') {
          return { user_id: 3, role: 'student' };
        }
        if (url.includes('/api/v1/violations/session/')) {
          return [];
        }
        return { success: true };
      });

      const ExamWorkspacePage = (await import('@/app/student/exam-room/page')).default;
      render(<ExamWorkspacePage />);
      await screen.findByText('Bài 1');
      await waitFor(() => expect(sockets.length).toBeGreaterThan(0));

      const ws = sockets[0];
      for (let i = 1; i <= 2; i++) {
        await act(async () => {
          ws.onmessage?.({
            data: JSON.stringify({
              type: 'violation_alert',
              student_id: 3,
              violation_type: 'face_mismatch',
              severity: 'critical',
              session_locked: false,
              description: 'Phát hiện khuôn mặt chưa khớp',
            }),
          });
        });
      }

      expect(screen.getByTestId('student-violation-badge').textContent).toContain('2 / 3');
      expect(screen.queryByText(/BÀI THI BỊ TẠM KHÓA/i)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      globalThis.WebSocket = OrigWS;
    }
  });

  it('InstructorReportsView restores 5-column Xem code table with shifted chart and tracks late students via is_late', async () => {
    fetchWithAuthMock.mockImplementation(async (url: string) => {
      if (url === '/api/v1/classes') {
        return [{ class_id: 1, class_code: 'INT101', class_name: 'Lập trình C++' }];
      }
      if (url === '/api/v1/classes/1/rooms') {
        return {
          labs: [],
          exams: [
            {
              room_id: 10,
              roomCode: 'EX10',
              title: 'Thi giữa kỳ',
              status: 'ended',
              scheduledAt: '2026-12-14T08:00:00',
              durationMinutes: 60,
            },
          ],
        };
      }
      if (url === '/api/v1/classes/1/students') {
        return [
          { user_id: 101, student_id: 'SE101', username: 'sv101', full_name: 'Nguyễn Văn A' },
          { user_id: 102, student_id: 'SE102', username: 'sv102', full_name: 'Trần Thị B' },
        ];
      }
      if (url === '/api/v1/rooms/10/scoreboard') {
        return [
          {
            student_id: 101,
            student_name: 'Nguyễn Văn A',
            student_code: 'SE101',
            total_score: 9,
            score_scale_10: 9,
            solved_questions: 1,
            total_submissions: 1,
            last_submission_time: '2026-12-14T08:30:00',
          },
        ];
      }
      if (url === '/api/v1/violations/room/10') return [];
      if (url === '/api/v1/sessions/room/10') {
        return [
          { session_id: 901, student_id: 101, started_at: '2026-12-14T08:12:00', status: 'completed', is_late: true },
          { session_id: 902, student_id: 102, started_at: '2026-12-14T08:15:00', status: 'pending_late', is_late: true },
        ];
      }
      if (url === '/api/v1/submissions/room/10') {
        return [
          {
            submission_id: 5001,
            student_id: 101,
            student_code: 'SE101',
            question_id: 1,
            question_title: 'Bài 1',
            attempt_number: 1,
            language: 'cpp',
            code_content: 'int main() { return 0; }',
            submitted_at: '2026-12-14T08:30:00',
            status: 'Accepted',
            total_points: 9,
            max_points: 10,
          },
        ];
      }
      if (url === '/api/v1/rooms/10/publish') {
        return { room_id: 10, results_published: true, published_student_ids: ['101'], hidden_student_ids: [] };
      }
      return [];
    });

    const InstructorReportsView = (await import('@/components/instructor/reports/InstructorReportsView')).default;
    render(<InstructorReportsView />);

    // Overview verifies both is_late + pending_late students count toward Điểm danh muộn (2)
    const lateBtn = await screen.findByRole('button', { name: /Đi muộn/i });
    expect(lateBtn.textContent).toContain('2');

    // Switch to Bảng điểm & Phổ điểm
    fireEvent.click(screen.getByRole('tab', { name: /Bảng điểm & Phổ điểm/i }));
    await screen.findByText('Biểu đồ Phổ điểm');

    expect(screen.queryByText('Vi phạm (Hạng)')).toBeNull();
    expect(screen.queryByLabelText('Sắp xếp bảng điểm')).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'MSSV' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Họ và Tên' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Điểm' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Công bố' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Thao tác' })).toBeInTheDocument();

    const chartHeading = screen.getByText('Biểu đồ Phổ điểm');
    const chartCard = chartHeading.closest('.xl\\:col-span-5');
    expect(chartCard?.className).toContain('xl:ml-3');
    expect(chartCard?.parentElement?.className).toContain('xl:gap-8');

    const viewCodeBtn = screen.getByRole('button', { name: /Xem code/i });
    fireEvent.click(viewCodeBtn);
    await screen.findByText(/Bài nộp của thí sinh \(SE101\)/i);
    expect(screen.getByText('int main() { return 0; }')).toBeInTheDocument();
  });

  it('ExamWorkspacePage mounts video cleanly across late approval and triggers analyze + displays proctor_reminder', async () => {
    vi.useFakeTimers();
    const apiClient = await import('@/services/apiClient');
    vi.mocked(apiClient.ensureValidAccessToken).mockResolvedValue('mock-token');
    const OrigWS = globalThis.WebSocket;
    const sockets: any[] = [];
    class MockWS {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send = vi.fn();
      close = vi.fn();
      constructor() {
        sockets.push(this);
        setTimeout(() => this.onopen?.(), 0);
      }
    }
    vi.stubGlobal('WebSocket', MockWS);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/violations/analyze')) {
        return new Response(JSON.stringify({ status: 'queued' }), { status: 202 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      fillStyle: '#000',
      fillRect: vi.fn(),
    } as any);
    const toDataUrlSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined);
    const stopTrackMock = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: stopTrackMock }],
        }),
        getDisplayMedia: vi.fn().mockRejectedValue(new Error('No screen in test')),
      },
    });

    try {
      sessionStorage.setItem(
        'oculide_student_pending_exam',
        JSON.stringify({
          roomId: 22,
          roomCode: 'EXAM22',
          roomType: 'exam',
          proctoringConfig: {
            requireCamera: true,
            aiFaceDetection: true,
            aiObjectDetection: true,
            lockdownFullscreen: false,
            allowTabSwitch: true,
            requireScreenShare: false,
            maxTabSwitches: 3,
            autoLock: true,
          },
        })
      );
      localStorage.setItem('oculide_user', JSON.stringify({ user_id: 3, role: 'student' }));
      localStorage.setItem('oculide_token', 'mock-token');

      let lateApproved = false;
      fetchWithAuthMock.mockImplementation(async (url: string) => {
        if (url.includes('/exam-content')) {
          if (!lateApproved) {
            const err: any = new Error('Pending late approval');
            err.code = 'LATE_APPROVAL_PENDING';
            throw err;
          }
          return {
            room_id: 22,
            room_code: 'EXAM22',
            room_name: 'Thi thử AI Proctoring',
            room_type: 'exam',
            duration_minutes: 60,
            proctoring_config: {
              requireCamera: true,
              aiFaceDetection: true,
              aiObjectDetection: true,
              lockdownFullscreen: false,
              allowTabSwitch: true,
              requireScreenShare: false,
              maxTabSwitches: 3,
              autoLock: true,
            },
            questions: [
              {
                question_id: 1,
                title: 'Câu AI 1',
                max_points: 10,
                programming_language: 'cpp',
                description: 'Solve it',
                test_cases: [{ input: '1', expectedOutput: '1' }],
              },
            ],
          };
        }
        if (url === '/api/v1/sessions') {
          return { session_id: 922, status: 'pending_late', tab_warned: false };
        }
        if (url === '/api/v1/auth/me') {
          return { user_id: 3, role: 'student' };
        }
        if (url.includes('/api/v1/violations/session/')) {
          return [];
        }
        return { success: true };
      });

      const ExamWorkspacePage = (await import('@/app/student/exam-room/page')).default;
      const { container } = render(<ExamWorkspacePage />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      // Thẻ video ẩn đã phải được gắn trong DOM ngay cả khi đang chờ duyệt đi muộn (!currentProblem)
      const videoEl = container.querySelector('video[aria-hidden="true"]') as HTMLVideoElement | null;
      expect(videoEl).not.toBeNull();
      Object.defineProperty(videoEl!, 'videoWidth', { configurable: true, value: 640 });
      Object.defineProperty(videoEl!, 'videoHeight', { configurable: true, value: 480 });

      expect(sockets.length).toBeGreaterThan(0);
      lateApproved = true;
      await act(async () => {
        sockets[0].onmessage?.({ data: JSON.stringify({ type: 'late_entry_approved' }) });
        await vi.advanceTimersByTimeAsync(200);
      });

      expect(screen.getByText('Câu AI 1')).toBeInTheDocument();

      // Cho phép React flush các effect sau khi duyệt đi muộn (nạp đề + warmup camera)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500);
      });

      const analyzeCalls = fetchSpy.mock.calls.filter(([u]) =>
        String(u).includes('/api/v1/violations/analyze')
      );
      expect(analyzeCalls.length).toBeGreaterThan(0);
      const analyzeBody = JSON.parse(String(analyzeCalls[0][1]?.body || '{}'));
      expect(analyzeBody.session_id).toBe(922);
      expect(analyzeBody.client_event).toBe('periodic');

      // Giả lập nhận proctor_reminder qua WebSocket từ AI Worker khi rời màn hình > 4s
      await act(async () => {
        sockets[0].onmessage?.({
          data: JSON.stringify({
            type: 'proctor_reminder',
            student_id: 3,
            message: 'Nhắc nhở: Camera chưa nhận diện được khuôn mặt của bạn.',
          }),
        });
      });

      expect(screen.getByText('Nhắc nhở từ AI Giám sát')).toBeInTheDocument();
      expect(
        screen.getByText('Nhắc nhở: Camera chưa nhận diện được khuôn mặt của bạn.')
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      playSpy.mockRestore();
      getContextSpy.mockRestore();
      toDataUrlSpy.mockRestore();
      fetchSpy.mockRestore();
      vi.stubGlobal('WebSocket', OrigWS);
    }
  });
});
