'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { fetchWithAuth } from '@/services/apiClient';
import { isRoomCurrentlyRunning } from '@/components/instructor/classes/types';

export interface ViolationAlert {
  id: string;
  studentId: string;
  studentName: string;
  classCode: string;
  roomCode: string;
  type: string;
  severity: 'medium' | 'high' | 'critical';
  timestamp: string;
  description: string;
  status: 'pending' | 'warned' | 'recorded' | 'dismissed';
  snapshotUrl?: string | null;
}

export interface SentAnnouncement {
  id: string;
  targetType: 'all' | 'group' | 'individual';
  targetLabel: string;
  message: string;
  type: 'info' | 'warning' | 'time' | 'urgent';
  timestamp: string;
}

export interface SupportAlertItem {
  requestId: number;
  roomId: string;
  roomCode: string;
  studentId: number;
  studentName: string;
  studentCode: string;
  issueType: string;
  message: string;
  timestamp: string;
}

export interface MonitoringSessionInfo {
  id: string;
  roomCode: string;
  classCode: string;
  className: string;
  title: string;
  type: 'LAB' | 'EXAM';
  remainingMinutes: number;
  totalStudents: number;
  attendedStudents: number;
  isAiActive: boolean;
  requireCamera: boolean;
}

interface MonitoringContextType {
  session: MonitoringSessionInfo;
  setSessionType: (type: 'LAB' | 'EXAM') => void;
  setRequireCamera: (req: boolean) => void;
  violations: ViolationAlert[];
  supportRequests: SupportAlertItem[];
  announcements: SentAnnouncement[];
  activeToast: ViolationAlert | null;
  extendSession: (minutes: number, reason?: string, notify?: boolean) => void;
  sendAnnouncement: (
    targetType: 'all' | 'group' | 'individual',
    targetLabel: string,
    message: string,
    type: 'info' | 'warning' | 'time' | 'urgent',
    studentId?: string
  ) => void;
  dismissToast: () => void;
  reviewViolation: (id: string, action: 'warn' | 'record' | 'dismiss') => void;
  toastNotice: string | null;
  clearToastNotice: () => void;
  registerWsSender?: (fn: ((data: any) => void) | null) => void;
}

const MonitoringContext = createContext<MonitoringContextType | null>(null);

const EMPTY_SESSION: MonitoringSessionInfo = {
  id: '',
  roomCode: '',
  classCode: '',
  className: '',
  title: '',
  type: 'EXAM',
  remainingMinutes: 0,
  totalStudents: 0,
  attendedStudents: 0,
  isAiActive: false,
  requireCamera: false,
};

