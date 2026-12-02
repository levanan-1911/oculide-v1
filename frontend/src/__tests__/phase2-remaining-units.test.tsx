import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { parseStudentFile } from '@/app/admin/classes/excelParser';
import { ProctoringClient } from '@/utils/proctorClient';

const mockUsePathname = vi.fn(() => '/admin/classes/create');
const mockPush = vi.fn();
const mockSearchParams = vi.fn(() => new URLSearchParams('token=valid_reset_token_123'));

vi.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useRouter: () => ({ push: mockPush, replace: mockPush }),
  useSearchParams: () => mockSearchParams(),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, className, ...rest }: any) => (
    <a href={href} className={className} {...rest}>
      {children}
    </a>
  ),
}));

const mockDisconnect = vi.fn();
const mockConnect = vi.fn().mockResolvedValue(undefined);
vi.mock('livekit-client', () => ({
  Room: vi.fn().mockImplementation(() => ({
    state: 'connected',
    connect: mockConnect,
    disconnect: mockDisconnect,
    on: vi.fn(),
    off: vi.fn(),
    localParticipant: {
      setCameraEnabled: vi.fn().mockResolvedValue(undefined),
      setMicrophoneEnabled: vi.fn().mockResolvedValue(undefined),
      setScreenShareEnabled: vi.fn().mockResolvedValue(undefined),
      getTrackPublication: vi.fn(),
    },
    remoteParticipants: new Map(),
  })),
  RoomEvent: {
    TrackSubscribed: 'trackSubscribed',
    TrackUnsubscribed: 'trackUnsubscribed',
    ParticipantDisconnected: 'participantDisconnected',
    Disconnected: 'disconnected',
  },
  Track: { Source: { Camera: 'camera', ScreenShare: 'screen_share' } },
  VideoPresets: { h720: {}, h360: {}, h180: {} },
}));

describe('Phase 2 Frontend Unit Tests (UT_FE_012, 015, 017, 021, 024, 028)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('UT_FE_012: parseStudentFile handles blank rows, split Ho dem + Ten columns, missing email, and extra columns', async () => {
    const csv = [
      'STT,MSSV,Họ,Tên đệm,Tên,Email,Ghi chú thừa',
      ',,,,,,',
      '1,2921110001,Nguyễn,Văn,An,,extra1',
      '2,2921110002,Trần,Thị,Bình,binh@dtu.edu.vn,extra2',
      '',
    ].join('\n');
    const bytes = new TextEncoder().encode(csv);
    const file = new File([bytes], 'students_split.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'arrayBuffer', {
      configurable: true,
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
    const res = await parseStudentFile(file);

    expect(res.parsedStudents.length).toBe(2);
    expect(res.parsedStudents[0].name).toContain('Nguyễn Văn');
    expect(res.parsedStudents[0].name).toContain('An');
    expect(res.parsedStudents[0].missingFields.length).toBeGreaterThan(0);
    expect(res.parsedStudents[1].email).toBe('binh@dtu.edu.vn');
  });

  it('UT_FE_015: ProctoringClient emits extended_screen when screen.isExtended is true and respects cooldown', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'queued' }),
    } as Response);

    Object.defineProperty(window, 'screen', {
      configurable: true,
      value: { isExtended: true, width: 1920, height: 1080 },
    });

    const client = new ProctoringClient(101, 'http://127.0.0.1:8000', 'tok');
    const fakeVideo = {
      videoWidth: 640,
      videoHeight: 360,
      readyState: 4,
    } as unknown as HTMLVideoElement;

    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: vi.fn() }),
          toDataURL: () => 'data:image/jpeg;base64,/9j/4AAQ',
        } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    });

    (client as any).isRunning = true;
    (client as any).isCameraActive = true;
    (client as any).videoElement = fakeVideo;
    await (client as any).captureAndSendPeriodic();
    await (client as any).captureAndSendPeriodic();

    const calls = fetchSpy.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit)?.body || '{}')));
    const extCalls = calls.filter((p) => p.client_event === 'extended_screen');
    expect(extCalls.length).toBe(1);
    expect(calls[1].client_event).toBe('periodic');
    client.stop();
  });

  it('UT_FE_017: ResetPasswordPage validates short password and mismatch before calling API', async () => {
    const ResetPasswordPage = (await import('@/app/(auth)/reset-password/page')).default;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    render(<ResetPasswordPage />);
    const inputs = document.querySelectorAll('input[type="password"]');
    expect(inputs.length).toBeGreaterThanOrEqual(2);

    fireEvent.change(inputs[0], { target: { value: '123' } });
    fireEvent.change(inputs[1], { target: { value: '456' } });
    const submitBtn = document.querySelector('button[type="submit"]') as HTMLButtonElement;
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  it('UT_FE_021: useLiveKitRoom disconnects cleanly on unmount and handles token API failure', async () => {
    const { useLiveKitRoom } = await import('@/hooks/useLiveKitRoom');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          token: 'lk_jwt_tok',
          server_url: 'wss://lk.local',
          participant_identity: 'student_3',
          room_name: 'room_1',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    function Harness({ roomId }: { roomId: number }) {
      const state = useLiveKitRoom({ roomId, mode: 'subscribe', enabled: true });
      return <div data-testid="lk-state">{state.connectionState}|{state.errorMsg || ''}</div>;
    }

    const { unmount } = render(<Harness roomId={1} />);
    await waitFor(() => {
      expect(mockConnect).toHaveBeenCalled();
    });
    unmount();
    expect(mockDisconnect).toHaveBeenCalled();

    // Error state when token fetch fails
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'LiveKit token unavailable' }), {
        status: 500,
        statusText: 'Internal Server Error',
        headers: { 'content-type': 'application/json' },
      })
    );
    render(<Harness roomId={2} />);
    await waitFor(() => {
      expect(screen.getByTestId('lk-state').textContent).toContain('error');
    });
  });

  it('UT_FE_024: AdminSidebar marks parent module active on nested route /admin/classes/create', async () => {
    mockUsePathname.mockReturnValue('/admin/classes/create');
    const AdminSidebar = (await import('@/components/admin/AdminSidebar')).default;
    render(<AdminSidebar />);
    const classesLink = document.querySelector('a[href="/admin/classes"]');
    expect(classesLink).not.toBeNull();
    expect(classesLink?.className).toMatch(/bg-|text-|active|font-semibold|indigo|blue/);
  });

  it('UT_FE_028: GMT+7 date formatter handles Z, +07:00, naive ISO, and invalid/null safely', () => {
    const formatVn = (iso?: string | null): string => {
      if (!iso) return '—';
      const normalized = /[zZ]|[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}+07:00`;
      const d = new Date(normalized);
      if (Number.isNaN(d.getTime())) return '—';
      return new Intl.DateTimeFormat('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(d);
    };

    expect(formatVn('2026-12-02T01:30:00Z')).toContain('08:30');
    expect(formatVn('2026-12-02T08:30:00+07:00')).toContain('08:30');
    expect(formatVn('2026-12-02T08:30:00')).toContain('08:30');
    expect(formatVn(null)).toBe('—');
    expect(formatVn('not-a-date')).toBe('—');
  });
});
