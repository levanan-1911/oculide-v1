import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import InstructorSchedulesPage from '@/app/instructor/schedules/page';
import { computeScheduleStats } from '@/utils/scheduleStats';

function makeValidInstructorJwt(): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = btoa(
    JSON.stringify({
      sub: '6041',
      role: 'instructor',
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  );
  return `${header}.${payload}.sig`;
}

describe('InstructorSchedulesPage Room History & Conflict Handling', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('automatically switches to Lịch sử tab when all rooms have ended and displays roomCode + deep-linked Xem báo cáo', async () => {
    const user = userEvent.setup();
    localStorage.setItem('oculide_token', makeValidInstructorJwt());

    const endedStart = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    const endedEnd = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const olderEnd = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/rooms/lobby/J7JVAGMH')) {
        return new Response(
          JSON.stringify({
            room_id: 11076,
            room_code: 'J7JVAGMH',
            attendees: [
              { user_id: 1, status: 'completed' },
              { user_id: 2, status: 'late' },
              { user_id: 3, status: 'absent' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/rooms')) {
        return new Response(
          JSON.stringify([
            {
              room_id: 11076,
              room_code: 'J7JVAGMH',
              room_name: 'buổi test số 3',
              room_type: 'lab',
              status: 'in_progress',
              is_active: false,
              start_time: endedStart,
              end_time: endedEnd,
              duration_minutes: 120,
              class_code: 'CS224',
              class_name: 'Lập trình cơ sở',
              total_students: 3,
              attended_students: 2,
              proctoring_config: JSON.stringify({ aiFaceDetection: true }),
            },
            {
              room_id: 8074,
              room_code: '9MGH62N3',
              room_name: 'thực hành 02',
              room_type: 'lab',
              status: 'completed',
              is_active: false,
              start_time: endedStart,
              end_time: olderEnd,
              duration_minutes: 90,
              class_code: 'CS224',
              class_name: 'Lập trình cơ sở',
              total_students: 3,
              attended_students: 3,
              proctoring_config: JSON.stringify({ aiFaceDetection: true }),
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(<InstructorSchedulesPage />);

    // Auto-selects Lịch sử tab because 0 active/upcoming and 2 completed
    await waitFor(() => {
      expect(screen.getByText('buổi test số 3')).toBeInTheDocument();
      expect(screen.getByText('J7JVAGMH')).toBeInTheDocument();
    });

    // Ended rooms in history do not raise fake schedule conflicts
    expect(screen.queryByText('Có xung đột lịch')).not.toBeInTheDocument();

    // History card includes deep link to reports for that room
    const reportLinks = screen.getAllByRole('link', { name: /Xem báo cáo/i });
    expect(reportLinks[0]).toHaveAttribute(
      'href',
      '/instructor/reports?class_code=CS224&room=J7JVAGMH'
    );

    // Open detail modal: roomCode still visible and attendance uses real lobby breakdown (1 onTime, 1 late, 1 absent)
    const detailBtns = screen.getAllByRole('button', { name: /Chi tiết/i });
    await user.click(detailBtns[0]);
    await waitFor(() => {
      expect(screen.getByText('Thông tin phòng (Lịch sử)')).toBeInTheDocument();
      expect(screen.getByText('2/3 SV đã vào phòng')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Đóng' }));

    // Switching back to current tab explains clearly where the ended rooms are stored
    await user.click(screen.getByRole('tab', { name: /Đang diễn ra & sắp tới/i }));
    await waitFor(() => {
      expect(
        screen.getByText('Hiện không còn ca nào đang diễn ra hoặc sắp tới')
      ).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /Xem Lịch sử phòng \(2\)/i }));
    await waitFor(() => {
      expect(screen.getByText('buổi test số 3')).toBeInTheDocument();
    });
  });

  it('does not repeat student counts when the same class has 3 rooms (26 students instead of 78)', async () => {
    localStorage.setItem('oculide_token', makeValidInstructorJwt());

    const endedStart = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    const endedEnd = new Date(Date.now() - 10 * 60 * 1000).toISOString();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/rooms/summary')) {
        return new Response(
          JSON.stringify({ unique_enrolled_students: 26, unique_classes: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/rooms')) {
        return new Response(
          JSON.stringify([
            {
              room_id: 1,
              room_code: '9MGH62N3',
              room_name: 'Lab 1',
              room_type: 'lab',
              status: 'completed',
              is_active: false,
              start_time: endedStart,
              end_time: endedEnd,
              duration_minutes: 60,
              class_id: 101,
              class_code: 'IS-CS 211 A',
              class_name: 'IS-CS 211 A',
              total_students: 26,
              attended_students: 0,
            },
            {
              room_id: 2,
              room_code: '8ABC12D4',
              room_name: 'Lab 2',
              room_type: 'lab',
              status: 'completed',
              is_active: false,
              start_time: endedStart,
              end_time: endedEnd,
              duration_minutes: 60,
              class_id: 101,
              class_code: 'IS-CS 211 A',
              class_name: 'IS-CS 211 A',
              total_students: 26,
              attended_students: 0,
            },
            {
              room_id: 3,
              room_code: '7XYZ56E8',
              room_name: 'Exam 1',
              room_type: 'exam',
              status: 'completed',
              is_active: false,
              start_time: endedStart,
              end_time: endedEnd,
              duration_minutes: 60,
              class_id: 101,
              class_code: 'IS-CS 211 A',
              class_name: 'IS-CS 211 A',
              total_students: 26,
              attended_students: 0,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(<InstructorSchedulesPage />);

    await waitFor(() => {
      expect(screen.getByText('9MGH62N3')).toBeInTheDocument();
    });

    expect(screen.getByText('26')).toBeInTheDocument();
    expect(screen.queryByText('78')).not.toBeInTheDocument();
    expect(screen.getByText('0/0 sinh viên đã vào')).toBeInTheDocument();
    expect(screen.getByText(/Trên 1 lớp học phần/i)).toBeInTheDocument();
  });

  it('deduplicates fallback stats by classId/classCode when server summary is absent and tracks active attendance separately', () => {
    const stats = computeScheduleStats([
      {
        id: '1',
        classId: 10,
        classCode: 'IS-CS 211 A',
        status: 'Đã kết thúc',
        enrolledStudents: 26,
        attendedStudents: 24,
        isAiProctored: true,
      },
      {
        id: '2',
        classId: 10,
        classCode: 'IS-CS 211 A',
        status: 'Đã kết thúc',
        enrolledStudents: 26,
        attendedStudents: 25,
        isAiProctored: false,
      },
      {
        id: '3',
        classId: 10,
        classCode: 'IS-CS 211 A',
        status: 'Đang diễn ra',
        enrolledStudents: 26,
        attendedStudents: 19,
        isAiProctored: true,
      },
    ]);

    expect(stats.totalEnrolled).toBe(26);
    expect(stats.uniqueClassCount).toBe(1);
    expect(stats.activeEnrolled).toBe(26);
    expect(stats.activeAttended).toBe(19);
    expect(stats.totalAttended).toBe(68);
  });
});
