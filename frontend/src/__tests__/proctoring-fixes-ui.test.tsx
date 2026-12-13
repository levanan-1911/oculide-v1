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
});
