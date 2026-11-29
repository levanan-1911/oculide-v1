import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StudentSubmissionsPage from '@/app/student/submissions/page';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('StudentSubmissionsPage scoring and filtering', () => {
  beforeEach(() => {
    localStorage.setItem('oculide_token', 'stu-token');
    vi.restoreAllMocks();
  });

  it('renders grouped submissions, shows Đạt for 10/10 (100%) and aggregates best score per question', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            submission_id: 2013,
            room_id: 50,
            room_code: 'TEST02',
            room_name: 'bài test 2',
            room_type: 'lab',
            class_id: 5,
            class_code: 'CS 224 AIS',
            class_name: 'K29-CMU-HTTT1',
            course_name: 'CS 224',
            question_id: 1,
            question_title: 'Bài 1: In ra số lớn nhất trong hai số',
            language: 'cpp',
            submitted_at: '2026-11-28T19:56:00',
            status: 'completed',
            total_points: 10.0,
            max_points: 10.0,
            score_percentage: 100.0,
          },
          {
            submission_id: 2012,
            room_id: 50,
            room_code: 'TEST02',
            room_name: 'bài test 2',
            room_type: 'lab',
            class_id: 5,
            class_code: 'CS 224 AIS',
            class_name: 'K29-CMU-HTTT1',
            course_name: 'CS 224',
            question_id: 1,
            question_title: 'Bài 1: In ra số lớn nhất trong hai số',
            language: 'cpp',
            submitted_at: '2026-11-28T19:50:00',
            status: 'completed',
            total_points: 3.33,
            max_points: 10.0,
            score_percentage: 33.3,
          },
          {
            submission_id: 2015,
            room_id: 50,
            room_code: 'TEST02',
            room_name: 'bài test 2',
            room_type: 'lab',
            class_id: 5,
            class_code: 'CS 224 AIS',
            class_name: 'K29-CMU-HTTT1',
            course_name: 'CS 224',
            question_id: 2,
            question_title: 'Bài 2: In ra chữ số chục và chữ số đơn vị',
            language: 'cpp',
            submitted_at: '2026-11-28T19:55:00',
            status: 'completed',
            total_points: 6.67,
            max_points: 10.0,
            score_percentage: 66.7,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(<StudentSubmissionsPage />);

    await waitFor(() => {
      expect(screen.getByText('bài test 2')).toBeInTheDocument();
    });

    // Best per question: Q1=10 + Q2=6.67 = 16.67 / 20 điểm (83%)
    expect(screen.getByText(/16\.67 \/ 20 điểm/)).toBeInTheDocument();
    expect(screen.getByText('10 / 10 điểm')).toBeInTheDocument();
    expect(screen.getByText('6.67 / 10 điểm')).toBeInTheDocument();

    // Filter by search keyword
    const user = userEvent.setup();
    const searchInput = screen.getByLabelText('Tìm kiếm bài nộp');
    await user.type(searchInput, 'chữ số chục');
    expect(screen.getByText('Bài 2: In ra chữ số chục và chữ số đơn vị')).toBeInTheDocument();
    expect(screen.queryByText('Bài 1: In ra số lớn nhất trong hai số')).not.toBeInTheDocument();
  });

  it('uses room_max_points across all exam questions when student only submits 1 of 3 questions', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            submission_id: 3028,
            room_id: 60,
            room_code: 'TEST03',
            room_name: 'buổi test số 3',
            room_type: 'lab',
            room_max_points: 30.0,
            room_total_questions: 3,
            class_id: 5,
            class_code: 'CS 224 AIS',
            class_name: 'K29-CMU-HTTT1',
            course_name: 'CS 224',
            question_id: 1,
            question_title: 'Bài 1: In ra số lớn nhất trong hai số',
            language: 'cpp',
            submitted_at: '2026-11-28T21:27:00',
            status: 'completed',
            total_points: 10.0,
            max_points: 10.0,
            score_percentage: 100.0,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(<StudentSubmissionsPage />);

    await waitFor(() => {
      expect(screen.getByText('buổi test số 3')).toBeInTheDocument();
    });

    // 1 of 3 questions done (10/30 = 33%), NOT 10/10 (100%)
    expect(screen.getByText(/10 \/ 30 điểm/)).toBeInTheDocument();
    expect(screen.getByText('(33%)')).toBeInTheDocument();
    expect(screen.getByText('· 1/3 câu')).toBeInTheDocument();
  });
});
