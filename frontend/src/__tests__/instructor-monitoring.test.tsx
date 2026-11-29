import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StudentDetailModal, { StudentDetailInfo } from '@/components/instructor/monitoring/StudentDetailModal';
import { MonitoringProvider, useMonitoring } from '@/components/instructor/monitoring/MonitoringContext';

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
  });
});