// TUÂN THỦ: Không theo dõi mic sinh viên!
// Hệ thống đã KHÓA TAB (Lockdown Mode): Sinh viên không thể mở tab khác hay mở ứng dụng ngoài một cách thông thường.
// Cảnh báo tập trung vào: Hành vi vật lý qua Camera (quay mặt, người thứ 2, dùng điện thoại) & Cố ý thoát chế độ toàn màn hình Fullscreen.
export function MonitoringProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<MonitoringSessionInfo>(EMPTY_SESSION);

  // Chuyển đổi giữa Buổi Lab và Buổi Kiểm Tra
  const setSessionType = useCallback((type: 'LAB' | 'EXAM') => {
    if (type === 'LAB') {
      setSession((prev) => ({
        ...prev,
        type: 'LAB',
        isAiActive: false, // Lab thì không cần AI
        requireCamera: false, // Camera tùy theo yêu cầu của GV
      }));
    } else {
      setSession((prev) => ({
        ...prev,
        type: 'EXAM',
        isAiActive: true, // Kiểm tra bắt buộc AI
        requireCamera: true, // Kiểm tra bắt buộc Camera
      }));
    }
  }, []);

  const setRequireCamera = useCallback((req: boolean) => {
    setSession((prev) => ({ ...prev, requireCamera: req }));
  }, []);

  const [violations, setViolations] = useState<ViolationAlert[]>([]);
  const [supportRequests, setSupportRequests] = useState<SupportAlertItem[]>([]);
  const [announcements, setAnnouncements] = useState<SentAnnouncement[]>([]);

  const [activeToast, setActiveToast] = useState<ViolationAlert | null>(null);
  const [toastNotice, setToastNotice] = useState<string | null>(null);

  // Nạp phòng đang diễn ra và danh sách cảnh báo vi phạm thật từ Backend API
  useEffect(() => {
    let isCancelled = false;

    async function syncActiveRoomAndViolations() {
      try {
        const rooms = await fetchWithAuth<any[]>('/api/v1/rooms');
        if (isCancelled || !Array.isArray(rooms)) return;

        const running = rooms.find((room) => isRoomCurrentlyRunning(room));
        if (!running) {
          // Chỉ dọn dẹp vi phạm nếu thực sự không còn phòng nào hoạt động
          setSession((prev) => ({
            ...EMPTY_SESSION,
            requireCamera: prev.requireCamera, // Bảo lưu lựa chọn camera của người dùng
          }));
          setViolations([]);
          setSupportRequests([]);
          setActiveToast(null);
          return;
        }

        const endTime = running.end_time ? new Date(String(running.end_time)).getTime() : NaN;
        const remainingMinutes = Number.isFinite(endTime)
          ? Math.max(0, Math.ceil((endTime - Date.now()) / 60000))
          : running.duration_minutes || 0;

        let parsedConfig: any = null;
        if (running.proctoring_config) {
          try {
            parsedConfig = typeof running.proctoring_config === 'string'
              ? JSON.parse(running.proctoring_config)
              : running.proctoring_config;
          } catch {}
        }

        setSession((prev) => ({
          ...prev,
          id: String(running.room_id),
          roomCode: running.room_code || '',
          classCode: running.class_code || '',
          className: running.class_name || running.room_name || '',
          title: running.room_name || '',
          type: running.room_type === 'exam' ? 'EXAM' : 'LAB',
          remainingMinutes,
          totalStudents: running.total_students ?? prev.totalStudents,
          attendedStudents: running.attended_students ?? prev.attendedStudents,
          // Giữ nguyên thiết lập camera người dùng đã chọn hoặc đọc từ cấu hình phòng
          requireCamera:
            prev.requireCamera !== undefined && prev.requireCamera !== false
              ? prev.requireCamera
              : parsedConfig?.requireCamera !== undefined
              ? Boolean(parsedConfig.requireCamera)
              : prev.requireCamera,
        }));

        if (running.room_id) {
          const roomViolations = await fetchWithAuth<any[]>(
            `/api/v1/violations/room/${running.room_id}`
          ).catch(() => []);
          if (!isCancelled && Array.isArray(roomViolations)) {
            const violationLabelMap: Record<string, string> = {
              phone_detected: 'Phát hiện điện thoại',
              looking_away: 'Quay đầu / Cúi mặt rời màn hình',
              camera_blocked: 'Che hoặc tắt camera',
              no_face_detected: 'Không thấy khuôn mặt',
              multiple_faces: 'Nhiều khuôn mặt',
              multiple_people: 'Nhiều người trong khung hình',
              face_mismatch: 'Khuôn mặt không khớp (Nghi vấn thi hộ)',
              tab_switch: 'Chuyển tab / Cửa sổ khác',
              fullscreen_exit: 'Thoát toàn màn hình',
              copy_paste: 'Dán mã nguồn (Paste)',
              suspicious_object: 'Vật thể / Màn hình khả nghi',
              time_exceeded: 'Vượt quá thời gian làm bài',
              inactive_30s: 'Không hoạt động quá 30 giây',
            };
            const mapped: ViolationAlert[] = roomViolations
              .filter((v: any) => String(v.severity || '').toLowerCase() !== 'low')
              .map((v: any) => ({
              id: String(v.violation_id),
              studentId: String(v.student_code || v.student_id),
              studentName: v.student_name || `Sinh viên #${v.student_id}`,
              classCode: running.class_code || 'Lớp HP',
              roomCode: running.room_code,
              type: violationLabelMap[v.violation_type] || v.violation_type || 'Vi phạm quy chế',
              severity:
                v.severity === 'critical'
                  ? 'critical'
                  : v.severity === 'high'
                  ? 'high'
                  : 'medium',
              timestamp: v.detected_at
                ? new Date(v.detected_at).toLocaleTimeString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })
                : '--:--',
              description: v.description || 'Phát hiện hành vi bất thường trong phòng thi.',
              status:
                v.review_status === 'confirmed'
                  ? 'recorded'
                  : v.review_status === 'warned'
                  ? 'warned'
                  : v.review_status === 'dismissed' || v.review_status === 'rejected'
                  ? 'dismissed'
                  : 'pending',
              snapshotUrl: v.snapshot_url || null,
            }));
            setViolations(mapped);
          }

          const openSupport = await fetchWithAuth<any[]>(
            `/api/v1/support/room/${running.room_id}?status=open`
          ).catch(() => []);
          if (!isCancelled && Array.isArray(openSupport)) {
            const mappedSupport: SupportAlertItem[] = openSupport.map((req: any) => ({
              requestId: Number(req.request_id),
              roomId: String(running.room_id),
              roomCode: running.room_code || '',
              studentId: Number(req.student_id || 0),
              studentName: req.student_name || `Sinh viên #${req.student_id || ''}`,
              studentCode: req.student_code || String(req.student_id || ''),
              issueType: req.issue_type || 'permission',
              message: req.sos_message || 'Sinh viên gửi yêu cầu hỗ trợ.',
              timestamp: req.sent_at
                ? new Date(req.sent_at).toLocaleTimeString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })
                : '--:--',
            }));
            setSupportRequests(mappedSupport);
          }
        }
      } catch {
        // Offline / chưa đăng nhập
      }
    }

    syncActiveRoomAndViolations();
    const interval = window.setInterval(syncActiveRoomAndViolations, 10000);
    return () => {
      isCancelled = true;
      window.clearInterval(interval);
    };
  }, []);

  // Đếm ngược mỗi phút
  useEffect(() => {
    const timer = setInterval(() => {
      setSession((prev) => ({
        ...prev,
        remainingMinutes: Math.max(0, prev.remainingMinutes - 1),
      }));
    }, 60000);
    return () => clearInterval(timer);
  }, []);

  // Gia hạn thời gian phòng tùy chỉnh
  const extendSession = useCallback(
    (minutes: number, reason?: string, notify: boolean = true) => {
      setSession((prev) => ({
        ...prev,
        remainingMinutes: prev.remainingMinutes + minutes,
      }));

      const noticeText = `Đã gia hạn thành công +${minutes} phút cho phòng ${session.roomCode}!`;
      setToastNotice(noticeText);
      setTimeout(() => setToastNotice(null), 4000);

      if (notify) {
        const annMsg = reason
          ? `Giảng viên đã gia hạn thêm ${minutes} phút làm bài. Lý do: ${reason}`
          : `Giảng viên đã gia hạn thêm ${minutes} phút làm bài cho cả phòng.`;

        const newAnn: SentAnnouncement = {
          id: `ANN-${Date.now().toString().slice(-4)}`,
          targetType: 'all',
          targetLabel: `Toàn bộ phòng thi (${session.attendedStudents} SV)`,
          message: annMsg,
          type: 'time',
          timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        };
        setAnnouncements((prev) => [newAnn, ...prev]);
      }
    },
    [session.roomCode, session.attendedStudents]
  );

  const wsSenderRef = useRef<((msg: any) => void) | null>(null);
  const registerWsSender = useCallback((fn: ((msg: any) => void) | null) => {
    wsSenderRef.current = fn;
  }, []);

  // Gửi thông báo đến sinh viên (Toàn bộ / Nhóm / Cá nhân)
  const sendAnnouncement = useCallback(
    (
      targetType: 'all' | 'group' | 'individual',
      targetLabel: string,
      message: string,
      type: 'info' | 'warning' | 'time' | 'urgent',
      studentId?: string
    ) => {
      const newAnn: SentAnnouncement = {
        id: `ANN-${Date.now().toString().slice(-4)}`,
        targetType,
        targetLabel,
        message,
        type,
        timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      };

      setAnnouncements((prev) => [newAnn, ...prev]);
      setToastNotice(`Đã gửi thông báo đến: ${targetLabel}`);
      setTimeout(() => setToastNotice(null), 3500);

      if (wsSenderRef.current) {
        try {
          wsSenderRef.current({
            type: 'announcement',
            target_type: targetType,
            target_id: studentId,
            target_label: targetLabel,
            message,
            notice_type: type,
            timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
          });
        } catch {
          // ignore ws error
        }
      }
    },
    []
  );

  const dismissToast = useCallback(() => {
    setActiveToast(null);
  }, []);

  const clearToastNotice = useCallback(() => {
    setToastNotice(null);
  }, []);

  // Xử lý vi phạm (đồng bộ lên Backend nếu là ID thật trong CSDL)
  const reviewViolation = useCallback(
    (id: string, action: 'warn' | 'record' | 'dismiss') => {
      setViolations((prev) =>
        prev.map((v) => {
          if (v.id === id) {
            return {
              ...v,
              status: action === 'warn' ? 'warned' : action === 'record' ? 'recorded' : 'dismissed',
            };
          }
          return v;
        })
      );

      if (/^\d+$/.test(id)) {
        const reviewStatus =
          action === 'record' ? 'confirmed' : action === 'warn' ? 'warned' : 'dismissed';
        fetchWithAuth(`/api/v1/violations/${id}/review`, {
          method: 'PATCH',
          body: JSON.stringify({ review_status: reviewStatus }),
        }).catch(() => null);
      }

      if (action === 'warn') {
        setToastNotice('Đã gửi cảnh báo nhắc nhở đến thí sinh.');
      } else if (action === 'record') {
        setToastNotice('Đã ghi nhận biên bản vi phạm vào báo cáo.');
      } else {
        setToastNotice('Đã bỏ qua cảnh báo.');
      }
      setTimeout(() => setToastNotice(null), 3000);

      if (activeToast?.id === id) {
        setActiveToast(null);
      }
    },
    [activeToast]
  );

  return (
    <MonitoringContext.Provider
      value={{
        session,
        setSessionType,
        setRequireCamera,
        violations,
        supportRequests,
        announcements,
        activeToast,
        extendSession,
        sendAnnouncement,
        dismissToast,
        reviewViolation,
        toastNotice,
        clearToastNotice,
        registerWsSender,
      }}
    >
      {children}
    </MonitoringContext.Provider>
  );
}

export function useMonitoring() {
  const context = useContext(MonitoringContext);
  if (!context) {
    throw new Error('useMonitoring must be used within a MonitoringProvider');
  }
  return context;
}
