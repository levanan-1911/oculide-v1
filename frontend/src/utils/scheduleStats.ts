export interface ScheduleSessionStatsInput {
  id: string;
  classId?: number | null;
  classCode?: string;
  status: 'Đang diễn ra' | 'Sắp diễn ra' | 'Đã kết thúc';
  enrolledStudents: number;
  attendedStudents: number;
  isAiProctored: boolean;
}

export interface RoomStudentSummaryResponse {
  unique_enrolled_students?: number | null;
  unique_classes?: number | null;
}

export interface ComputedScheduleStats {
  total: number;
  active: number;
  upcoming: number;
  completed: number;
  aiEnabled: number;
  totalEnrolled: number;
  totalAttended: number;
  activeEnrolled: number;
  activeAttended: number;
  uniqueClassCount: number;
}

/**
 * Tính số liệu thống kê phòng thi không cộng lặp cùng một lớp học phần qua nhiều phòng.
 */
export function computeScheduleStats(
  sessions: ScheduleSessionStatsInput[],
  serverSummary?: RoomStudentSummaryResponse | null
): ComputedScheduleStats {
  const activeSessions = sessions.filter((s) => s.status === 'Đang diễn ra');
  const active = activeSessions.length;
  const upcoming = sessions.filter((s) => s.status === 'Sắp diễn ra').length;
  const completed = sessions.filter((s) => s.status === 'Đã kết thúc').length;
  const aiEnabled = sessions.filter((s) => s.isAiProctored).length;

  const activeAttended = activeSessions.reduce(
    (sum, session) => sum + Math.max(0, Number(session.attendedStudents) || 0),
    0
  );
  const activeEnrolled = activeSessions.reduce(
    (sum, session) => sum + Math.max(0, Number(session.enrolledStudents) || 0),
    0
  );
  const totalAttended = sessions.reduce(
    (sum, session) => sum + Math.max(0, Number(session.attendedStudents) || 0),
    0
  );

  const classEnrolledMap = new Map<string, number>();
  let standaloneEnrolled = 0;

  for (const session of sessions) {
    const enrolled = Math.max(0, Number(session.enrolledStudents) || 0);
    const attended = Math.max(0, Number(session.attendedStudents) || 0);
    const normalizedClassCode = (session.classCode || '').trim().toLowerCase();
    const hasMeaningfulCode =
      Boolean(normalizedClassCode) &&
      normalizedClassCode !== 'lớp hp' &&
      normalizedClassCode !== 'unassigned';

    if (session.classId != null) {
      const key = `id:${session.classId}`;
      classEnrolledMap.set(key, Math.max(classEnrolledMap.get(key) ?? 0, enrolled));
    } else if (hasMeaningfulCode) {
      const key = `code:${normalizedClassCode}`;
      classEnrolledMap.set(key, Math.max(classEnrolledMap.get(key) ?? 0, enrolled));
    } else {
      standaloneEnrolled += enrolled > 0 ? enrolled : attended;
    }
  }

  const dedupedEnrolledFromSessions =
    Array.from(classEnrolledMap.values()).reduce((sum, count) => sum + count, 0) +
    standaloneEnrolled;

  const hasServerUniqueStudents =
    sessions.length > 0 &&
    serverSummary != null &&
    typeof serverSummary.unique_enrolled_students === 'number' &&
    Number.isFinite(serverSummary.unique_enrolled_students) &&
    serverSummary.unique_enrolled_students >= 0;

  const hasServerUniqueClasses =
    sessions.length > 0 &&
    serverSummary != null &&
    typeof serverSummary.unique_classes === 'number' &&
    Number.isFinite(serverSummary.unique_classes) &&
    serverSummary.unique_classes >= 0;

  const totalEnrolled =
    sessions.length === 0
      ? 0
      : hasServerUniqueStudents
      ? (serverSummary!.unique_enrolled_students as number)
      : dedupedEnrolledFromSessions;

  const uniqueClassCount =
    sessions.length === 0
      ? 0
      : hasServerUniqueClasses
      ? (serverSummary!.unique_classes as number)
      : classEnrolledMap.size;

  return {
    total: sessions.length,
    active,
    upcoming,
    completed,
    aiEnabled,
    totalEnrolled,
    totalAttended,
    activeEnrolled,
    activeAttended,
    uniqueClassCount,
  };
}
