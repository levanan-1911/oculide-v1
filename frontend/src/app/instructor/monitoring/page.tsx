'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  Video,
  Monitor,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  Clock,
  Send,
  Plus,
  Copy,
  Users,
  Search,
  Filter,
  Eye,
  MessageSquare,
  Sparkles,
  Maximize2,
  FileCode2,
  ToggleLeft,
  ToggleRight,
  Radio,
  Unlock,
  LogOut,
  ChevronDown,
  ArrowLeft,
  Camera,
  CameraOff,
  Bell,
  Settings2,
  ClipboardList,
} from 'lucide-react';
import {
  RoomSession,
  isRoomCurrentlyRunning,
} from '@/components/instructor/classes/types';
import { useMonitoring, ViolationAlert } from '@/components/instructor/monitoring/MonitoringContext';
import ExtendSessionModal from '@/components/instructor/monitoring/ExtendSessionModal';
import SendNotificationModal from '@/components/instructor/monitoring/SendNotificationModal';
import StudentDetailModal, { StudentDetailInfo } from '@/components/instructor/monitoring/StudentDetailModal';
import InstructorRoomChat from '@/components/instructor/monitoring/InstructorRoomChat';
import RoomAttendanceModal from '@/components/instructor/monitoring/RoomAttendanceModal';
import LiveRoomConfigModal, { LiveProctoringConfigState } from '@/components/instructor/monitoring/LiveRoomConfigModal';
import { ensureValidAccessToken, fetchWithAuth } from '@/services/apiClient';
import { buildRoomWebSocketUrl } from '@/utils/websocket';
import { useLiveKitRoom } from '@/hooks/useLiveKitRoom';
import LiveKitVideoFeed from '@/components/livekit/LiveKitVideoFeed';

const INITIAL_CAMERAS: StudentDetailInfo[] = [];

function InstructorMonitoringContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const roomIdParam = searchParams?.get('room');
  const [activeRoomSession, setActiveRoomSession] = useState<RoomSession | null>(null);
  const [realRoomId, setRealRoomId] = useState<number | null>(null);
  const [realStudents, setRealStudents] = useState<(StudentDetailInfo & { userId?: number })[] | null>(null);
  const [activeRooms, setActiveRooms] = useState<any[]>([]);
  const [isLoadingRooms, setIsLoadingRooms] = useState<boolean>(true);
  const [isClassSwitcherOpen, setIsClassSwitcherOpen] = useState<boolean>(false);
  const [selectedRoomNotice, setSelectedRoomNotice] = useState<string | null>(null);
  const [reloadTrigger, setReloadTrigger] = useState<number>(0);
  const hasLoadedRoomRef = useRef<boolean>(false);
  const realStudentsRef = useRef<(StudentDetailInfo & { userId?: number })[] | null>(null);
  const [clockNow, setClockNow] = useState<number>(() => Date.now());

  useEffect(() => {
    realStudentsRef.current = realStudents;
  }, [realStudents]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  const {
    session,
    setSessionType,
    setRequireCamera,
    violations,
    announcements,
    toastNotice,
    clearToastNotice,
    extendSession,
    sendAnnouncement,
    reviewViolation,
    registerWsSender,
  } = useMonitoring();

  // Tải danh sách tất cả các phòng đang hoạt động của Giảng viên để hỗ trợ giám sát nhiều lớp
  useEffect(() => {
    let isCancelled = false;
    const fetchActiveRooms = async () => {
      try {
        const rooms = await fetchWithAuth<any[]>('/api/v1/rooms');
        if (isCancelled) return;
        const running = (rooms || []).filter((room) => isRoomCurrentlyRunning(room));
        setActiveRooms(running);
      } catch (err) {
        console.error('Lỗi khi tải danh sách ca trực:', err);
      } finally {
        if (!isCancelled) setIsLoadingRooms(false);
      }
    };
    fetchActiveRooms();
    const interval = setInterval(fetchActiveRooms, 10000);
    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, []);

  const handleConfirmEndLab = async () => {
    if (!realRoomId) return;
    setIsEndingLab(true);
    try {
      await fetchWithAuth(`/api/v1/rooms/${realRoomId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'da_dong' }),
      });
      setActiveRoomSession((prev: any) => (prev ? { ...prev, status: 'da_dong' } : prev));
      setIsEndLabModalOpen(false);
      router.push('/instructor/classes');
    } catch (err: any) {
      alert(err?.message || 'Không thể kết thúc phòng');
    } finally {
      setIsEndingLab(false);
    }
  };

  // Kết nối LiveKit SFU (Chế độ Subscribe nhận video stream của tất cả sinh viên trong phòng)
  const { connectionState: livekitState, remoteTracks, participantTracks } = useLiveKitRoom({
    roomId: realRoomId,
    mode: 'subscribe',
    enabled: Boolean(realRoomId),
  });

  // Chỉ xác minh và mở phòng đang thực sự diễn ra từ Backend.
  useEffect(() => {
    hasLoadedRoomRef.current = false;
    if (!roomIdParam) {
      setActiveRoomSession(null);
      setRealRoomId(null);
      setRealStudents(null);
      setSelectedRoomNotice(null);
      return;
    }

    if (typeof window === 'undefined') return;
    let isCancelled = false;
    let retryTimer: number | null = null;
    let retryCount = 0;

    const loadRealRoom = async () => {
      try {
        const data = await fetchWithAuth<any>(`/api/v1/rooms/lobby/${encodeURIComponent(roomIdParam)}`);
        if (isCancelled) return;
        if (!data || !isRoomCurrentlyRunning(data)) {
          hasLoadedRoomRef.current = false;
          setActiveRoomSession(null);
          setRealRoomId(null);
          setRealStudents(null);
          setSelectedRoomNotice(
            data
              ? 'Phòng này chưa bắt đầu hoặc đã kết thúc. Chỉ các phiên đang diễn ra mới có thể mở trong module Giám sát.'
              : 'Không tìm thấy thông tin phòng này.'
          );
          return;
        }

        hasLoadedRoomRef.current = true;
        retryCount = 0;
        setSelectedRoomNotice(null);
        setRealRoomId(data.room_id);
        setSessionType(data.room_type === 'exam' ? 'EXAM' : 'LAB');

        const rawAttendees = Array.isArray(data.attendees) ? data.attendees : [];
        const uniqueAttendeesMap = new Map<string, any>();
        for (const a of rawAttendees) {
          const key = a.user_id ? `u:${a.user_id}` : `s:${a.student_id}`;
          const prevEntry = uniqueAttendeesMap.get(key);
          if (!prevEntry || (prevEntry.status === 'absent' && a.status !== 'absent')) {
            uniqueAttendeesMap.set(key, a);
          }
        }
        const mappedAttendees = Array.from(uniqueAttendeesMap.values()).map((a: any) => {
          const isLateFlag =
            a.status === 'late' ||
            a.status === 'pending_late' ||
            (a.status !== 'absent' && Boolean(a.is_late));
          const baseSessionText =
            a.status === 'locked'
              ? 'Đã bị khóa'
              : a.status === 'pending_late'
              ? 'Chờ duyệt vào trễ'
              : isLateFlag && a.status !== 'completed'
              ? 'Điểm danh muộn'
              : a.status === 'waiting'
              ? 'Đang làm bài'
              : a.status === 'completed'
              ? 'Đã nộp bài'
              : 'Vắng mặt';
          return {
            id: String(a.student_id),
            userId: a.user_id,
            name: a.student_name,
            studentClass: data.class_code || 'Lớp học phần',
            status: (a.status === 'completed' ? 'submitted' : a.status === 'locked' ? 'critical' : a.status === 'pending_late' ? 'warning' : 'normal') as 'normal' | 'warning' | 'critical' | 'submitted',
            statusText: baseSessionText,
            sessionStateText: baseSessionText,
            latestAlertText: null as string | null,
            isLate: isLateFlag,
            isLocked: a.status === 'locked',
            isAbsent: a.status === 'absent',
            violationsCount: 0,
            entryTime: a.joined_at ? new Date(a.joined_at).toLocaleTimeString('vi-VN') : 'Chưa vào phòng',
            fps: 0,
            deviceInfo: 'Thiết bị thí sinh',
            trustScore: 100,
            activeApp: 'Oculide Exam IDE',
            currentFile: 'main.cpp',
            passedCases: '0 bài đạt',
            gazeStatus: a.status === 'absent' ? 'Chưa kết nối' : 'Chờ tín hiệu AI',
            faceDetected: 0,
            codeSnippet: '// Đang đồng bộ từ trình soạn thảo của thí sinh...',
            timeline: a.joined_at
              ? [{ time: new Date(a.joined_at).toLocaleTimeString('vi-VN'), text: 'Đã vào phòng thi', type: 'info' as const }]
              : [],
            logs: [],
          };
        });

        const pendingLateFromApi = (data.attendees || [])
          .filter((a: any) => a.status === 'pending_late' && a.user_id)
          .map((a: any) => ({
            studentId: String(a.student_id || a.user_id),
            userId: Number(a.user_id),
            studentName: a.student_name || `SV #${a.user_id}`,
            studentCode: String(a.student_id || a.user_id),
            requestedAt: a.joined_at ? new Date(a.joined_at).toLocaleTimeString('vi-VN') : new Date().toLocaleTimeString('vi-VN'),
          }));
        setPendingLateRequests(pendingLateFromApi);

        setRealStudents((prev) => {
          const prevByUid = new Map((prev || []).map((s) => [s.userId ?? s.id, s]));
          return mappedAttendees.map((m: any) => {
            const old = prevByUid.get(m.userId ?? m.id);
            const liveTelemetry = m.userId ? aiTelemetryByUidRef.current[m.userId] : undefined;
            const liveScore = m.userId ? scoreboardByUidRef.current[m.userId] : undefined;
            const liveTimeline = m.userId ? timelineByUidRef.current[m.userId] : undefined;
            if (!old && !liveTelemetry && !liveScore && !liveTimeline) return m;
            return {
              ...m,
              violationsCount: Math.max(m.violationsCount || 0, old?.violationsCount || 0),
              status: m.isLocked
                ? 'critical'
                : m.status === 'normal' && old?.status === 'warning' && Boolean(old?.latestAlertText)
                ? 'warning'
                : m.status,
              sessionStateText: m.sessionStateText,
              latestAlertText: m.status === 'submitted' ? null : (old?.latestAlertText ?? null),
              statusText: m.isLocked
                ? m.sessionStateText
                : m.status === 'submitted'
                ? m.sessionStateText
                : (old?.latestAlertText || m.sessionStateText),
              gazeStatus: liveTelemetry?.gazeStatus || old?.gazeStatus || m.gazeStatus,
              faceDetected: liveTelemetry ? liveTelemetry.faceDetected : (old?.faceDetected ?? m.faceDetected),
              activeApp: liveTelemetry?.activeApp || old?.activeApp || m.activeApp,
              passedCases: liveScore?.passedText || old?.passedCases || m.passedCases,
              timeline: (liveTimeline && liveTimeline.length > 0)
                ? liveTimeline
                : (old?.timeline && old.timeline.length > 0 ? old.timeline : m.timeline),
            };
          });
        });

        let parsedConfig: any = { requireCamera: false };
        if (data.proctoring_config) {
          try {
            parsedConfig = typeof data.proctoring_config === 'string'
              ? JSON.parse(data.proctoring_config)
              : data.proctoring_config;
          } catch {}
        }
        if (typeof window !== 'undefined') {
          const localSaved = localStorage.getItem(`oculide_room_${data.room_code}_require_cam`);
          const finalCam = localSaved !== null ? localSaved === 'true' : Boolean(parsedConfig?.requireCamera);
          setRequireCamera(finalCam);
        }

        setActiveRoomSession({
          id: data.room_code,
          classId: data.class_code || '',
          className: data.class_name || '',
          password: data.passcode || '',
          type: data.room_type === 'exam' ? 'exam' : 'lab',
          title: data.room_name,
          durationMinutes: data.duration_minutes || 60,
          endTime: data.end_time || undefined,
          status: 'in_progress',
          createdAt: data.created_at,
          proctoringConfig: parsedConfig,
          attendees: [],
        });
      } catch (err: any) {
        if (isCancelled) return;
        const errStatus = typeof err?.status === 'number' ? err.status : undefined;
        if (hasLoadedRoomRef.current && errStatus !== 403 && errStatus !== 404) {
          console.warn('Tạm thời không đồng bộ được trạng thái phòng:', err);
          return;
        }
        if (!hasLoadedRoomRef.current && (errStatus === 429 || !errStatus || errStatus >= 500) && retryCount < 2) {
          retryCount += 1;
          retryTimer = window.setTimeout(loadRealRoom, 1500 * retryCount);
          return;
        }
        hasLoadedRoomRef.current = false;
        setActiveRoomSession(null);
        setRealRoomId(null);
        setRealStudents(null);
        if (errStatus === 429) {
          setSelectedRoomNotice('Hệ thống đang xử lý nhiều yêu cầu. Vui lòng bấm Thử tải lại sau vài giây.');
        } else if (errStatus === 403) {
          setSelectedRoomNotice('Bạn không có quyền truy cập phòng giám sát này.');
        } else {
          setSelectedRoomNotice('Không thể xác minh trạng thái phòng. Vui lòng tải lại hoặc quay về danh sách giám sát.');
        }
      }
    };

    loadRealRoom();
    const interval = window.setInterval(loadRealRoom, 10000);
    return () => {
      isCancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      window.clearInterval(interval);
    };
  }, [roomIdParam, setSessionType, reloadTrigger]);

  // Modals state
  const [isExtendModalOpen, setIsExtendModalOpen] = useState(false);
  const [isEndLabModalOpen, setIsEndLabModalOpen] = useState(false);
  const [isEndingLab, setIsEndingLab] = useState(false);
  const [isSendNoticeModalOpen, setIsSendNoticeModalOpen] = useState(false);
  const [isAttendanceModalOpen, setIsAttendanceModalOpen] = useState(false);
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [targetedStudent, setTargetedStudent] = useState<{ id: string; name: string } | null>(null);
  const [pendingLateRequests, setPendingLateRequests] = useState<Array<{
    studentId: string;
    userId: number;
    studentName: string;
    studentCode: string;
    requestedAt: string;
  }>>([]);

  // State Giám sát chi tiết / Phóng to sinh viên (Màn hình + Webcam)
  const [focusedStudent, setFocusedStudent] = useState<StudentDetailInfo | null>(null);

  const wsRef = useRef<WebSocket | null>(null);

  // Filters & Search: Mặc định là 'active' (chỉ hiển thị sinh viên đang làm bài; sinh viên nộp bài xong sẽ ẩn khỏi lưới)
  const [statusFilter, setStatusFilter] = useState<'active' | 'warning' | 'submitted' | 'all'>('active');
  const [sortOrder, setSortOrder] = useState<'stream' | 'violations_desc'>('stream');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSideTab, setActiveSideTab] = useState<'violations' | 'announcements' | 'chat'>('violations');
  const [realViolations, setRealViolations] = useState<ViolationAlert[] | null>(null);
  const [previewEvidenceViolation, setPreviewEvidenceViolation] = useState<ViolationAlert | null>(null);
  const [evidenceImgError, setEvidenceImgError] = useState<boolean>(false);
  const [unlockNotice, setUnlockNotice] = useState<string | null>(null);

  useEffect(() => {
    setEvidenceImgError(false);
  }, [previewEvidenceViolation?.id]);
  const [unlockRequests, setUnlockRequests] = useState<Array<{
    request_id: number;
    student_id: number;
    student_name?: string;
    student_code?: string;
    issue_type?: string;
    message: string;
    created_at?: string;
  }>>([]);
  const [cameraExemptRequests, setCameraExemptRequests] = useState<Array<{
    request_id: number;
    student_id: number;
    student_name?: string;
    student_code?: string;
    issue_type?: string;
    message: string;
    created_at?: string;
  }>>([]);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const GRID_PAGE_SIZE = 9;
  const aiTelemetryByUidRef = useRef<Record<number, { gazeStatus: string; faceDetected: number; activeApp: string }>>({});
  const scoreboardByUidRef = useRef<Record<number, { passedText: string; summaryText: string; lastTime?: string }>>({});
  const timelineByUidRef = useRef<Record<number, StudentDetailInfo['timeline']>>({});
  const seenUnlockReqIdsRef = useRef<Set<number>>(new Set());
  const syncTriggerRef = useRef<(() => Promise<void>) | null>(null);
  const chatRoomCode = activeRoomSession?.id || roomIdParam || session.roomCode;

  useEffect(() => {
    if (!realRoomId) {
      setRealViolations(null);
      setUnlockRequests([]);
      setCameraExemptRequests([]);
      aiTelemetryByUidRef.current = {};
      scoreboardByUidRef.current = {};
      timelineByUidRef.current = {};
      seenUnlockReqIdsRef.current = new Set();
      return;
    }
    let cancelled = false;
    let ws: WebSocket | null = null;
    let pollTimer: number | null = null;
    let reconnectTimer: number | null = null;

    const violationNameMap: Record<string, string> = {
      phone_detected: 'Phát hiện điện thoại',
      looking_away: 'Quay đầu / Cúi mặt rời màn hình',
      camera_blocked: 'Che hoặc tắt camera',
      no_face_detected: 'Không thấy khuôn mặt',
      multiple_faces: 'Nhiều khuôn mặt',
      face_mismatch: 'Khuôn mặt không khớp (Nghi vấn thi hộ)',
      tab_switch: 'Chuyển tab / Cửa sổ khác',
      fullscreen_exit: 'Thoát toàn màn hình',
      copy_paste: 'Dán mã nguồn (Paste)',
      suspicious_object: 'Vật thể / Màn hình khả nghi',
    };

    const syncViolationsAndSupport = async () => {
      try {
        const [vioRows, allSupRows, scoreboardRows] = await Promise.all([
          fetchWithAuth<Array<{
            violation_id: number;
            student_id: number;
            student_name?: string;
            student_code?: string;
            violation_type: string;
            severity: string;
            description?: string | null;
            detected_at: string;
            snapshot_url?: string | null;
            review_status: 'pending' | 'confirmed' | 'rejected';
          }>>(`/api/v1/violations/room/${realRoomId}`),
          fetchWithAuth<Array<{
            request_id: number;
            student_id: number;
            student_name?: string;
            student_code?: string;
            issue_type?: string;
            message: string;
            status: string;
            created_at?: string;
          }>>(`/api/v1/support/room/${realRoomId}`).catch(() => []),
          fetchWithAuth<Array<{
            student_id: number;
            solved_questions?: number;
            total_questions?: number;
            total_submissions?: number;
            score_scale_10?: number;
            last_submission_time?: string | null;
          }>>(`/api/v1/rooms/${realRoomId}/scoreboard`).catch(() => []),
        ]);

        if (cancelled) return;

        // 1. Tổng hợp bảng điểm / tiến độ làm bài thực tế
        if (Array.isArray(scoreboardRows)) {
          const nextSb: Record<number, { passedText: string; summaryText: string; lastTime?: string }> = {};
          for (const row of scoreboardRows) {
            const uid = Number(row.student_id);
            if (!uid) continue;
            const solved = Number(row.solved_questions ?? 0);
            const totalQuestions = Number(row.total_questions ?? 0);
            const totalSubs = Number(row.total_submissions ?? 0);
            const scale10 = Number(row.score_scale_10 ?? 0).toFixed(1);
            const passedText =
              totalSubs > 0
                ? totalQuestions > 0
                  ? `${solved}/${totalQuestions} câu · ${scale10}đ (${totalSubs} lần)`
                  : `${solved} câu · ${scale10}đ (${totalSubs} lần)`
                : totalQuestions > 0
                ? `0/${totalQuestions} câu đạt`
                : '0 bài đạt';
            nextSb[uid] = {
              passedText,
              summaryText: `Đã nộp ${totalSubs} lần · Đạt ${solved}${totalQuestions > 0 ? `/${totalQuestions}` : ''} câu (${scale10}/10đ)`,
              lastTime: row.last_submission_time
                ? new Date(row.last_submission_time).toLocaleTimeString('vi-VN')
                : undefined,
            };
          }
          scoreboardByUidRef.current = nextSb;
        }

        // 2. Phân loại & dựng dòng thời gian từ Yêu cầu hỗ trợ / Mở khóa / Miễn Camera
        const isCameraReq = (r: { issue_type?: string; message?: string }) =>
          r.issue_type === 'technical' ||
          String(r.message || '').toLowerCase().includes('camera') ||
          String(r.message || '').toLowerCase().includes('miễn cam');

        const openSupportRows = Array.isArray(allSupRows)
          ? allSupRows.filter((r) => String(r.status || '').toLowerCase() === 'open')
          : [];
        const openCamReqs = openSupportRows.filter(isCameraReq);
        const openUnlockReqs = openSupportRows.filter((r) => !isCameraReq(r));
        setCameraExemptRequests(openCamReqs);
        setUnlockRequests(openUnlockReqs);

        const newlyArrivedUnlocks = openUnlockReqs.filter((r) => !seenUnlockReqIdsRef.current.has(r.request_id));
        if (newlyArrivedUnlocks.length > 0) {
          for (const r of newlyArrivedUnlocks) {
            seenUnlockReqIdsRef.current.add(r.request_id);
          }
          const latest = newlyArrivedUnlocks[0];
          setUnlockNotice(`${latest.student_name || `Sinh viên #${latest.student_id}`} vừa gửi yêu cầu mở khóa bài thi!`);
        }

        const timelineEventsByUid = new Map<number, Array<{ ts: number; time: string; text: string; type: 'info' | 'warning' | 'critical' | 'code' }>>();
        const pushTimelineEvt = (
          uid: number,
          ts: number,
          time: string,
          text: string,
          type: 'info' | 'warning' | 'critical' | 'code'
        ) => {
          const list = timelineEventsByUid.get(uid) || [];
          list.push({ ts, time, text, type });
          timelineEventsByUid.set(uid, list);
        };

        if (Array.isArray(allSupRows)) {
          for (const req of allSupRows) {
            const uid = Number(req.student_id);
            if (!uid) continue;
            const ts = req.created_at ? Date.parse(req.created_at) || 0 : 0;
            const timeStr = req.created_at ? new Date(req.created_at).toLocaleTimeString('vi-VN') : '--:--';
            const st = String(req.status || '').toLowerCase();
            const statusTag = st === 'resolved' ? 'Đã duyệt' : st === 'rejected' ? 'Từ chối' : 'Đang chờ';
            const camReq = isCameraReq(req);
            pushTimelineEvt(
              uid,
              ts,
              timeStr,
              `${camReq ? 'Xin miễn Camera' : 'Yêu cầu mở khóa'} [${statusTag}]: ${req.message}`,
              camReq ? 'warning' : 'critical'
            );
          }
        }

        // 3. Tổng hợp vi phạm thực tế (bỏ qua mức low & rejected khỏi bộ đếm cảnh báo) và ghép timeline
        const countsByStudent = new Map<number, number>();
        const latestLabelByStudent = new Map<number, string>();
        if (Array.isArray(vioRows)) {
          const mapped: ViolationAlert[] = [];
          for (const v of vioRows) {
            const label = violationNameMap[v.violation_type] || v.violation_type;
            const isLowSeverity = String(v.severity || '').toLowerCase() === 'low';
            const ts = v.detected_at ? Date.parse(v.detected_at) || 0 : 0;
            const timeStr = v.detected_at ? new Date(v.detected_at).toLocaleTimeString('vi-VN') : '--:--';

            if (isLowSeverity) {
              if (v.snapshot_url) {
                pushTimelineEvt(
                  v.student_id,
                  ts,
                  timeStr,
                  `[Bằng chứng] ${v.description || label}`,
                  'info'
                );
              }
              continue;
            }

            if (v.review_status !== 'rejected') {
              countsByStudent.set(v.student_id, (countsByStudent.get(v.student_id) || 0) + 1);
              if (!latestLabelByStudent.has(v.student_id)) {
                latestLabelByStudent.set(v.student_id, label);
              }
            }
            const reviewTag =
              v.review_status === 'confirmed'
                ? ' [Đã lập BB]'
                : v.review_status === 'rejected'
                ? ' [Đã bỏ qua]'
                : '';
            pushTimelineEvt(
              v.student_id,
              ts,
              timeStr,
              `${label}${reviewTag}: ${v.description || label}`,
              v.severity === 'critical' || v.severity === 'high' ? 'critical' : 'warning'
            );
            mapped.push({
              id: String(v.violation_id),
              studentId: v.student_code || String(v.student_id),
              studentName: v.student_name || `Sinh viên #${v.student_id}`,
              classCode: activeRoomSession?.classId || '',
              roomCode: chatRoomCode,
              type: label,
              severity: (v.severity === 'critical' ? 'critical' : v.severity === 'high' ? 'high' : 'medium'),
              timestamp: timeStr,
              description: v.description || label,
              status: v.review_status === 'confirmed' ? 'recorded' : v.review_status === 'rejected' ? 'dismissed' : 'pending',
              snapshotUrl: v.snapshot_url || null,
            });
          }
          setRealViolations(mapped);
        }

        const openUnlockUids = new Set(openUnlockReqs.map((r) => Number(r.student_id)));
        const nextTimelineMap: Record<number, StudentDetailInfo['timeline']> = {};
        setRealStudents((prev) =>
          prev
            ? prev.map((s) => {
                const uid = s.userId;
                if (!uid) return s;
                const cnt = countsByStudent.get(uid) || 0;
                const latestLbl = latestLabelByStudent.get(uid);
                const sb = scoreboardByUidRef.current[uid];
                const rawEvents = [...(timelineEventsByUid.get(uid) || [])];
                if (sb && sb.lastTime) {
                  rawEvents.push({
                    ts: 1,
                    time: sb.lastTime,
                    text: sb.summaryText,
                    type: 'code',
                  });
                }
                if (s.entryTime && s.entryTime !== 'Chưa vào phòng') {
                  rawEvents.push({
                    ts: 0,
                    time: s.entryTime,
                    text: s.isLate ? 'Vào phòng thi (Điểm danh muộn)' : 'Đã vào phòng thi',
                    type: 'info',
                  });
                }
                rawEvents.sort((a, b) => b.ts - a.ts);
                const finalTimeline = rawEvents.map(({ time, text, type }) => ({ time, text, type }));
                nextTimelineMap[uid] = finalTimeline;

                const hasOpenUnlock = openUnlockUids.has(uid);
                const nextLocked = hasOpenUnlock ? true : s.isLocked;
                const nextStatus: StudentDetailInfo['status'] = nextLocked
                  ? 'critical'
                  : s.status === 'submitted'
                  ? 'submitted'
                  : cnt > 0
                  ? 'warning'
                  : 'normal';
                const nextSessionState = hasOpenUnlock
                  ? 'Yêu cầu mở khóa'
                  : nextLocked
                  ? 'Đã bị khóa'
                  : s.status === 'submitted'
                  ? 'Đã nộp bài'
                  : s.sessionStateText && !s.sessionStateText.startsWith('Cảnh báo:')
                  ? s.sessionStateText
                  : s.isAbsent
                  ? 'Vắng mặt'
                  : s.isLate
                  ? 'Điểm danh muộn'
                  : 'Đang làm bài';
                const nextAlertText = cnt > 0 && latestLbl ? `Cảnh báo: ${latestLbl}` : null;
                const nextStatusText =
                  hasOpenUnlock || nextLocked || s.status === 'submitted'
                    ? nextSessionState
                    : nextAlertText || nextSessionState;

                return {
                  ...s,
                  isLocked: nextLocked,
                  violationsCount: cnt,
                  status: nextStatus,
                  statusText: nextStatusText,
                  sessionStateText: nextSessionState,
                  latestAlertText: nextAlertText,
                  passedCases: sb?.passedText || s.passedCases,
                  timeline: finalTimeline,
                };
              })
            : prev,
        );
        timelineByUidRef.current = { ...timelineByUidRef.current, ...nextTimelineMap };
      } catch {
        // Giữ fallback context nếu chưa tải được
      }
    };
    syncTriggerRef.current = syncViolationsAndSupport;

    async function loadViolationsAndWs() {
      await syncViolationsAndSupport();
      if (!cancelled) {
        pollTimer = window.setInterval(syncViolationsAndSupport, 8000);
      }

      try {
        const me = await fetchWithAuth<{ user_id: number }>('/api/v1/auth/me');
        const initialToken = await ensureValidAccessToken(60_000);
        if (cancelled || !me?.user_id || !initialToken || typeof window === 'undefined') return;

        const connectInstructorWs = async () => {
          if (cancelled) return;
          const freshToken = (await ensureValidAccessToken(60_000)) || initialToken;
          if (cancelled || !freshToken) return;
          const wsUrl = buildRoomWebSocketUrl(realRoomId, `proctor_${me.user_id}`, freshToken);
          ws = new WebSocket(wsUrl);
          wsRef.current = ws;
          // Không đăng ký wsSenderRef để tránh gửi trùng 2 lần (handleSendNotice đã gửi trực tiếp qua wsRef.current)
          registerWsSender?.(null);

          let pingTimer: ReturnType<typeof setInterval> | null = null;
          ws.onopen = () => {
            pingTimer = setInterval(() => {
              if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'ping', timestamp: Date.now() }));
              }
            }, 25000);
          };
          ws.onclose = () => {
            if (pingTimer) clearInterval(pingTimer);
            if (!cancelled) {
              reconnectTimer = window.setTimeout(() => {
                void connectInstructorWs();
              }, 3000);
            }
          };
          ws.onmessage = (event) => {
            try {
              const msg = JSON.parse(event.data);
              if (msg.type === 'snapshot_update' && msg.student_id) {
                const uid = Number(msg.student_id);
                const faceCnt = typeof msg.face_count === 'number' ? msg.face_count : 0;
                let gazeLabel = 'Tập trung màn hình';
                if (msg.camera_status === 'off') gazeLabel = 'Camera tắt';
                else if (msg.camera_status === 'covered') gazeLabel = 'Camera bị che';
                else if (faceCnt === 0) gazeLabel = 'Không thấy khuôn mặt';
                else if (faceCnt > 1) gazeLabel = `Phát hiện ${faceCnt} khuôn mặt`;
                else if (msg.looking_at_screen === false) gazeLabel = 'Quay đầu / Lệch hướng';

                const prevTel = aiTelemetryByUidRef.current[uid];
                aiTelemetryByUidRef.current[uid] = {
                  gazeStatus: gazeLabel,
                  faceDetected: faceCnt,
                  activeApp: prevTel?.activeApp || 'Oculide Exam IDE',
                };
                setRealStudents((prev) =>
                  prev
                    ? prev.map((s) =>
                        s.userId === uid
                          ? { ...s, gazeStatus: gazeLabel, faceDetected: faceCnt }
                          : s
                      )
                    : prev
                );
              } else if (msg.type === 'violation_alert') {
                const v = msg.violation || msg;
                const rawSeverity = String(v.severity || msg.severity || 'medium').toLowerCase();
                if (rawSeverity === 'low') {
                  return;
                }
                const vType = v.violation_type || msg.violation_type || 'ai_alert';
                const vStudentId = Number(v.student_id ?? msg.student_id);
                const matchedStu = realStudentsRef.current?.find((s) => s.userId === vStudentId);
                const vLabel = violationNameMap[vType] || vType;
                const alertId = String(v.violation_id || msg.violation_id || Date.now());
                const timeStr = v.detected_at ? new Date(v.detected_at).toLocaleTimeString('vi-VN') : new Date().toLocaleTimeString('vi-VN');
                const descStr = v.description || msg.description || vLabel;
                const newAlert: ViolationAlert = {
                  id: alertId,
                  studentId: matchedStu?.id || String(v.student_code || msg.student_code || vStudentId),
                  studentName: v.student_name || matchedStu?.name || `Sinh viên #${vStudentId}`,
                  classCode: activeRoomSession?.classId || '',
                  roomCode: chatRoomCode,
                  type: vLabel,
                  severity: (rawSeverity === 'critical' ? 'critical' : rawSeverity === 'high' ? 'high' : 'medium'),
                  timestamp: timeStr,
                  description: descStr,
                  status: 'pending',
                  snapshotUrl: v.snapshot_url || msg.snapshot_url || null,
                };
                setRealViolations((prev) => {
                  const list = prev || [];
                  if (list.some((item) => item.id === alertId)) return list;
                  return [newAlert, ...list];
                });
                setUnlockNotice(`Cảnh báo AI (${newAlert.studentName}): ${vLabel}`);
                setTimeout(() => setUnlockNotice(null), 4500);
                const nextEvt = {
                  time: timeStr,
                  text: `${vLabel}: ${descStr}`,
                  type: (newAlert.severity === 'critical' || newAlert.severity === 'high' ? 'critical' : 'warning') as 'critical' | 'warning',
                };
                if (vType === 'tab_switch' || vType === 'fullscreen_exit') {
                  const prevTel = aiTelemetryByUidRef.current[vStudentId];
                  aiTelemetryByUidRef.current[vStudentId] = {
                    gazeStatus: prevTel?.gazeStatus || 'Chờ tín hiệu AI',
                    faceDetected: prevTel?.faceDetected ?? 0,
                    activeApp: vType === 'tab_switch' ? 'Rời cửa sổ trình duyệt' : 'Thoát Fullscreen',
                  };
                }
                const lockNow = Boolean(msg.session_locked);
                setRealStudents((prev) =>
                  prev
                    ? prev.map((s) => {
                        if (s.userId !== vStudentId) return s;
                        const mergedTimeline = [nextEvt, ...(s.timeline || [])];
                        timelineByUidRef.current[vStudentId] = mergedTimeline;
                        const locked = s.isLocked || lockNow;
                        return {
                          ...s,
                          isLocked: locked,
                          status: locked ? 'critical' : 'warning',
                          sessionStateText: locked
                            ? 'Đã bị khóa'
                            : s.sessionStateText && !s.sessionStateText.startsWith('Cảnh báo:')
                            ? s.sessionStateText
                            : s.isLate
                            ? 'Điểm danh muộn'
                            : 'Đang làm bài',
                          latestAlertText: `Cảnh báo: ${vLabel}`,
                          statusText: locked ? 'Đã bị khóa' : `Cảnh báo: ${vLabel}`,
                          violationsCount: (s.violationsCount || 0) + 1,
                          activeApp:
                            vType === 'tab_switch'
                              ? 'Rời cửa sổ trình duyệt'
                              : vType === 'fullscreen_exit'
                              ? 'Thoát Fullscreen'
                              : vType === 'face_mismatch'
                              ? lockNow
                                ? 'Sai khuôn mặt (Đã khóa)'
                                : 'Sai khuôn mặt (Cảnh báo)'
                              : s.activeApp,
                          timeline: mergedTimeline,
                        };
                      })
                    : prev,
                );
                if (lockNow) {
                  setUnlockNotice(
                    `Cảnh báo khẩn: Đã tự động tạm khóa bài thi của SV #${vStudentId} (${vLabel})!`
                  );
                }
              } else if (msg.type === 'session_locked' && msg.student_id) {
                const lockedUid = Number(msg.student_id);
                const lockText = String(msg.reason || 'Bài thi đã bị tạm khóa tự động do vi phạm quy chế.');
                const lockEvt = {
                  time: new Date().toLocaleTimeString('vi-VN'),
                  text: `Tạm khóa tự động: ${lockText}`,
                  type: 'critical' as const,
                };
                setRealStudents((prev) =>
                  prev
                    ? prev.map((s) => {
                        if (s.userId !== lockedUid) return s;
                        const mergedTimeline = [lockEvt, ...(s.timeline || [])];
                        timelineByUidRef.current[lockedUid] = mergedTimeline;
                        return {
                          ...s,
                          isLocked: true,
                          status: 'critical',
                          sessionStateText: 'Đã bị khóa',
                          statusText: 'Đã bị khóa',
                          latestAlertText: `Tạm khóa: ${lockText}`,
                          timeline: mergedTimeline,
                        };
                      })
                    : prev,
                );
                setUnlockNotice(`Bài thi của SV #${lockedUid} đã bị tạm khóa tự động!`);
              } else if (msg.type === 'support_request_alert' && msg.data) {
                const req = msg.data;
                const reqUid = Number(req.student_id);
                const reqTime = req.created_at
                  ? new Date(req.created_at).toLocaleTimeString('vi-VN')
                  : new Date().toLocaleTimeString('vi-VN');
                const isCameraReq = isCameraReqFn(req);
                if (req.request_id) {
                  seenUnlockReqIdsRef.current.add(Number(req.request_id));
                }
                if (isCameraReq) {
                  setCameraExemptRequests((prev) => {
                    if (prev.some((item) => item.request_id === req.request_id)) return prev;
                    return [req, ...prev];
                  });
                  setActiveSideTab('violations');
                  setUnlockNotice(`${req.student_name || `Sinh viên #${req.student_id}`} vừa gửi yêu cầu miễn Camera!`);
                } else {
                  setUnlockRequests((prev) => {
                    if (prev.some((item) => item.request_id === req.request_id)) return prev;
                    return [req, ...prev];
                  });
                  const reqEvt = {
                    time: reqTime,
                    text: `Yêu cầu mở khóa [Đang chờ]: ${req.message}`,
                    type: 'critical' as const,
                  };
                  setRealStudents((prev) =>
                    prev
                      ? prev.map((s) => {
                          if (s.userId !== reqUid) return s;
                          const mergedTimeline = [reqEvt, ...(s.timeline || [])];
                          timelineByUidRef.current[reqUid] = mergedTimeline;
                          return {
                            ...s,
                            isLocked: true,
                            status: 'critical',
                            sessionStateText: 'Yêu cầu mở khóa',
                            statusText: 'Yêu cầu mở khóa',
                            timeline: mergedTimeline,
                          };
                        })
                      : prev,
                  );
                  setActiveSideTab('violations');
                  setUnlockNotice(`${req.student_name || `Sinh viên #${req.student_id}`} vừa gửi yêu cầu mở khóa bài thi!`);
                }
              } else if (msg.type === 'student_unlocked' && msg.student_id) {
                const unlockedUid = Number(msg.student_id);
                setRealStudents((prev) =>
                  prev
                    ? prev.map((s) => {
                        if (s.userId !== unlockedUid) return s;
                        const keepLate = Boolean(s.isLate) || Boolean(msg.is_late) || String(msg.status || '').toLowerCase() === 'late';
                        const nextText = keepLate ? 'Điểm danh muộn' : 'Đang làm bài';
                        return {
                          ...s,
                          isLocked: false,
                          isLate: keepLate,
                          status: 'normal',
                          sessionStateText: nextText,
                          latestAlertText: null,
                          statusText: nextText,
                        };
                      })
                    : prev,
                );
                setUnlockRequests((prev) => prev.filter((r) => Number(r.student_id) !== unlockedUid));
              } else if (msg.type === 'late_entry_request' && msg.student_id) {
                const uid = Number(msg.student_id);
                const lateItem = {
                  studentId: String(msg.student_code || uid),
                  userId: uid,
                  studentName: msg.student_name || `Sinh viên #${uid}`,
                  studentCode: String(msg.student_code || uid),
                  requestedAt: msg.requested_at
                    ? new Date(msg.requested_at).toLocaleTimeString('vi-VN')
                    : new Date().toLocaleTimeString('vi-VN'),
                };
                setPendingLateRequests((prev) => {
                  if (prev.some((x) => x.userId === uid)) return prev;
                  return [lateItem, ...prev];
                });
                setRealStudents((prev) =>
                  prev
                    ? prev.map((s) =>
                        s.userId === uid
                          ? {
                              ...s,
                              isLate: true,
                              isAbsent: false,
                              status: s.isLocked ? 'critical' : 'warning',
                              sessionStateText: 'Chờ duyệt vào trễ',
                              statusText: 'Chờ duyệt vào trễ',
                            }
                          : s,
                      )
                    : prev,
                );
                setActiveSideTab('violations');
                setUnlockNotice(`Sinh viên ${lateItem.studentName} vào phòng trễ và đang chờ duyệt!`);
                setTimeout(() => setUnlockNotice(null), 5000);
              } else if (msg.type === 'late_entry_resolved' && msg.student_id) {
                const uid = Number(msg.student_id);
                const resolvedStatus = String(msg.status || '').toLowerCase();
                const isApproved = msg.action === 'approve' || resolvedStatus === 'late';
                setPendingLateRequests((prev) => prev.filter((x) => x.userId !== uid));
                setRealStudents((prev) =>
                  prev
                    ? prev.map((s) =>
                        s.userId === uid
                          ? {
                              ...s,
                              isLate: isApproved,
                              isAbsent: !isApproved,
                              status: 'normal',
                              sessionStateText: isApproved ? 'Điểm danh muộn' : 'Vắng mặt',
                              statusText: isApproved ? 'Điểm danh muộn' : 'Vắng mặt',
                            }
                          : s,
                      )
                    : prev,
                );
                setReloadTrigger((n) => n + 1);
              } else if (msg.type === 'room_config_update' && msg.proctoringConfig) {
                setActiveRoomSession((prev) =>
                  prev ? { ...prev, proctoringConfig: msg.proctoringConfig } : prev
                );
                if (typeof msg.proctoringConfig.requireCamera === 'boolean') {
                  setRequireCamera(msg.proctoringConfig.requireCamera);
                }
              } else if (msg.type === 'room_extended') {
                setActiveRoomSession((prev) =>
                  prev
                    ? {
                        ...prev,
                        durationMinutes:
                          typeof msg.duration_minutes === 'number'
                            ? msg.duration_minutes
                            : prev.durationMinutes + Number(msg.extend_minutes || 0),
                        endTime: msg.end_time || prev.endTime,
                      }
                    : prev
                );
                setClockNow(Date.now());
              } else if (msg.type === 'error' && msg.message) {
                setUnlockNotice(String(msg.message));
                setTimeout(() => setUnlockNotice(null), 5000);
              }
            } catch {
              // ignore
            }
          };
        };

        const isCameraReqFn = (r: { issue_type?: string; message?: string }) =>
          r.issue_type === 'technical' ||
          String(r.message || '').toLowerCase().includes('camera') ||
          String(r.message || '').toLowerCase().includes('miễn cam');
        connectInstructorWs();
      } catch {
        // ignore WS error
      }
    }

    loadViolationsAndWs();
    return () => {
      cancelled = true;
      syncTriggerRef.current = null;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      registerWsSender?.(null);
      if (ws && ws.readyState === WebSocket.OPEN) ws.close();
      if (wsRef.current) {
        if (wsRef.current.readyState === WebSocket.OPEN) wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [realRoomId, activeRoomSession?.classId, chatRoomCode]);

  const handleUnlockStudent = async (student: StudentDetailInfo) => {
    const targetUserId = student.userId ?? (Number.isInteger(Number(student.id)) ? Number(student.id) : null);
    if (!realRoomId || !targetUserId) return;
    try {
      await fetchWithAuth(`/api/v1/sessions/room/${realRoomId}/unlock/${targetUserId}`, {
        method: 'POST',
      });
      setRealStudents((prev) =>
        prev
          ? prev.map((s) => {
              if (s.userId !== targetUserId) return s;
              const nextText = s.isLate ? 'Điểm danh muộn' : 'Đang làm bài';
              return {
                ...s,
                isLocked: false,
                status: 'normal',
                sessionStateText: nextText,
                latestAlertText: null,
                statusText: nextText,
              };
            })
          : prev,
      );
      const matchingReqs = unlockRequests.filter((r) => Number(r.student_id) === Number(targetUserId));
      if (matchingReqs.length > 0) {
        setUnlockRequests((prev) => prev.filter((r) => Number(r.student_id) !== Number(targetUserId)));
        await Promise.allSettled(
          matchingReqs.map((r) =>
            fetchWithAuth(`/api/v1/support/${r.request_id}/status`, {
              method: 'PATCH',
              body: JSON.stringify({ status: 'resolved' }),
            })
          )
        );
      }
      setUnlockNotice(`Đã gửi lệnh mở khóa bài thi cho ${student.name}.`);
      setTimeout(() => setUnlockNotice(null), 3500);
    } catch {
      setUnlockNotice(`Không thể gửi lệnh mở khóa cho ${student.name}.`);
      setTimeout(() => setUnlockNotice(null), 3500);
    }
  };

  const handleReviewViolation = (id: string, action: 'warn' | 'record' | 'dismiss') => {
    if (realViolations !== null && /^\d+$/.test(id)) {
      const reviewStatus = action === 'record' ? 'confirmed' : action === 'dismiss' ? 'rejected' : null;
      if (reviewStatus) {
        fetchWithAuth(`/api/v1/violations/${id}/review`, {
          method: 'PATCH',
          body: JSON.stringify({ review_status: reviewStatus }),
        }).catch(() => {});
      }
      setRealViolations((prev) =>
        prev
          ? prev.map((v) =>
              v.id === id
                ? { ...v, status: action === 'record' ? 'recorded' : action === 'dismiss' ? 'dismissed' : 'warned' }
                : v,
            )
          : prev,
      );
      return;
    }
    reviewViolation(id, action);
  };

  const displayViolations = realViolations ?? violations;

  const handleOpenIndividualNotice = (studentId: string, studentName: string) => {
    setTargetedStudent({ id: studentId, name: studentName });
    setIsSendNoticeModalOpen(true);
  };

  // Gia hạn thời gian phòng (cập nhật DB + push WS thời gian thực cho sinh viên)
  const handleExtendRoom = async (minutes: number, reason: string, notify: boolean) => {
    const targetRoomId =
      realRoomId ?? (session.id && !isNaN(Number(session.id)) ? Number(session.id) : null);
    if (!targetRoomId) {
      extendSession(minutes, reason, notify);
      return;
    }
    try {
      const updated = await fetchWithAuth<{
        duration_minutes?: number;
        end_time?: string;
      }>(`/api/v1/rooms/${targetRoomId}/extend`, {
        method: 'POST',
        body: JSON.stringify({
          extend_minutes: minutes,
          reason,
          notify,
        }),
      });
      setActiveRoomSession((prev) =>
        prev
          ? {
              ...prev,
              durationMinutes: updated?.duration_minutes ?? prev.durationMinutes + minutes,
              endTime: updated?.end_time ?? prev.endTime,
            }
          : prev
      );
      setClockNow(Date.now());
      extendSession(minutes, reason, notify);
    } catch (err: any) {
      setUnlockNotice(err?.message || 'Không thể gia hạn thời gian phòng thi.');
      setTimeout(() => setUnlockNotice(null), 4500);
    }
  };

  // Gửi thông báo trực tiếp qua WebSocket tới toàn bộ sinh viên trong phòng hoặc sinh viên chỉ định
  const handleSendNotice = (
    targetType: 'all' | 'group' | 'individual',
    targetLabel: string,
    message: string,
    type: 'info' | 'warning' | 'time' | 'urgent',
    studentId?: string
  ) => {
    const normalizedTarget = String(studentId || '').trim().toLowerCase();
    const targetStudent = normalizedTarget
      ? realStudents?.find(
          (s) =>
            String(s.id).trim().toLowerCase() === normalizedTarget ||
            (s.userId !== undefined && String(s.userId) === normalizedTarget)
        )
      : undefined;

    if (targetType === 'individual' && realStudents && !targetStudent) {
      setUnlockNotice(
        `Mã số sinh viên "${studentId || ''}" không hợp lệ hoặc không thuộc phòng thi này.`
      );
      setTimeout(() => setUnlockNotice(null), 4500);
      return;
    }

    if (realRoomId && (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN)) {
      setUnlockNotice('Kết nối WebSocket phòng thi chưa sẵn sàng. Vui lòng thử lại sau vài giây.');
      setTimeout(() => setUnlockNotice(null), 4500);
      return;
    }

    sendAnnouncement(targetType, targetLabel, message, type, targetStudent?.id || studentId);
    const targetUserId = targetStudent?.userId
      ? String(targetStudent.userId)
      : studentId && !isNaN(Number(studentId))
      ? studentId
      : undefined;
    const finalStudentId = targetStudent?.id || studentId;

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'announcement',
          target_type: targetType,
          target_id: finalStudentId,
          target_user_id: targetUserId,
          target_label: targetLabel,
          message: message,
          notice_type: type,
          instructor_name: activeRoomSession?.title || 'Giảng viên',
          timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        })
      );
    }
  };

  // Giữ cấu hình Yêu cầu Webcam cố định không bị reset
  const handleToggleRequireCamera = async (checked: boolean) => {
    setRequireCamera(checked);
    if (activeRoomSession?.id) {
      localStorage.setItem(`oculide_room_${activeRoomSession.id}_require_cam`, String(checked));
    }
    if (realRoomId) {
      try {
        const res = await fetchWithAuth<{ proctoring_config?: any }>(
          `/api/v1/rooms/${realRoomId}/proctoring-config`,
          {
            method: 'PATCH',
            body: JSON.stringify({ requireCamera: checked }),
          }
        );
        if (res?.proctoring_config) {
          setActiveRoomSession((prev) =>
            prev ? { ...prev, proctoringConfig: res.proctoring_config } : prev
          );
        }
      } catch {
        // ignore
      }
    }
  };

  const handleSaveLiveRoomConfig = async (nextConfig: LiveProctoringConfigState) => {
    if (!realRoomId) return;
    setIsSavingConfig(true);
    try {
      const payloadToSave = {
        ...nextConfig,
        maxViolationsAllowed:
          nextConfig.autoLock === false
            ? 999
            : nextConfig.maxTabSwitches && nextConfig.maxTabSwitches < 999
            ? nextConfig.maxTabSwitches
            : 3,
        maxTabSwitches:
          nextConfig.autoLock === false
            ? 999
            : nextConfig.maxTabSwitches && nextConfig.maxTabSwitches < 999
            ? nextConfig.maxTabSwitches
            : 3,
      };
      const res = await fetchWithAuth<{ proctoring_config?: any }>(
        `/api/v1/rooms/${realRoomId}/proctoring-config`,
        {
          method: 'PATCH',
          body: JSON.stringify(payloadToSave),
        }
      );
      setRequireCamera(nextConfig.requireCamera);
      if (activeRoomSession?.id) {
        localStorage.setItem(`oculide_room_${activeRoomSession.id}_require_cam`, String(nextConfig.requireCamera));
      }
      setActiveRoomSession((prev) =>
        prev ? { ...prev, proctoringConfig: res?.proctoring_config || { ...prev.proctoringConfig, ...nextConfig } } : prev
      );
      setIsConfigModalOpen(false);
      setUnlockNotice('Đã cập nhật cấu hình giám sát phòng thi theo thời gian thực.');
      setTimeout(() => setUnlockNotice(null), 4000);
    } catch (err: any) {
      setUnlockNotice(err?.message || 'Không thể cập nhật cấu hình phòng thi.');
      setTimeout(() => setUnlockNotice(null), 4000);
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleToggleStudentCameraExempt = async (
    studentUserId: number,
    exempt: boolean,
    studentName?: string
  ) => {
    if (!realRoomId || !studentUserId) return;
    setIsSavingConfig(true);
    try {
      const res = await fetchWithAuth<{ proctoring_config?: any }>(
        `/api/v1/rooms/${realRoomId}/proctoring-config`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            student_id: studentUserId,
            camera_exempt: exempt,
            reason: exempt ? 'Sự cố / hư webcam' : '',
          }),
        }
      );
      if (res?.proctoring_config) {
        setActiveRoomSession((prev) =>
          prev ? { ...prev, proctoringConfig: res.proctoring_config } : prev
        );
      }
      setUnlockNotice(
        exempt
          ? `Đã cho phép ${studentName || `SV #${studentUserId}`} tắt camera (miễn kiểm tra cam).`
          : `Đã bật lại yêu cầu camera cho ${studentName || `SV #${studentUserId}`}.`
      );
      setTimeout(() => setUnlockNotice(null), 4000);
    } catch (err: any) {
      setUnlockNotice(err?.message || 'Không thể cập nhật miễn camera cho sinh viên.');
      setTimeout(() => setUnlockNotice(null), 4000);
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleCameraExemptDecisionFromReq = async (
    req: { request_id: number; student_id: number; student_name?: string },
    approve: boolean
  ) => {
    if (!realRoomId) return;
    const stuName = req.student_name || `Sinh viên #${req.student_id}`;
    try {
      if (approve) {
        await handleToggleStudentCameraExempt(req.student_id, true, stuName);
        await fetchWithAuth(`/api/v1/support/${req.request_id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'resolved' }),
        }).catch(() => {});
      } else {
        await fetchWithAuth(`/api/v1/support/${req.request_id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'rejected' }),
        });
        setUnlockNotice(`Đã từ chối yêu cầu miễn camera của ${stuName}.`);
        setTimeout(() => setUnlockNotice(null), 4000);
      }
      setCameraExemptRequests((prev) => prev.filter((item) => item.request_id !== req.request_id));
    } catch (err: any) {
      setUnlockNotice(err?.message || 'Không thể xử lý yêu cầu miễn camera.');
      setTimeout(() => setUnlockNotice(null), 4000);
    }
  };

  const handleLateApproval = async (studentUserId: number, action: 'approve' | 'reject', studentName?: string) => {
    if (!realRoomId || !studentUserId) return;
    try {
      await fetchWithAuth(`/api/v1/sessions/room/${realRoomId}/late-approval/${studentUserId}`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setPendingLateRequests((prev) => prev.filter((x) => x.userId !== studentUserId));
      setRealStudents((prev) =>
        prev
          ? prev.map((s) =>
              s.userId === studentUserId
                ? {
                    ...s,
                    isLate: action === 'approve',
                    isAbsent: action !== 'approve',
                    status: 'normal',
                    sessionStateText: action === 'approve' ? 'Điểm danh muộn' : 'Vắng mặt',
                    statusText: action === 'approve' ? 'Điểm danh muộn' : 'Vắng mặt',
                  }
                : s,
            )
          : prev,
      );
      setReloadTrigger((n) => n + 1);
      setUnlockNotice(
        action === 'approve'
          ? `Đã duyệt cho ${studentName || `SV #${studentUserId}`} vào phòng thi trễ.`
          : `Đã từ chối yêu cầu vào trễ của ${studentName || `SV #${studentUserId}`}.`
      );
      setTimeout(() => setUnlockNotice(null), 4000);
    } catch (err: any) {
      setUnlockNotice(err?.message || 'Không thể xử lý yêu cầu vào trễ.');
      setTimeout(() => setUnlockNotice(null), 4000);
    }
  };

  const camerasSource = realStudents ?? INITIAL_CAMERAS;

  // Tính thứ hạng vi phạm (#1 = thí sinh có số lần vi phạm nhiều nhất)
  const violationRankMap = useMemo(() => {
    const rankMap = new Map<string, number>();
    const violators = camerasSource
      .filter((s) => (s.violationsCount || 0) > 0)
      .sort((a, b) => (b.violationsCount || 0) - (a.violationsCount || 0));
    let currentRank = 0;
    let prevCount = -1;
    violators.forEach((stu, idx) => {
      const cnt = stu.violationsCount || 0;
      if (cnt !== prevCount) {
        currentRank = idx + 1;
        prevCount = cnt;
      }
      rankMap.set(stu.userId ? `u-${stu.userId}` : `s-${stu.id}`, currentRank);
    });
    return rankMap;
  }, [camerasSource]);

  const resolveStudentTracks = (student: (StudentDetailInfo & { userId?: number }) | null) => {
    if (!student || student.status === 'submitted') {
      return { camTrack: undefined, screenTrack: undefined };
    }
    const candidateKeys = student.userId
      ? [`user_${student.userId}`, String(student.userId)]
      : student.id
      ? [`user_${student.id}`, String(student.id)]
      : [];

    let matchedParticipant: (typeof participantTracks)[string] | undefined;
    let matchedKey = '';
    for (const key of candidateKeys) {
      if (participantTracks[key]) {
        matchedParticipant = participantTracks[key];
        matchedKey = key;
        break;
      }
    }

    let camTrack = matchedParticipant?.camera;
    if (!camTrack) {
      if (matchedKey && remoteTracks[matchedKey]) {
        camTrack = remoteTracks[matchedKey];
      } else if (!matchedParticipant) {
        for (const key of candidateKeys) {
          if (remoteTracks[key]) {
            camTrack = remoteTracks[key];
            break;
          }
        }
      }
    }

    const screenTrack = matchedParticipant?.screen;
    return { camTrack, screenTrack };
  };

  const displayRemainingMinutes = useMemo(() => {
    if (activeRoomSession?.endTime) {
      const endMs = new Date(String(activeRoomSession.endTime)).getTime();
      if (Number.isFinite(endMs)) {
        return Math.max(0, Math.ceil((endMs - clockNow) / 60000));
      }
    }
    if (
      typeof activeRoomSession?.durationMinutes === 'number' &&
      activeRoomSession.durationMinutes > 0 &&
      session.remainingMinutes <= 0
    ) {
      return activeRoomSession.durationMinutes;
    }
    return session.remainingMinutes;
  }, [activeRoomSession?.endTime, activeRoomSession?.durationMinutes, clockNow, session.remainingMinutes]);

  const activeCount = camerasSource.filter((c) => {
    if (c.status === 'submitted') return false;
    const { camTrack, screenTrack } = resolveStudentTracks(c);
    return !c.isAbsent || Boolean(camTrack || screenTrack);
  }).length;
  const warningCount = camerasSource.filter((c) => c.status === 'warning' || c.status === 'critical').length;
  const submittedCount = camerasSource.filter((c) => c.status === 'submitted').length;

  const filteredCameras = useMemo(() => {
    const matched = camerasSource.filter((c) => {
      const matchesSearch =
        c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        c.id.toLowerCase().includes(searchQuery.toLowerCase());

      if (!matchesSearch) return false;

      if (statusFilter === 'active') {
        if (c.status === 'submitted') return false;
        const { camTrack, screenTrack } = resolveStudentTracks(c);
        return !c.isAbsent || Boolean(camTrack || screenTrack);
      }
      if (statusFilter === 'warning') return c.status === 'warning' || c.status === 'critical';
      if (statusFilter === 'submitted') return c.status === 'submitted';
      return true; // 'all'
    });

    const getPriority = (student: StudentDetailInfo) => {
      if (student.status === 'submitted') return 3;
      const { camTrack, screenTrack } = resolveStudentTracks(student);
      if (screenTrack) return 0; // Ưu tiên sinh viên đang chia sẻ màn hình lên đầu
      if (camTrack) return 1;
      return 2;
    };

    return matched
      .map((student, index) => ({ student, index, priority: getPriority(student) }))
      .sort((a, b) => {
        if (sortOrder === 'violations_desc') {
          const diffV = (b.student.violationsCount || 0) - (a.student.violationsCount || 0);
          if (diffV !== 0) return diffV;
        }
        return a.priority !== b.priority ? a.priority - b.priority : a.index - b.index;
      })
      .map((item) => item.student);
  }, [camerasSource, searchQuery, statusFilter, sortOrder, participantTracks, remoteTracks]);

  const totalPages = Math.max(1, Math.ceil(filteredCameras.length / GRID_PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedCameras = useMemo(() => {
    const startIdx = (safeCurrentPage - 1) * GRID_PAGE_SIZE;
    return filteredCameras.slice(startIdx, startIdx + GRID_PAGE_SIZE);
  }, [filteredCameras, safeCurrentPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, searchQuery, realRoomId]);

  const findFocusedStudentIndex = () => {
    if (!focusedStudent) return -1;
    return filteredCameras.findIndex((c) =>
      focusedStudent.userId !== undefined && c.userId !== undefined
        ? c.userId === focusedStudent.userId
        : c.id === focusedStudent.id
    );
  };

  const handleNextStudent = () => {
    if (!focusedStudent) return;
    const currentIndex = findFocusedStudentIndex();
    if (currentIndex !== -1 && currentIndex < filteredCameras.length - 1) {
      setFocusedStudent(filteredCameras[currentIndex + 1]);
    } else if (filteredCameras.length > 0) {
      setFocusedStudent(filteredCameras[0]);
    }
  };

  const handlePrevStudent = () => {
    if (!focusedStudent) return;
    const currentIndex = findFocusedStudentIndex();
    if (currentIndex > 0) {
      setFocusedStudent(filteredCameras[currentIndex - 1]);
    } else if (filteredCameras.length > 0) {
      setFocusedStudent(filteredCameras[filteredCameras.length - 1]);
    }
  };

  if (roomIdParam && !activeRoomSession) {
    return (
      <div className="rounded-md border border-slate-200 bg-white p-8 text-center shadow-xs dark:border-white/10 dark:bg-neutral-900">
        <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-slate-500" />
        <h1 className="text-sm font-bold text-slate-900 dark:text-white">
          {selectedRoomNotice || 'Đang xác minh trạng thái phòng...'}
        </h1>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          {selectedRoomNotice && (
            <button
              type="button"
              onClick={() => {
                setSelectedRoomNotice(null);
                setReloadTrigger((n) => n + 1);
              }}
              className="inline-flex h-9 items-center rounded-md border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:bg-neutral-800 dark:text-slate-200 dark:hover:bg-neutral-700 cursor-pointer"
            >
              Thử tải lại
            </button>
          )}
          <button
            type="button"
            onClick={() => router.replace('/instructor/monitoring')}
            className="system-primary-action inline-flex h-9 items-center rounded-md bg-slate-900 px-4 text-xs font-bold text-white cursor-pointer"
          >
            Về danh sách phiên đang diễn ra
          </button>
        </div>
      </div>
    );
  }

  // Nếu chưa chọn lớp/phòng nào: Hiển thị danh sách các lớp đang hoạt động để Giảng viên chọn giám sát
  if (!roomIdParam && !activeRoomSession) {
    return (
      <div className="space-y-6">
        <div className="rounded-md border border-slate-300 bg-white p-6 shadow-xs sm:p-7 dark:border-white/10 dark:bg-neutral-900">
          <div className="flex flex-col gap-2">
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-slate-500">
              Module Giám Sát Trực Tiếp
            </span>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Danh Sách Các Lớp Đang Hoạt Động
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Một giảng viên có thể phụ trách nhiều lớp. Hãy chọn một lớp đang mở phòng bên dưới để vào giám sát trực tiếp.
            </p>
          </div>
        </div>

        {isLoadingRooms ? (
          <div className="rounded-md border border-slate-200 bg-white p-12 text-center text-xs text-slate-500 dark:border-white/10 dark:bg-neutral-900">
            Đang tải danh sách các lớp đang hoạt động...
          </div>
        ) : activeRooms.length === 0 ? (
          <div className="rounded-md border border-dashed border-slate-300 bg-white p-12 text-center text-xs text-slate-500 dark:border-white/10 dark:bg-neutral-900">
            <Users className="mx-auto h-8 w-8 text-slate-400 mb-2" />
            <p className="font-semibold text-slate-700 dark:text-slate-300">Hiện tại không có lớp học phần nào đang mở phòng trực tiếp.</p>
            <p className="text-slate-400 mt-1">Vui lòng vào Lịch Thi hoặc Quản Lý Lớp để bắt đầu mở phòng thi / thực hành.</p>
            <Link
              href="/instructor/schedules"
              className="system-primary-action mt-4 inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-bold text-white shadow-xs"
            >
              Xem Lịch Đào Tạo
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {activeRooms.map((r) => (
              <div
                key={r.room_id || r.room_code}
                className="rounded-md border border-slate-300 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-neutral-900 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase font-bold text-slate-500">
                      Mã: {r.room_code}
                    </span>
                    <span className="rounded-md bg-slate-100 dark:bg-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:text-slate-300 font-mono">
                      {r.room_type === 'exam' ? 'Phòng Thi' : 'Phòng Thực Hành'}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2">
                    {r.room_name || r.room_code}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Lớp: <strong className="text-slate-700 dark:text-slate-200">{r.class_name || r.class_code || 'Lớp học phần'}</strong>
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-white/10 flex items-center justify-between">
                  <span className="text-xs text-slate-500">
                    Thời lượng: <strong className="text-slate-700 dark:text-slate-300">{r.duration_minutes || 60}p</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => router.push(`/instructor/monitoring?room=${encodeURIComponent(r.room_code)}`)}
                    className="system-primary-action inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-slate-800 transition cursor-pointer"
                  >
                    <span>Vào giám sát</span>
                    <ArrowLeft className="h-3 w-3 rotate-180" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* ── BANNER THÔNG BÁO QUY TRÌNH & TRẠNG THÁI PHÒNG ── */}
      {activeRoomSession && activeRoomSession.status === 'waiting' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-slate-300 bg-slate-50 p-4 text-xs dark:bg-white/5 dark:border-white/10">
          <div className="flex items-center gap-2.5 text-slate-800 dark:text-slate-200 font-medium">
            <AlertTriangle className="h-5 w-5 text-slate-600 dark:text-slate-400 shrink-0" />
            <div>
              <p className="font-serif font-bold text-slate-900 dark:text-white">
                Phòng {activeRoomSession.id} đang ở trạng thái PHÒNG CHỜ (Điểm Danh)
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                Lưu ý: Quá trình giám sát trực tiếp qua camera &amp; code chỉ chính thức bắt đầu sau khi bạn bấm <strong>[Bắt Đầu Làm Bài]</strong> tại màn hình Phòng Chờ.
              </p>
            </div>
          </div>
          <Link
            href={`/instructor/room/${activeRoomSession.id}`}
            className="system-primary-action inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 transition shrink-0 cursor-pointer shadow-xs"
          >
            <span>Vào Phòng Chờ Điểm Danh</span>
          </Link>
        </div>
      )}

      {activeRoomSession && activeRoomSession.status === 'in_progress' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-md border border-slate-300 bg-slate-50 px-4 py-3 text-xs font-medium text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-200">
          <div className="flex items-center gap-2.5">
            <span className="flex h-2.5 w-2.5 rounded-full bg-slate-400" />
            <div>
              <p className="font-serif font-bold text-slate-900 dark:text-white">
                ĐANG GIÁM SÁT TRỰC TIẾP: Phòng {activeRoomSession.id} ({activeRoomSession.title})
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Mật khẩu PIN: <strong className="font-mono text-slate-900 dark:text-white">{activeRoomSession.password}</strong> • Bộ đề thi: <strong>{activeRoomSession.templateTitle}</strong>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-semibold">
            <span className="rounded bg-white dark:bg-neutral-900 border border-slate-300 dark:border-white/10 px-2 py-0.5">
              {activeRoomSession.proctoringConfig.lockdownFullscreen ? 'Khóa Fullscreen' : 'Cho phép rời tab'}
            </span>
            <span className="rounded bg-white dark:bg-neutral-900 border border-slate-300 dark:border-white/10 px-2 py-0.5">
              {activeRoomSession.proctoringConfig.aiFaceDetection ? 'AI Giám sát: Bật' : 'AI Giám sát: Tắt'}
            </span>
          </div>
        </div>
      )}

      {/* ── 1. HEADER BAR CHỈ HUY PHÒNG THI & CHUYỂN ĐỔI CHẾ ĐỘ LAB / KIỂM TRA ── */}
      <div className="flex flex-col gap-4 rounded-md border border-slate-300 bg-white p-5 dark:border-white/10 dark:bg-neutral-900">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-slate-100 dark:bg-white/10 px-2 py-0.5 font-mono text-xs font-bold text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-white/20">
                {session.classCode}
              </span>
              <span className="text-xs text-slate-500">•</span>
              <span className="text-xs font-medium text-slate-500">{session.className}</span>

              {/* Tag phân biệt chế độ EXAM vs LAB */}
              {session.type === 'EXAM' ? (
                <span className="inline-flex items-center gap-1.5 rounded bg-slate-100 dark:bg-white/10 px-2.5 py-0.5 font-serif text-[11px] font-bold text-slate-900 dark:text-white border border-slate-300 dark:border-white/20">
                  <ShieldAlert className="h-3 w-3 text-slate-700 dark:text-slate-300" />
                  Buổi Kiểm Tra • Bắt buộc AI &amp; Camera
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded bg-slate-100 dark:bg-white/10 px-2.5 py-0.5 font-serif text-[11px] font-bold text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-white/10">
                  <Monitor className="h-3 w-3 text-slate-500" />
                  Thực Hành Lab • Không dùng AI • Camera:{' '}
                  {session.requireCamera ? 'Bật (Theo GV)' : 'Tắt (Tùy chọn)'}
                </span>
              )}
            </div>

            <h1 className="mt-1 text-lg sm:text-xl font-serif font-bold tracking-tight text-slate-900 dark:text-white">
              {session.title}
            </h1>

            <div className="mt-1 flex flex-wrap items-center gap-4 font-mono text-xs text-slate-500">
              <span>
                Mã phòng: <strong className="font-bold text-slate-900 dark:text-white">{session.roomCode}</strong>
              </span>
              <span>
                Sĩ số: <strong className="text-slate-900 dark:text-white font-bold">{session.attendedStudents}/{session.totalStudents} SV</strong>
              </span>
            </div>
          </div>

          {/* Công cụ điều khiển phòng thi */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {/* Lớp Switcher: Cho phép Giảng viên chuyển đổi nhanh giữa các lớp đang hoạt động */}
            {activeRooms.length > 1 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsClassSwitcherOpen((prev) => !prev)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-neutral-900 dark:text-stone-200 transition cursor-pointer shadow-2xs"
                  title="Chuyển sang giám sát lớp khác đang hoạt động"
                >
                  <Users className="h-3.5 w-3.5 text-slate-500" />
                  <span>Đổi lớp ({activeRooms.length})</span>
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                </button>
                {isClassSwitcherOpen && (
                  <div className="absolute right-0 top-10 z-50 w-72 rounded-md border border-slate-200 bg-white p-2 shadow-xl dark:border-white/10 dark:bg-neutral-900">
                    <p className="px-2 py-1 text-[11px] font-bold text-slate-400 uppercase">Các lớp đang hoạt động</p>
                    <div className="mt-1 space-y-1">
                      {activeRooms.map((r) => (
                        <button
                          key={r.room_id || r.room_code}
                          type="button"
                          onClick={() => {
                            setIsClassSwitcherOpen(false);
                            router.push(`/instructor/monitoring?room=${encodeURIComponent(r.room_code)}`);
                          }}
                          className={`w-full text-left rounded-md px-2.5 py-1.5 text-xs transition flex items-center justify-between ${
                            r.room_code === roomIdParam
                              ? 'bg-slate-100 dark:bg-white/10 font-bold text-slate-900 dark:text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5'
                          }`}
                        >
                          <div className="truncate">
                            <p className="font-semibold truncate">{r.room_name || r.room_code}</p>
                            <p className="text-[10px] text-slate-400 font-mono">{r.class_name || r.room_code}</p>
                          </div>
                          <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-200 dark:bg-white/10">
                            {r.room_type === 'exam' ? 'Thi' : 'Lab'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Quy tắc kết thúc sớm: Phòng thực hành có thể kết thúc sớm; Phòng thi thì không */}
            {session.type === 'LAB' ? (
              <button
                type="button"
                onClick={() => setIsEndLabModalOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-neutral-900 dark:text-stone-200 transition cursor-pointer shadow-2xs"
                title="Giảng viên kết thúc sớm ca thực hành cho sinh viên"
              >
                <LogOut className="h-3.5 w-3.5 text-slate-500" />
                <span>Kết thúc sớm</span>
              </button>
            ) : (
              <span className="inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 px-3 text-xs font-medium text-slate-600 dark:text-slate-400">
                <ShieldCheck className="h-3.5 w-3.5 text-slate-500" />
                <span>Quy chế: Phòng thi tự động kết thúc khi hết giờ</span>
              </span>
            )}

            {/* Đồng hồ đếm ngược */}
            <div className="flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-200">
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              <span>{displayRemainingMinutes}p</span>
            </div>

            {/* Nút Gia hạn phòng (áp dụng cho cả LAB và EXAM) */}
            <button
              type="button"
              onClick={() => setIsExtendModalOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#2A282D] hover:bg-slate-50 dark:border-white/10 dark:bg-neutral-900 dark:text-stone-200 transition cursor-pointer shadow-2xs"
            >
              <Clock className="h-3.5 w-3.5" />
              Gia hạn...
            </button>

            {/* Nút Xem Danh sách Điểm danh 3 trạng thái */}
            {activeRoomSession?.id && (
              <button
                type="button"
                onClick={() => setIsAttendanceModalOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-neutral-900 dark:text-stone-200 transition cursor-pointer shadow-2xs"
                title="Xem danh sách điểm danh (Đã có mặt / Vô trễ / Chưa vào phòng)"
              >
                <ClipboardList className="h-3.5 w-3.5 text-slate-500" />
                <span>Điểm danh</span>
              </button>
            )}

            {/* Nút Tùy chỉnh Cấu hình giám sát trong ca thi */}
            {realRoomId && (
              <button
                type="button"
                onClick={() => setIsConfigModalOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-neutral-900 dark:text-stone-200 transition cursor-pointer shadow-2xs"
                title="Custom cấu hình giám sát & miễn camera trong ca thi"
              >
                <Settings2 className="h-3.5 w-3.5 text-slate-500" />
                <span>Cấu hình</span>
              </button>
            )}

            {/* Nút Phát thông báo */}
            <button
              type="button"
              onClick={() => {
                setTargetedStudent(null);
                setIsSendNoticeModalOpen(true);
              }}
              className="system-primary-action inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 transition cursor-pointer shadow-xs"
            >
              <Send className="h-3.5 w-3.5" />
              Gửi thông báo
            </button>
          </div>
        </div>
      </div>

      {/* ── 2. KHU VỰC CHÍNH: LƯỚI SINH VIÊN (PANOPTIC GRID) + SIDEBAR THÔNG BÁO SIÊU GỌN ── */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-4">
        {/* CỘT TRÁI (3 Cột): Bộ lọc và Lưới theo dõi */}
        <div className="lg:col-span-3 space-y-4">
          {/* Bộ lọc và tìm kiếm */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-slate-300 bg-white p-3 dark:border-white/10 dark:bg-neutral-900">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'active', label: `Đang làm bài (${activeCount})` },
                { id: 'warning', label: `Cảnh báo AI (${warningCount})` },
                { id: 'submitted', label: `Đã nộp bài (${submittedCount})` },
                { id: 'all', label: `Tất cả danh sách (${camerasSource.length})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id as any)}
                  className={`rounded px-3 py-1.5 font-sans text-xs font-bold transition cursor-pointer ${
                    statusFilter === tab.id
                      ? 'system-selected-module shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-stone-300 dark:hover:bg-white/5'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Sắp xếp thí sinh"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as 'stream' | 'violations_desc')}
                className="h-9 rounded-md border border-slate-300 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 outline-none focus:border-slate-600 focus:bg-white dark:border-white/10 dark:bg-neutral-950 dark:text-stone-200 cursor-pointer"
              >
                <option value="stream">Sắp theo tín hiệu Live</option>
                <option value="violations_desc">Xếp hạng vi phạm (Nhiều nhất #1)</option>
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Tìm MSSV hoặc tên..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-9 w-full sm:w-56 rounded-md border border-slate-300 bg-slate-50 pl-10 pr-3.5 text-xs outline-none transition-colors focus:border-slate-600 focus:bg-white dark:border-white/10 dark:bg-neutral-950 dark:text-white placeholder:text-slate-400"
                />
              </div>
            </div>
          </div>

          {/* Banner Cảnh báo Sinh viên vào trễ chờ duyệt */}
          {pendingLateRequests.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3.5 dark:border-amber-500/40 dark:bg-amber-500/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
                  <Clock className="h-4 w-4 text-amber-600 dark:text-amber-300" />
                  <span>Có {pendingLateRequests.length} sinh viên vào phòng trễ giờ đang chờ Giảng viên duyệt:</span>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {pendingLateRequests.map((req) => (
                  <div
                    key={`late-banner-${req.userId}`}
                    className="flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-white px-3 py-2 text-xs dark:border-amber-500/30 dark:bg-neutral-900"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-bold text-slate-900 dark:text-white">{req.studentName}</p>
                      <p className="font-mono text-[10.5px] text-slate-500">
                        MSSV: {req.studentCode} • Xin vào lúc {req.requestedAt}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleLateApproval(req.userId, 'approve', req.studentName)}
                        className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        Duyệt vào
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleLateApproval(req.userId, 'reject', req.studentName)}
                        className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 cursor-pointer"
                      >
                        Từ chối
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Banner Yêu cầu miễn Camera từ sinh viên không có / hư webcam */}
          {cameraExemptRequests.length > 0 && (
            <div className="rounded-md border border-sky-300 bg-sky-50 p-3.5 dark:border-sky-500/40 dark:bg-sky-500/10 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-sky-900 dark:text-sky-200">
                <CameraOff className="h-4 w-4 text-sky-600 dark:text-sky-300" />
                <span>Có {cameraExemptRequests.length} sinh viên gửi yêu cầu miễn Camera:</span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {cameraExemptRequests.map((req) => (
                  <div
                    key={`cam-banner-${req.request_id}`}
                    className="flex items-center justify-between gap-2 rounded-md border border-sky-200 bg-white px-3 py-2 text-xs dark:border-sky-500/30 dark:bg-neutral-900"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-bold text-slate-900 dark:text-white">
                        {req.student_name || `Sinh viên #${req.student_id}`}
                        {req.student_code ? ` (${req.student_code})` : ''}
                      </p>
                      <p className="truncate text-[10.5px] text-slate-500">{req.message}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCameraExemptDecisionFromReq(req, true)}
                        className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        Duyệt miễn Cam
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCameraExemptDecisionFromReq(req, false)}
                        className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 cursor-pointer"
                      >
                        Từ chối
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Banner Yêu cầu mở khóa bài thi từ sinh viên bị khóa */}
          {unlockRequests.length > 0 && (
            <div className="rounded-md border border-rose-300 bg-rose-50 p-3.5 dark:border-rose-500/40 dark:bg-rose-500/10 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-rose-900 dark:text-rose-200">
                <Unlock className="h-4 w-4 text-rose-600 dark:text-rose-300" />
                <span>Có {unlockRequests.length} sinh viên gửi yêu cầu mở khóa bài thi:</span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {unlockRequests.map((req) => {
                  const matchedStu = camerasSource.find(
                    (c) => Number(c.userId) === Number(req.student_id) || String(c.id) === String(req.student_id)
                  );
                  return (
                    <div
                      key={`unlock-banner-${req.request_id}`}
                      className="flex items-center justify-between gap-2 rounded-md border border-rose-200 bg-white px-3 py-2 text-xs dark:border-rose-500/30 dark:bg-neutral-900"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-bold text-slate-900 dark:text-white">
                          {req.student_name || matchedStu?.name || `Sinh viên #${req.student_id}`}
                          {req.student_code ? ` (${req.student_code})` : ''}
                        </p>
                        <p className="truncate text-[10.5px] text-rose-700 dark:text-rose-300">{req.message}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (matchedStu) {
                            void handleUnlockStudent(matchedStu);
                          } else {
                            void handleUnlockStudent({
                              id: String(req.student_id),
                              userId: req.student_id,
                              name: req.student_name || `Sinh viên #${req.student_id}`,
                            } as StudentDetailInfo);
                          }
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded bg-rose-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-800 cursor-pointer"
                      >
                        <Unlock className="h-3 w-3" />
                        Mở khóa ngay
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Lưới Camera / Màn hình Sinh viên */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {paginatedCameras.map((student) => {
              const hasAlert = student.status === 'warning' || student.status === 'critical';
              const isSubmitted = student.status === 'submitted';
              const { camTrack, screenTrack } = resolveStudentTracks(student);
              const isLabRoom = session.type === 'LAB' || activeRoomSession?.type === 'lab';
              const isCamAllowedOff = isLabRoom && (activeRoomSession?.proctoringConfig as any)?.requireCamera === false;
              const isStudentCamExempt = Boolean(
                student.userId &&
                  (activeRoomSession?.proctoringConfig as any)?.studentOverrides?.[String(student.userId)]?.cameraExempt
              );
              const hasLiveStream = Boolean(camTrack || screenTrack);
              const isInRoom = !student.isAbsent || hasLiveStream || Boolean(student.isLocked);
              const rawSessionState =
                student.sessionStateText && !student.sessionStateText.startsWith('Cảnh báo:')
                  ? student.sessionStateText
                  : student.statusText.startsWith('Cảnh báo:')
                  ? (student.isLate ? 'Điểm danh muộn' : 'Đang làm bài')
                  : student.statusText;
              const effectiveSessionState = student.isLocked
                ? (rawSessionState === 'Yêu cầu mở khóa' ? 'Yêu cầu mở khóa' : 'Đã bị khóa')
                : isSubmitted
                ? 'Đã nộp bài'
                : !isInRoom
                ? 'Vắng mặt'
                : rawSessionState === 'Vắng mặt'
                ? 'Đang làm bài'
                : rawSessionState;
              const latestAlertLabel =
                student.latestAlertText ||
                (student.statusText.startsWith('Cảnh báo:') ? student.statusText : null);
              const sessionBadgeCls = student.isLocked
                ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-700/50'
                : isSubmitted
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-700/50'
                : !isInRoom
                ? 'bg-slate-100 text-slate-600 border-slate-300 dark:bg-white/10 dark:text-stone-400 dark:border-white/10'
                : effectiveSessionState.includes('Chờ duyệt')
                ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700/50'
                : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-700/40';

              return (
                <div
                  key={student.userId ? `u-${student.userId}` : `s-${student.id}`}
                  className={`rounded-md border bg-white p-3.5 dark:bg-neutral-900 shadow-2xs transition-colors relative ${
                    student.status === 'critical'
                      ? 'border-slate-500 bg-slate-50 dark:border-white/30 dark:bg-white/[0.04]'
                      : 'border-slate-300 dark:border-white/10'
                  }`}
                >
                  {/* Khung stream: BẤM VÀO ĐỂ PHÓNG TO CHI TIẾT (MÀN HÌNH + WEBCAM) */}
                  <div
                    onClick={() => setFocusedStudent(student)}
                    className="aspect-video w-full rounded bg-stone-950 flex items-center justify-center relative overflow-hidden group cursor-pointer"
                    title="Nhấp để phóng to màn hình và webcam của sinh viên này"
                  >
                    {/* Hiển thị Màn hình và/hoặc Webcam trực tiếp từ LiveKit */}
                    {screenTrack ? (
                      /* Trường hợp có luồng Màn hình: chiếu Màn hình chính + Webcam góc PiP */
                      <div className="relative h-full w-full">
                        <LiveKitVideoFeed
                          key={`grid-screen-${student.userId ?? student.id}-${screenTrack.sid || 'screen'}`}
                          track={screenTrack}
                          muted
                          className="h-full w-full object-contain bg-black"
                        />
                        {camTrack && (
                          <div className="absolute bottom-2 right-2 w-28 aspect-video rounded border border-white/40 shadow-lg overflow-hidden bg-black z-10">
                            <LiveKitVideoFeed
                              key={`grid-pip-cam-${student.userId ?? student.id}-${camTrack.sid || 'cam'}`}
                              track={camTrack}
                              muted
                              className="h-full w-full object-cover"
                            />
                            <span className="absolute top-0.5 left-1 text-[7px] font-mono bg-black/70 px-1 rounded text-white">
                              CAM
                            </span>
                          </div>
                        )}
                      </div>
                    ) : camTrack ? (
                      /* Trường hợp có Webcam: chiếu Webcam full khung hình */
                      <LiveKitVideoFeed
                        key={`grid-cam-${student.userId ?? student.id}-${camTrack.sid || 'cam'}`}
                        track={camTrack}
                        muted
                        className="h-full w-full object-cover"
                      />
                    ) : isSubmitted ? (
                      /* Trường hợp sinh viên đã nộp bài */
                      <div className="flex flex-col items-center justify-center gap-2 p-4 text-center">
                        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                          <CheckCircle2 className="h-6 w-6" />
                        </div>
                        <span className="text-xs font-bold text-white font-serif">Đã nộp bài thành công</span>
                        <span className="text-[10px] font-mono text-slate-400">Sinh viên đã hoàn thành ca thi</span>
                      </div>
                    ) : (
                      /* Chưa có luồng video: hiển thị thông báo trạng thái kết nối rõ ràng */
                      <div className="flex flex-col items-center justify-center gap-2 p-4 text-center text-slate-400">
                        {isCamAllowedOff ? (
                          <>
                            <CameraOff className="h-8 w-8 text-slate-500" />
                            <span className="text-[11px] font-mono text-slate-400">
                              Camera tắt (Theo cấu hình phòng Lab)
                            </span>
                            <span className="text-[10px] text-slate-500">
                              Đang chờ luồng chia sẻ màn hình...
                            </span>
                          </>
                        ) : (
                          <>
                            <Video className="h-8 w-8 text-slate-600 animate-pulse" />
                            <span className="text-[11px] font-mono text-slate-400">
                              {!isInRoom
                                ? 'Sinh viên chưa vào phòng'
                                : student.isLocked
                                ? 'Bài thi đang tạm khóa — Chờ kết nối lại'
                                : effectiveSessionState.includes('Chờ duyệt')
                                ? 'Đang chờ giảng viên duyệt vào trễ...'
                                : 'Đang chờ tín hiệu Camera / Màn hình...'}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    {/* Tag FPS / LiveKit góc trên trái */}
                    <div className="absolute top-2 left-2 flex items-center gap-1.5 rounded bg-black/80 px-2 py-0.5 text-[9px] text-white font-mono z-10">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isSubmitted
                            ? 'bg-emerald-400'
                            : hasAlert
                            ? 'bg-rose-500'
                            : (camTrack || screenTrack)
                            ? 'bg-emerald-400'
                            : 'bg-stone-500'
                        }`}
                      />
                      <span>
                        {isSubmitted
                          ? 'ĐÃ NỘP BÀI (HOÀN THÀNH)'
                          : screenTrack && camTrack
                          ? 'LIVE • Màn hình + Cam'
                          : screenTrack
                          ? 'LIVE • Màn hình'
                          : camTrack
                          ? 'LIVE • Camera'
                          : student.fps > 0
                          ? `${student.fps} FPS`
                          : 'Chờ luồng Video'}
                      </span>
                    </div>

                    {/* Lớp phủ Hover: Bấm để phóng to */}
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center z-20">
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-brand text-white px-3 py-1.5 text-xs font-bold shadow-md">
                        <Maximize2 className="h-3.5 w-3.5" />
                        Phóng to chi tiết
                      </span>
                    </div>

                    {/* Tag góc dưới: Tên & MSSV */}
                    <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between rounded bg-black/85 px-2 py-1 text-white z-10">
                      <span className="text-[11px] font-medium truncate font-sans">
                        {student.id} • {student.name}
                      </span>
                      {(student.violationsCount || 0) > 0 && (
                        <span className="inline-flex items-center gap-1 rounded bg-rose-900/90 px-1.5 py-0.5 text-[9px] font-mono font-bold text-white shrink-0">
                          {violationRankMap.get(student.userId ? `u-${student.userId}` : `s-${student.id}`)
                            ? `#${violationRankMap.get(student.userId ? `u-${student.userId}` : `s-${student.id}`)} • `
                            : ''}
                          {student.violationsCount} vi phạm
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Tiến độ & Trạng thái */}
                  <div className="mt-2.5 space-y-2">
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="shrink-0 whitespace-nowrap text-slate-500 dark:text-stone-400 text-[10px]">
                          Tiến độ:
                        </span>
                        <span
                          className="min-w-0 truncate text-[10.5px] font-mono font-bold text-slate-800 dark:text-stone-200"
                          title={student.passedCases || '0 bài đạt'}
                        >
                          {student.passedCases || '0 bài đạt'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="shrink-0 whitespace-nowrap text-slate-500 dark:text-stone-400 text-[10px]">
                          Trạng thái:
                        </span>
                        <div className="flex items-center justify-end gap-1 min-w-0 flex-wrap">
                          {(student.isLate ||
                            student.statusText.includes('muộn') ||
                            student.statusText.includes('trễ') ||
                            effectiveSessionState.includes('muộn') ||
                            effectiveSessionState.includes('trễ')) && (
                            <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded bg-amber-100 dark:bg-amber-950/50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700/50">
                              Muộn
                            </span>
                          )}
                          {isStudentCamExempt && (
                            <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded bg-sky-100 dark:bg-sky-950/50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-sky-800 dark:text-sky-300 border border-sky-300 dark:border-sky-700/50">
                              Miễn cam
                            </span>
                          )}
                          <span
                            className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold border ${sessionBadgeCls}`}
                            title={effectiveSessionState}
                          >
                            {effectiveSessionState}
                          </span>
                        </div>
                      </div>

                      {latestAlertLabel && (
                        <div className="flex items-center justify-between gap-2 rounded bg-amber-50/90 px-2 py-1 border border-amber-200 dark:bg-amber-950/30 dark:border-amber-500/30">
                          <span
                            className="min-w-0 truncate text-[10px] font-mono font-semibold text-amber-800 dark:text-amber-300"
                            title={latestAlertLabel}
                          >
                            {latestAlertLabel}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Nút hành động */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-300 dark:border-white/10">
                      <button
                        type="button"
                        onClick={() => setFocusedStudent(student)}
                        className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md bg-stone-100 dark:bg-stone-800 px-2 py-1 text-[11px] font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-200 dark:hover:bg-stone-700 transition cursor-pointer"
                        title="Phóng to màn hình và webcam"
                      >
                        <Maximize2 className="h-3 w-3 shrink-0" />
                        <span>Phóng to</span>
                      </button>

                      {realRoomId && student.userId && (
                        <button
                          type="button"
                          onClick={() => handleUnlockStudent(student)}
                          className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition cursor-pointer ${
                            student.isLocked
                              ? 'border-rose-500 bg-rose-600 text-white hover:bg-rose-700 shadow-xs'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200'
                          }`}
                          title={
                            student.isLocked
                              ? 'Sinh viên đang bị khóa — Bấm để mở khóa bài thi'
                              : 'Mở khóa bài thi từ xa cho sinh viên'
                          }
                        >
                          <Unlock className="h-3 w-3 shrink-0" />
                          <span>{student.isLocked ? 'Đã bị khóa' : 'Mở khóa'}</span>
                        </button>
                      )}

                      {realRoomId && student.userId && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleToggleStudentCameraExempt(
                              student.userId!,
                              !isStudentCamExempt,
                              student.name
                            )
                          }
                          className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition cursor-pointer ${
                            isStudentCamExempt
                              ? 'border-sky-400 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-200'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200'
                          }`}
                          title={
                            isStudentCamExempt
                              ? 'Đang miễn camera — Bấm để bật lại yêu cầu camera'
                              : 'Sinh viên bị hư camera? Bấm để cho phép tắt cam riêng cho SV này'
                          }
                        >
                          {isStudentCamExempt ? <Camera className="h-3 w-3 shrink-0" /> : <CameraOff className="h-3 w-3 shrink-0" />}
                          <span>{isStudentCamExempt ? 'Bật cam' : 'Miễn cam'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleOpenIndividualNotice(student.id, student.name)}
                        className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md bg-slate-100 dark:bg-white/10 border border-slate-300 dark:border-white/10 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 transition cursor-pointer"
                        title="Nhắn tin riêng cho SV này"
                      >
                        <MessageSquare className="h-3 w-3 shrink-0" />
                        <span>Nhắn riêng</span>
                      </button>

                      {hasAlert ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (realViolations !== null) {
                              const pendingVio = realViolations.find(
                                (v) =>
                                  v.status === 'pending' &&
                                  (String(v.studentId) === String(student.userId) ||
                                    String(v.studentId) === String(student.id) ||
                                    v.studentName === student.name)
                              );
                              if (pendingVio) {
                                handleReviewViolation(pendingVio.id, 'record');
                              } else {
                                setActiveSideTab('violations');
                              }
                              return;
                            }
                            reviewViolation(student.id, 'record');
                          }}
                          className="inline-flex shrink-0 whitespace-nowrap items-center rounded-md border border-slate-300 bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-800 dark:border-white/10 dark:bg-white/10 dark:text-slate-200 hover:bg-slate-200 transition cursor-pointer"
                        >
                          Biên bản
                        </button>
                      ) : (
                        <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 text-[10px] font-medium text-stone-500 dark:text-stone-400">
                          <ShieldCheck className="h-3 w-3 shrink-0 text-slate-500 dark:text-slate-400" />
                          Hợp lệ
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {filteredCameras.length === 0 && (
              <div className="col-span-full rounded-md border border-dashed border-slate-300 dark:border-white/10 p-10 text-center bg-white dark:bg-neutral-900 shadow-2xs">
                <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500 mb-2" />
                <h3 className="text-sm font-bold text-slate-800 dark:text-white">
                  {statusFilter === 'active' && submittedCount > 0
                    ? 'Tất cả sinh viên đã hoàn thành và nộp bài'
                    : 'Không tìm thấy sinh viên nào trong mục này'}
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  {statusFilter === 'active' && submittedCount > 0
                    ? 'Toàn bộ sinh viên đã nộp bài thi thành công và rời phòng. Bấm vào tab "Đã nộp bài" để xem chi tiết.'
                    : 'Không có dữ liệu sinh viên nào khớp với bộ lọc hoặc từ khóa tìm kiếm.'}
                </p>
                {statusFilter === 'active' && submittedCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setStatusFilter('submitted')}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-brand hover:bg-brand/90 text-white px-4 py-2 text-xs font-bold shadow-xs transition cursor-pointer"
                  >
                    Xem danh sách đã nộp ({submittedCount})
                  </button>
                ) : statusFilter !== 'active' ? (
                  <button
                    type="button"
                    onClick={() => setStatusFilter('active')}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-brand hover:bg-brand/90 text-white px-4 py-2 text-xs font-bold shadow-xs transition cursor-pointer"
                  >
                    Về danh sách đang làm bài ({activeCount})
                  </button>
                ) : null}
              </div>
            )}
          </div>

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-xs dark:border-white/10 dark:bg-neutral-900">
              <span className="font-mono text-slate-500">
                Trang <strong className="text-slate-900 dark:text-white">{safeCurrentPage}</strong> / {totalPages} • Hiển thị {paginatedCameras.length}/{filteredCameras.length} màn hình
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeCurrentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="rounded border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-white/10 dark:bg-neutral-800 dark:text-slate-200 cursor-pointer"
                >
                  Trang trước
                </button>
                <button
                  type="button"
                  disabled={safeCurrentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-white/10 dark:bg-neutral-800 dark:text-slate-200 cursor-pointer"
                >
                  Trang sau
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ── CỘT PHẢI (1 Cột): SIDEBAR THÔNG BÁO SIÊU GỌN THEO YÊU CẦU ── */}
        <div className="rounded-md border border-slate-300 bg-white p-3.5 dark:border-white/10 dark:bg-neutral-900 shadow-2xs space-y-3">
          {/* Header tabs nhỏ gọn - Giao diện trung tính mặc định, không icon dư thừa */}
          <div className="flex items-center gap-1 border-b border-slate-300 dark:border-white/10 pb-2">
            <button
              type="button"
              onClick={() => setActiveSideTab('violations')}
              className={`flex-1 rounded-md py-1.5 text-[11px] font-bold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                activeSideTab === 'violations'
                  ? 'system-selected-module shadow-2xs'
                  : 'bg-white dark:bg-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-white/5 border border-slate-200 dark:border-white/10'
              }`}
            >
              <span>{session.type === 'EXAM' ? 'Vi phạm AI' : 'Cảnh báo'}</span>
              <span className={`rounded px-1.5 text-[9px] font-mono font-bold ${
                activeSideTab === 'violations'
                  ? 'bg-white/20 text-white dark:bg-slate-900/20 dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300'
              }`}>
                {displayViolations.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSideTab('announcements')}
              className={`flex-1 rounded-md py-1.5 text-[11px] font-bold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                activeSideTab === 'announcements'
                  ? 'system-selected-module shadow-2xs'
                  : 'bg-white dark:bg-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-white/5 border border-slate-200 dark:border-white/10'
              }`}
            >
              <span>Đã gửi</span>
              <span className={`rounded px-1.5 text-[9px] font-mono font-bold ${
                activeSideTab === 'announcements'
                  ? 'bg-white/20 text-white dark:bg-slate-900/20 dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300'
              }`}>
                {announcements.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSideTab('chat')}
              className={`flex-1 rounded-md py-1.5 text-[11px] font-bold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                activeSideTab === 'chat'
                  ? 'system-selected-module shadow-2xs'
                  : 'bg-white dark:bg-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-white/5 border border-slate-200 dark:border-white/10'
              }`}
            >
              <span>Chat phòng</span>
            </button>
          </div>

          {/* Tab 1: Cảnh báo vi phạm */}
          {activeSideTab === 'violations' && (
            <div className="space-y-1.5 max-h-[580px] overflow-y-auto pr-0.5">
              {unlockNotice && (
                <div className="rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-[11px] font-serif font-bold text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
                  {unlockNotice}
                </div>
              )}
              {pendingLateRequests.map((req) => (
                <div
                  key={`late-req-${req.userId}`}
                  className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs space-y-1.5 dark:border-amber-500/40 dark:bg-amber-500/15"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-serif font-bold text-amber-900 dark:text-amber-200">
                      Vào trễ chờ duyệt: {req.studentName}
                    </span>
                    <span className="font-mono text-[10px] text-amber-700 dark:text-amber-300">{req.requestedAt}</span>
                  </div>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-snug">
                    MSSV: {req.studentCode} vừa tham gia sau giờ mở đề.
                  </p>
                  <div className="flex items-center justify-end gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void handleLateApproval(req.userId, 'reject', req.studentName)}
                      className="rounded border border-rose-300 bg-white px-2 py-1 text-[10.5px] font-bold text-rose-700 hover:bg-rose-50 dark:border-rose-500/30 dark:bg-neutral-900 dark:text-rose-300 cursor-pointer"
                    >
                      Từ chối
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLateApproval(req.userId, 'approve', req.studentName)}
                      className="rounded bg-emerald-600 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-emerald-700 cursor-pointer"
                    >
                      Duyệt vào phòng
                    </button>
                  </div>
                </div>
              ))}
              {cameraExemptRequests.map((req) => (
                <div
                  key={`side-cam-req-${req.request_id}`}
                  className="rounded-md border border-sky-300 bg-sky-50 p-2.5 text-xs space-y-1.5 dark:border-sky-500/40 dark:bg-sky-500/15"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-serif font-bold text-sky-900 dark:text-sky-200">
                      Xin miễn Camera: {req.student_name || `SV #${req.student_id}`}
                    </span>
                  </div>
                  <p className="text-[11px] text-sky-800 dark:text-sky-300 leading-snug">
                    {req.message}
                  </p>
                  <div className="flex items-center justify-end gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void handleCameraExemptDecisionFromReq(req, false)}
                      className="rounded border border-rose-300 bg-white px-2 py-1 text-[10.5px] font-bold text-rose-700 hover:bg-rose-50 dark:border-rose-500/30 dark:bg-neutral-900 dark:text-rose-300 cursor-pointer"
                    >
                      Từ chối
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCameraExemptDecisionFromReq(req, true)}
                      className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-emerald-700 transition cursor-pointer"
                    >
                      <CameraOff className="h-3 w-3" />
                      Duyệt miễn cam
                    </button>
                  </div>
                </div>
              ))}
              {unlockRequests.map((req) => {
                const matchedStu = camerasSource.find(
                  (c) => Number(c.userId) === Number(req.student_id) || String(c.id) === String(req.student_id)
                );
                return (
                  <div
                    key={`unlock-req-${req.request_id}`}
                    className="rounded-md border border-rose-300 bg-rose-50 p-2.5 text-xs space-y-1.5 dark:border-rose-500/40 dark:bg-rose-500/15"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-serif font-bold text-rose-800 dark:text-rose-200">
                        Yêu cầu mở khóa: {req.student_name || matchedStu?.name || `SV #${req.student_id}`}
                      </span>
                    </div>
                    <p className="text-[11px] text-rose-700 dark:text-rose-300 leading-snug">
                      {req.message}
                    </p>
                    <div className="flex items-center justify-end gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (matchedStu) {
                            void handleUnlockStudent(matchedStu);
                          } else {
                            void handleUnlockStudent({
                              id: String(req.student_id),
                              userId: req.student_id,
                              name: req.student_name || `Sinh viên #${req.student_id}`,
                            } as StudentDetailInfo);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded bg-rose-700 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-rose-800 transition cursor-pointer"
                      >
                        <Unlock className="h-3 w-3" />
                        Mở khóa ngay
                      </button>
                    </div>
                  </div>
                );
              })}
              {displayViolations.length === 0 ? (
                <div className="p-4 text-center text-xs text-stone-500 dark:text-stone-400">
                  <ShieldCheck className="mx-auto h-6 w-6 text-slate-500 dark:text-slate-400" />
                  <p className="mt-1 font-serif font-bold text-stone-700 dark:text-stone-300 text-xs">Không có vi phạm</p>
                </div>
              ) : (
                displayViolations.map((vio) => {
                  const rawTarget = String(vio.studentId || '').trim();
                  const matchedStudent = camerasSource.find(
                    (c) =>
                      c.id.trim().toLowerCase() === rawTarget.toLowerCase() ||
                      (c.userId !== undefined && String(c.userId) === rawTarget)
                  );
                  const isRecorded = vio.status === 'recorded';
                  const isDismissed = vio.status === 'dismissed';

                  return (
                    <div
                      key={vio.id}
                      className={`group rounded-md border p-2 transition text-xs space-y-1.5 ${
                        isRecorded || isDismissed
                          ? 'border-slate-300 dark:border-white/10 bg-stone-50 dark:bg-stone-900/40 opacity-60'
                          : vio.severity === 'critical'
                          ? 'border-slate-400 bg-slate-50 dark:border-white/20 dark:bg-white/10'
                          : 'border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-white/5'
                      }`}
                    >
                      {/* Dòng 1: Header - Tên SV + MSSV + Giờ */}
                      <div className="flex items-center justify-between gap-1">
                        <div
                          onClick={() => matchedStudent && setFocusedStudent(matchedStudent)}
                          className="flex items-center gap-1.5 min-w-0 cursor-pointer hover:underline"
                          title="Bấm để xem trực tiếp màn hình & webcam SV"
                        >
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              isRecorded || isDismissed
                                ? 'bg-stone-400'
                                : vio.severity === 'critical'
                                ? 'bg-slate-800 dark:bg-white'
                                : 'bg-slate-400'
                            }`}
                          />
                          <span className="font-serif font-bold text-stone-900 dark:text-stone-100 truncate text-[11.5px]">
                            {vio.studentName}
                          </span>
                          <span className="font-mono text-stone-500 dark:text-stone-400 font-medium text-[10px] shrink-0">
                            ({vio.studentId})
                          </span>
                        </div>
                        <span className="font-mono text-[9.5px] text-stone-500 dark:text-stone-400 font-bold shrink-0">
                          {vio.timestamp}
                        </span>
                      </div>

                      {/* Dòng 2: Loại lỗi vi phạm */}
                      <div
                        onClick={() => matchedStudent && setFocusedStudent(matchedStudent)}
                        className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium cursor-pointer truncate ${
                          vio.severity === 'critical'
                            ? 'bg-slate-200 text-slate-900 font-bold dark:bg-white/20 dark:text-white'
                            : 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                        }`}
                        title={`${vio.type}: ${vio.description}`}
                      >
                        <AlertTriangle className="h-3 w-3 shrink-0 text-slate-500" />
                        <span className="truncate">{vio.type}</span>
                      </div>

                      {/* Dòng 3: Nút bấm gọn gàng, không rớt dòng */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-200 dark:border-white/10">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => matchedStudent && setFocusedStudent(matchedStudent)}
                            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10 transition cursor-pointer"
                            title="Phóng to màn hình & webcam SV"
                          >
                            <Eye className="h-3 w-3 shrink-0" />
                            <span>Xem</span>
                          </button>

                          {vio.snapshotUrl ? (
                            <button
                              type="button"
                              onClick={() => setPreviewEvidenceViolation(vio)}
                              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-500/20 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20 transition cursor-pointer"
                              title="Xem ảnh bằng chứng snapshot vi phạm"
                            >
                              <Video className="h-3 w-3 shrink-0" />
                              <span>Bằng chứng</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setPreviewEvidenceViolation(vio)}
                              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10 transition cursor-pointer"
                              title="Xem chi tiết sự kiện vi phạm"
                            >
                              <ShieldAlert className="h-3 w-3 shrink-0" />
                              <span>Chi tiết</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleOpenIndividualNotice(vio.studentId, vio.studentName)}
                            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10 transition cursor-pointer"
                            title="Nhắc nhở riêng"
                          >
                            <Send className="h-3 w-3 shrink-0" />
                            <span>Nhắc</span>
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {vio.status === 'pending' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleReviewViolation(vio.id, 'record')}
                                className="inline-flex items-center whitespace-nowrap shrink-0 rounded-md bg-brand px-2.5 py-1 text-[11px] font-bold text-white hover:bg-brand/90 transition cursor-pointer shadow-xs"
                                title="Lập biên bản vi phạm"
                              >
                                Lập BB
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReviewViolation(vio.id, 'dismiss')}
                                className="inline-flex items-center justify-center shrink-0 rounded-md border border-slate-200 dark:border-white/10 bg-white dark:bg-stone-800 px-2 py-1 text-[11px] text-slate-500 hover:text-slate-800 hover:bg-slate-50 dark:hover:text-stone-200 transition cursor-pointer"
                                title="Bỏ qua cảnh báo"
                              >
                                ✕
                              </button>
                            </>
                          ) : (
                            <span
                              className={`inline-flex items-center whitespace-nowrap shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold border ${
                                vio.status === 'recorded'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40'
                                  : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-white/5 dark:text-stone-400 dark:border-white/10'
                              }`}
                            >
                              {vio.status === 'recorded' ? '✓ Đã lập BB' : 'Đã bỏ qua'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Tab 2: Thông báo đã gửi */}
          {activeSideTab === 'announcements' && (
            <div className="space-y-1.5 max-h-[580px] overflow-y-auto pr-0.5">
              {announcements.length === 0 ? (
                <div className="p-4 text-center text-xs text-stone-400">
                  <Send className="mx-auto h-6 w-6 text-stone-300 dark:text-stone-600" />
                  <p className="mt-1 font-serif font-bold text-stone-600 dark:text-stone-300 text-xs">Chưa có thông báo</p>
                </div>
              ) : (
                announcements.map((ann) => (
                  <div
                    key={ann.id}
                    className="rounded-md border border-slate-300 dark:border-white/10 bg-stone-50 dark:bg-stone-900/40 p-2 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="rounded bg-slate-100 dark:bg-white/10 px-1.5 py-0.5 text-[9.5px] font-mono font-bold text-slate-800 dark:text-slate-200 truncate border border-slate-300 dark:border-white/20">
                        {ann.targetLabel}
                      </span>
                      <span className="font-mono text-[9px] text-stone-400 shrink-0">
                        {ann.timestamp}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-stone-700 dark:text-stone-300 leading-snug font-medium line-clamp-2">
                      {ann.message}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Tab 3: Chat trực tiếp với sinh viên trong phòng */}
          {activeSideTab === 'chat' && (
            <InstructorRoomChat roomCode={chatRoomCode} />
          )}
        </div>
      </div>

      {/* ── 3. MODAL PHÓNG TO GIÁM SÁT CHI TIẾT SINH VIÊN (MÀN HÌNH + WEBCAM) ── */}
      {(() => {
        const liveFocusedStudent = focusedStudent
          ? camerasSource.find(
              (c) =>
                (focusedStudent.userId && c.userId === focusedStudent.userId) ||
                c.id === focusedStudent.id
            ) || focusedStudent
          : null;
        const liveFpsStudent = liveFocusedStudent
          ? (() => {
              const { camTrack, screenTrack } = resolveStudentTracks(liveFocusedStudent);
              const detectedFps = Math.round(
                Number(
                  camTrack?.mediaStreamTrack?.getSettings?.().frameRate ||
                    screenTrack?.mediaStreamTrack?.getSettings?.().frameRate ||
                    0
                )
              );
              return {
                ...liveFocusedStudent,
                fps: Number.isFinite(detectedFps) && detectedFps > 0 ? detectedFps : 0,
              };
            })()
          : null;
        const procCfg = (activeRoomSession?.proctoringConfig as any) || {};
        const envLabel =
          session.type === 'LAB'
            ? procCfg.lockdownFullscreen === true && procCfg.allowTabSwitch === false
              ? 'Khóa toàn màn hình (Chặn chuyển tab)'
              : procCfg.allowTabSwitch === false
              ? 'Thực hành giám sát (Chặn chuyển tab)'
              : 'Thực hành tự do (Cho phép chuyển tab)'
            : procCfg.allowTabSwitch === true
            ? 'Toàn màn hình (Cho phép tra cứu)'
            : procCfg.lockdownFullscreen === false
            ? 'Kiểm tra mở (Không khóa toàn màn hình)'
            : 'Khóa toàn màn hình (Chặn chuyển tab)';

        return (
          <StudentDetailModal
            isOpen={Boolean(liveFpsStudent)}
            onClose={() => setFocusedStudent(null)}
            student={liveFpsStudent}
            sessionType={session.type}
            requireCamera={session.requireCamera}
            environmentLabel={envLabel}
            isCameraExempt={Boolean(
              liveFpsStudent?.userId &&
                procCfg?.studentOverrides?.[String(liveFpsStudent.userId)]?.cameraExempt
            )}
            videoTrack={resolveStudentTracks(liveFpsStudent).camTrack}
            screenTrack={resolveStudentTracks(liveFpsStudent).screenTrack}
            onCaptureSnapshot={async (stu, snapshotBase64) => {
              if (!realRoomId || !stu.userId) return false;
              try {
                await fetchWithAuth('/api/v1/violations/ai-event', {
                  method: 'POST',
                  body: JSON.stringify({
                    room_id: realRoomId,
                    student_id: stu.userId,
                    violation_type: 'suspicious_object',
                    severity: 'low',
                    description: 'Giảng viên chụp ảnh bằng chứng trực tiếp khi giám sát.',
                    snapshot_url: snapshotBase64,
                  }),
                });
                setUnlockNotice(`Đã chụp và lưu ảnh bằng chứng cho ${stu.name}.`);
                setTimeout(() => setUnlockNotice(null), 3500);
                await syncTriggerRef.current?.();
                return true;
              } catch {
                return false;
              }
            }}
            onSendNotice={(studentId, studentName) => {
              handleOpenIndividualNotice(studentId, studentName);
            }}
            onUnlockStudent={(stu) => {
              void handleUnlockStudent(stu);
            }}
            onRecordViolation={async (studentId) => {
              if (realViolations !== null) {
                const targetStu = camerasSource.find(
                  (c) => c.id === studentId || String(c.userId) === String(studentId)
                );
                const pendingVio = realViolations.find(
                  (v) =>
                    v.status === 'pending' &&
                    (String(v.studentId) === String(targetStu?.userId) ||
                      String(v.studentId) === String(studentId) ||
                      v.studentName === targetStu?.name)
                );
                if (pendingVio) {
                  handleReviewViolation(pendingVio.id, 'record');
                  setUnlockNotice(`Đã lập biên bản vi phạm cho ${targetStu?.name || studentId}.`);
                  setTimeout(() => setUnlockNotice(null), 3500);
                  return;
                }
                if (realRoomId && targetStu?.userId) {
                  try {
                    await fetchWithAuth('/api/v1/violations/ai-event', {
                      method: 'POST',
                      body: JSON.stringify({
                        room_id: realRoomId,
                        student_id: targetStu.userId,
                        violation_type: 'suspicious_object',
                        severity: 'high',
                        description: 'Giảng viên lập biên bản vi phạm trực tiếp khi giám sát.',
                      }),
                    });
                    setUnlockNotice(`Đã lập biên bản vi phạm trực tiếp cho ${targetStu.name}.`);
                    setTimeout(() => setUnlockNotice(null), 3500);
                    await syncTriggerRef.current?.();
                  } catch {
                    setUnlockNotice(`Không thể lập biên bản cho ${targetStu.name}.`);
                    setTimeout(() => setUnlockNotice(null), 3500);
                  }
                  return;
                }
              }
              reviewViolation(studentId, 'record');
            }}
            onToggleCameraExempt={(stu, exempt) => {
              if (stu.userId) {
                void handleToggleStudentCameraExempt(stu.userId, exempt, stu.name);
              }
            }}
            onNextStudent={handleNextStudent}
            onPrevStudent={handlePrevStudent}
          />
        );
      })()}

      {activeRoomSession?.id && (
        <RoomAttendanceModal
          isOpen={isAttendanceModalOpen}
          onClose={() => setIsAttendanceModalOpen(false)}
          roomCode={activeRoomSession.id}
          roomTitle={activeRoomSession.title}
        />
      )}

      {realRoomId && (
        <LiveRoomConfigModal
          isOpen={isConfigModalOpen}
          onClose={() => setIsConfigModalOpen(false)}
          roomCode={activeRoomSession?.id || session.roomCode}
          initialConfig={{
            requireCamera: Boolean((activeRoomSession?.proctoringConfig as any)?.requireCamera ?? session.requireCamera),
            lockdownFullscreen: Boolean((activeRoomSession?.proctoringConfig as any)?.lockdownFullscreen),
            allowTabSwitch: (activeRoomSession?.proctoringConfig as any)?.allowTabSwitch ?? true,
            aiFaceDetection: Boolean((activeRoomSession?.proctoringConfig as any)?.aiFaceDetection),
            aiObjectDetection: Boolean((activeRoomSession?.proctoringConfig as any)?.aiObjectDetection),
            requireScreenShare: Boolean((activeRoomSession?.proctoringConfig as any)?.requireScreenShare),
            autoLock: (activeRoomSession?.proctoringConfig as any)?.autoLock !== false,
            maxTabSwitches:
              Number((activeRoomSession?.proctoringConfig as any)?.maxViolationsAllowed ?? (activeRoomSession?.proctoringConfig as any)?.maxTabSwitches) || 3,
          }}
          exemptStudents={Object.entries(
            ((activeRoomSession?.proctoringConfig as any)?.studentOverrides as Record<string, any>) || {}
          )
            .filter(([, v]) => Boolean(v?.cameraExempt))
            .map(([uid, v]) => {
              const matched = camerasSource.find((c) => String(c.userId) === String(uid));
              return {
                userId: Number(uid),
                name: matched?.name || `Sinh viên #${uid}`,
                id: matched?.id || uid,
                reason: v?.reason,
              };
            })}
          isSaving={isSavingConfig}
          onSaveConfig={handleSaveLiveRoomConfig}
          onRevokeExempt={(uid, name) => handleToggleStudentCameraExempt(uid, false, name)}
        />
      )}

      {/* ── 4. CÁC MODAL ĐIỀU KHIỂN: GIA HẠN & PHÁT THÔNG BÁO ── */}
      <ExtendSessionModal
        isOpen={isExtendModalOpen}
        onClose={() => setIsExtendModalOpen(false)}
        roomCode={activeRoomSession?.id || session.roomCode}
        currentRemainingMinutes={displayRemainingMinutes}
        onConfirm={(minutes, reason, notify) => {
          void handleExtendRoom(minutes, reason, notify);
        }}
      />

      <SendNotificationModal
        isOpen={isSendNoticeModalOpen}
        onClose={() => {
          setIsSendNoticeModalOpen(false);
          setTargetedStudent(null);
        }}
        studentsList={
          realStudents
            ? realStudents.map((s) => ({
                id: s.id,
                userId: s.userId,
                studentCode: s.id,
                name: s.name,
              }))
            : []
        }
        defaultTarget={
          targetedStudent
            ? {
                type: 'individual',
                studentId: targetedStudent.id,
                studentName: targetedStudent.name,
              }
            : undefined
        }
        onSend={handleSendNotice}
      />

      {/* ── MODAL DIALOG: XÁC NHẬN KẾT THÚC SỚM CA THỰC HÀNH ── */}
      {isEndLabModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md rounded-md border border-slate-300 bg-white p-6 shadow-2xl space-y-4 dark:border-white/10 dark:bg-neutral-900">
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Xác Nhận Kết Thúc Sớm Ca Thực Hành?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Bạn có chắc chắn muốn kết thúc ca thực hành <strong className="font-mono text-slate-900 dark:text-white">{activeRoomSession?.id || roomIdParam}</strong> ngay bây giờ không?
                </p>
              </div>
            </div>

            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 space-y-1.5 dark:border-white/10 dark:bg-white/[0.02] dark:text-slate-400">
              <p>• Phiên giám sát trực tiếp sẽ đóng lại.</p>
              <p>• Sinh viên trong phòng sẽ nhận thông báo giải tán phòng.</p>
              <p>• Lớp học phần sẽ được giải phóng để bạn có thể tạo ca học mới.</p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-white/10">
              <button
                type="button"
                disabled={isEndingLab}
                onClick={() => setIsEndLabModalOpen(false)}
                className="h-9 rounded-md border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer dark:border-white/10 dark:bg-neutral-900 dark:text-slate-300 dark:hover:bg-white/10 disabled:opacity-50"
              >
                Hủy Bỏ
              </button>
              <button
                type="button"
                disabled={isEndingLab}
                onClick={handleConfirmEndLab}
                className="system-primary-action h-9 inline-flex items-center gap-2 rounded-md bg-rose-700 hover:bg-rose-800 px-4 text-xs font-bold text-white shadow-2xs transition cursor-pointer disabled:opacity-50"
              >
                {isEndingLab ? (
                  <>
                    <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    <span>Đang kết thúc...</span>
                  </>
                ) : (
                  <>
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Xác Nhận Kết Thúc</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* MODAL DUYỆT BẰNG CHỨNG VI PHẠM CỦA SINH VIÊN */}
      {previewEvidenceViolation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-md border border-slate-300 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-neutral-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-300 dark:border-white/10 pb-3">
              <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
                <ShieldAlert className="h-5 w-5" />
                <h3 className="font-serif text-base font-bold text-slate-900 dark:text-white">
                  Thẩm định bằng chứng vi phạm
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewEvidenceViolation(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="rounded-md bg-slate-50 dark:bg-neutral-950 p-3.5 border border-slate-300 dark:border-white/10 text-xs space-y-1.5 font-mono">
              <div className="flex justify-between">
                <span className="text-slate-500">Sinh viên:</span>
                <span className="font-bold text-slate-900 dark:text-white">{previewEvidenceViolation.studentName} ({previewEvidenceViolation.studentId})</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Hành vi vi phạm:</span>
                <span className="font-bold text-rose-600 dark:text-rose-400">{previewEvidenceViolation.type}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Thời điểm ghi nhận:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">{previewEvidenceViolation.timestamp}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Mô tả chi tiết:</span>
                <span className="text-slate-700 dark:text-slate-300">{previewEvidenceViolation.description}</span>
              </div>
            </div>

            {/* Khung ảnh bằng chứng snapshot */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                <span>Ảnh chụp thực tế từ Webcam (AI Snapshot):</span>
                <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">Đã đối chiếu sinh trắc học</span>
              </p>
              <div className="relative aspect-video w-full overflow-hidden rounded-md border border-slate-300 bg-black flex items-center justify-center">
                {previewEvidenceViolation.snapshotUrl && !evidenceImgError ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewEvidenceViolation.snapshotUrl}
                    alt="Bằng chứng vi phạm"
                    className="h-full w-full object-contain"
                    onError={() => setEvidenceImgError(true)}
                  />
                ) : previewEvidenceViolation.snapshotUrl && evidenceImgError ? (
                  <div className="text-center p-6 text-amber-300 text-xs space-y-1">
                    <p className="font-semibold">Không thể tải ảnh bằng chứng (tệp ảnh không tồn tại hoặc phiên đăng nhập đã hết hạn).</p>
                  </div>
                ) : (
                  <div className="text-center p-6 text-slate-400 text-xs">
                    Không có ảnh chụp webcam tại thời điểm phát sinh sự kiện.
                  </div>
                )}
              </div>
            </div>

            {/* Các nút hành động duyệt */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-300 dark:border-white/10">
              <button
                type="button"
                onClick={() => setPreviewEvidenceViolation(null)}
                className="rounded-md border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5 cursor-pointer"
              >
                Đóng
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    handleReviewViolation(previewEvidenceViolation.id, 'dismiss');
                    setPreviewEvidenceViolation(null);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-neutral-800 dark:text-slate-300 dark:hover:bg-neutral-700 cursor-pointer"
                >
                  Bỏ qua vi phạm
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleReviewViolation(previewEvidenceViolation.id, 'record');
                    setPreviewEvidenceViolation(null);
                  }}
                  className="system-primary-action rounded-md bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 shadow-sm cursor-pointer"
                >
                  Xác nhận Lập biên bản
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Thông báo nổi góc dưới phải màn hình Giám sát của Giảng viên (chỉ render unlockNotice để tránh trùng toastNotice ở InstructorGlobalAlerts) */}
      {unlockNotice && (
        <div className="fixed bottom-6 right-6 z-50 flex max-w-sm items-center gap-2.5 rounded-lg border border-slate-700 bg-slate-900/95 px-4 py-3 text-xs font-semibold text-white shadow-2xl backdrop-blur-md">
          <Bell className="h-4 w-4 shrink-0 text-amber-300" />
          <span className="leading-snug">{unlockNotice}</span>
          <button
            type="button"
            onClick={() => setUnlockNotice(null)}
            className="ml-1 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Đóng thông báo"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

export default function InstructorMonitoringPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex h-64 items-center justify-center text-xs font-semibold text-slate-500">
          Đang tải trung tâm giám sát phòng thi...
        </div>
      }
    >
      <InstructorMonitoringContent />
    </React.Suspense>
  );
}
