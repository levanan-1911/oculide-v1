"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Calendar,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  Code2,
  Info,
  LoaderCircle,
  Lock,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Volume2,
} from "lucide-react";
import { fetchWithAuth, getAuthToken } from "@/services/apiClient";
import { useLiveKitRoom } from "@/hooks/useLiveKitRoom";
import LiveKitVideoFeed from "@/components/livekit/LiveKitVideoFeed";
import { buildRoomWebSocketUrl } from "@/utils/websocket";
import { resolveAutoLockPolicy } from "@/utils/proctoringCapture";

interface PendingExamSession {
  roomId?: number;
  roomCode?: string;
  examTitle?: string;
  subject?: string;
  duration?: number;
  startTime?: string;
  endTime?: string;
  roomType?: string;
  status?: string;
  isLate?: boolean;
  attendanceStatus?: string;
  proctoringConfig?: any;
  faceVerified?: boolean;
}

export default function StudentWaitingRoomPage() {
  const router = useRouter();
  const [session, setSession] = useState<PendingExamSession | null>(null);
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [studentProfile, setStudentProfile] = useState<{ name: string; studentId: string }>({
    name: "Sinh viên",
    studentId: "---",
  });

  const [roomStatus, setRoomStatus] = useState<string>("chua_mo");
  const [isLecturerUnlocked, setIsLecturerUnlocked] = useState(false);
  const [isRoomClosed, setIsRoomClosed] = useState(false);
  const [isLateEntry, setIsLateEntry] = useState(false);
  const [lateApprovalStatus, setLateApprovalStatus] = useState<string>("none");
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [isEntering, setIsEntering] = useState(false);
  const [hasTemplate, setHasTemplate] = useState(true);

  // Xác thực khuôn mặt AI ngay tại phòng chờ
  const [faceVerified, setFaceVerified] = useState(false);
  const [isVerifyingFace, setIsVerifyingFace] = useState(false);
  const [faceError, setFaceError] = useState<string | null>(null);
  const isVerifyingFaceRef = useRef(false);
  const faceVerifiedRef = useRef(false);

  // Xác định giảng viên có yêu cầu bắt buộc camera hay không (tính cả miễn camera cho SV hư cam)
  const isCameraExemptForMe = Boolean(
    currentUserId &&
      session?.proctoringConfig?.studentOverrides?.[String(currentUserId)]?.cameraExempt
  );
  const isCameraExplicitlyRequired =
    !isCameraExemptForMe &&
    (session?.proctoringConfig?.requireCamera === true ||
      session?.proctoringConfig?.webcam_required === true ||
      (session?.roomType === "exam" &&
        session?.proctoringConfig?.requireCamera !== false &&
        session?.proctoringConfig?.webcam_required !== false));
  const isCameraOffAllowed = !isCameraExplicitlyRequired;
  const needsFaceVerification = isCameraExplicitlyRequired && !faceVerified;
  const [isWaitingCamOff, setIsWaitingCamOff] = useState<boolean>(false);
  const waitingCamContainerRef = useRef<HTMLDivElement | null>(null);
  const [waitingPersonBoxes, setWaitingPersonBoxes] = useState<
    Array<{ x: number; y: number; w: number; h: number; confidence: number }>
  >([]);
  const [waitingPersonCount, setWaitingPersonCount] = useState<number>(0);

  // Yêu cầu miễn Camera từ phòng chờ (khi SV vào phòng chờ nhưng không có / hư camera)
  const [camExemptReqStatus, setCamExemptReqStatus] = useState<"idle" | "sending" | "sent" | "rejected">("idle");
  const [camExemptFeedback, setCamExemptFeedback] = useState<string | null>(null);

  // Kết nối LiveKit sớm ngay tại phòng chờ để đảm bảo luồng WebRTC trơn tru
  const {
    connectionState: livekitState,
    localVideoTrack,
    toggleCamera,
    errorMsg: livekitError,
  } = useLiveKitRoom({
    roomId: session?.roomId,
    mode: "publish",
    enabled: Boolean(session?.roomId),
    initialCameraEnabled: isCameraExplicitlyRequired,
  });

  const currentUserIdRef = useRef<number | null>(null);
  currentUserIdRef.current = currentUserId;
  const toggleCameraRef = useRef(toggleCamera);
  toggleCameraRef.current = toggleCamera;

  const handleToggleWaitingCam = async () => {
    if (!isCameraOffAllowed) return;
    const nextState = !isWaitingCamOff;
    setIsWaitingCamOff(nextState);
    await toggleCamera(!nextState);
  };

  const handleVerifyWaitingFace = async () => {
    if (isVerifyingFaceRef.current) return;
    const videoEl = waitingCamContainerRef.current?.querySelector("video") as HTMLVideoElement | null;
    if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
      setFaceError("Camera đang khởi động. Vui lòng chờ luồng hình ảnh hiển thị rồi thử lại.");
      return;
    }

    isVerifyingFaceRef.current = true;
    setIsVerifyingFace(true);
    setFaceError(null);

    try {
      const scale = Math.min(1, 640 / videoEl.videoWidth);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(videoEl.videoWidth * scale);
      canvas.height = Math.round(videoEl.videoHeight * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        setFaceError("Không thể chụp khung hình từ camera.");
        return;
      }
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      const b64 = canvas.toDataURL("image/jpeg", 0.7);

      const res = await fetchWithAuth<{
        verified?: boolean;
        person_count?: number;
        person_boxes?: Array<{ x: number; y: number; w: number; h: number; confidence: number }>;
        baseline_face_url?: string | null;
        message?: string;
      }>("/api/v1/violations/verify-face", {
        method: "POST",
        body: JSON.stringify({
          snapshot_data: b64,
          room_id: session?.roomId || undefined,
          enroll: true,
        }),
      });

      if (res) {
        setWaitingPersonBoxes(Array.isArray(res.person_boxes) ? res.person_boxes : []);
        setWaitingPersonCount(typeof res.person_count === "number" ? res.person_count : 0);
      }

      if (res?.verified) {
        faceVerifiedRef.current = true;
        setFaceVerified(true);
        setFaceError(null);
        try {
          const curSaved = sessionStorage.getItem("oculide_student_pending_exam");
          if (curSaved) {
            const curParsed = JSON.parse(curSaved);
            sessionStorage.setItem(
              "oculide_student_pending_exam",
              JSON.stringify({ ...curParsed, faceVerified: true })
            );
          }
        } catch {}
      } else {
        faceVerifiedRef.current = false;
        setFaceVerified(false);
        setFaceError(res?.message || "Không phát hiện khuôn mặt hợp lệ. Vui lòng nhìn thẳng vào camera.");
      }
    } catch (err) {
      setFaceError(err instanceof Error ? err.message : "Lỗi xác thực khuôn mặt AI. Vui lòng thử lại.");
    } finally {
      isVerifyingFaceRef.current = false;
      setIsVerifyingFace(false);
    }
  };

  // Quét YOLOv8 nhận diện người tại phòng chờ khi camera đang bật (tạm dừng khi đã xác thực AI)
  useEffect(() => {
    if (isWaitingCamOff || !localVideoTrack) {
      setWaitingPersonBoxes([]);
      setWaitingPersonCount(0);
      return;
    }
    let cancelled = false;
    let inFlight = false;
    let backoffUntil = 0;

    const scanWaitingPerson = async () => {
      if (
        cancelled ||
        inFlight ||
        isVerifyingFaceRef.current ||
        faceVerifiedRef.current ||
        Date.now() < backoffUntil
      ) {
        return;
      }
      const videoEl = waitingCamContainerRef.current?.querySelector("video") as HTMLVideoElement | null;
      if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) return;

      const scale = Math.min(1, 480 / videoEl.videoWidth);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(videoEl.videoWidth * scale);
      canvas.height = Math.round(videoEl.videoHeight * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      const b64 = canvas.toDataURL("image/jpeg", 0.65);

      inFlight = true;
      try {
        const res = await fetchWithAuth<{
          person_count?: number;
          person_boxes?: Array<{ x: number; y: number; w: number; h: number; confidence: number }>;
        }>("/api/v1/violations/verify-face", {
          method: "POST",
          body: JSON.stringify({ snapshot_data: b64, enroll: false }),
        });
        if (!cancelled && res) {
          setWaitingPersonBoxes(Array.isArray(res.person_boxes) ? res.person_boxes : []);
          setWaitingPersonCount(typeof res.person_count === "number" ? res.person_count : 0);
        }
      } catch (err) {
        if ((err as any)?.status === 429) {
          const waitMs = Math.max(15000, (Number((err as any)?.retryAfter) || 15) * 1000);
          backoffUntil = Date.now() + waitMs;
        }
      } finally {
        inFlight = false;
      }
    };

    const initialTimer = setTimeout(scanWaitingPerson, 1000);
    const interval = setInterval(scanWaitingPerson, 6000);
    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [isWaitingCamOff, localVideoTrack]);

  const [scheduleWindow, setScheduleWindow] = useState<{
    startTime?: string;
    endTime?: string;
    durationMinutes?: number;
  }>({});
  useEffect(() => {
    try {
      const savedData = sessionStorage.getItem("oculide_student_pending_exam");
      if (savedData) {
        const parsed = JSON.parse(savedData);
        setSession(parsed);
        if (parsed.faceVerified === true) {
          faceVerifiedRef.current = true;
          setFaceVerified(true);
        }

        // Đồng bộ cấu hình mới nhất từ backend (hỗ trợ miễn cam SV hư cam)
        if (parsed.roomId) {
          fetchWithAuth<any>(`/api/v1/rooms/${parsed.roomId}/config`)
            .then((cfgData) => {
              if (!cfgData?.proctoring_config) return;
              let liveCfg = cfgData.proctoring_config;
              if (typeof liveCfg === "string") {
                try {
                  liveCfg = JSON.parse(liveCfg);
                } catch {
                  liveCfg = null;
                }
              }
              if (!liveCfg || typeof liveCfg !== "object") return;
              setSession((prev) => (prev ? { ...prev, proctoringConfig: liveCfg } : prev));
              try {
                const curSaved = sessionStorage.getItem("oculide_student_pending_exam");
                if (curSaved) {
                  const curParsed = JSON.parse(curSaved);
                  sessionStorage.setItem(
                    "oculide_student_pending_exam",
                    JSON.stringify({ ...curParsed, proctoringConfig: liveCfg })
                  );
                }
              } catch {}
            })
            .catch(() => {});
        }

        // Kiểm tra xem thí sinh đã nộp bài phòng này chưa
        if (parsed.roomId && localStorage.getItem(`oculide_submitted_room_${parsed.roomId}`) === "true") {
          setHasSubmitted(true);
          setIsRoomClosed(true);
          return;
        }

        const savedStatus = String(parsed.status || '').toLowerCase();
        const savedEndTime = parsed.endTime ? Date.parse(parsed.endTime) : Number.NaN;
        const isWaitingStatus = ['chua_mo', 'waiting', 'scheduled'].includes(savedStatus);
        if (
          ['da_dong', 'da_huy', 'da_ket_thuc', 'completed', 'ended', 'closed', 'cancelled'].includes(savedStatus) ||
          (!isWaitingStatus && Number.isFinite(savedEndTime) && savedEndTime <= Date.now())
        ) {
          setIsRoomClosed(true);
        } else if (parsed.isLate || (parsed.status === "dang_dien_ra" || parsed.status === "in_progress")) {
          // Phòng chờ đã đóng khi ca thi/lớp bắt đầu; ghi nhận điểm danh muộn
          setRoomStatus("dang_dien_ra");
          setIsLateEntry(true);
        }
      }
      const rawUser = localStorage.getItem("oculide_user");
      if (rawUser) {
        const u = JSON.parse(rawUser);
        if (u.user_id) setCurrentUserId(Number(u.user_id));
        setStudentProfile({
          name: u.full_name || u.fullName || u.name || "Sinh viên",
          studentId:
            u.student_id ||
            u.identifier_code ||
            u.ma_dinh_danh ||
            u.student_code ||
            u.studentId ||
            u.userCode ||
            u.username ||
            "---",
        });
      }
    } catch {
      // Giữ giá trị mặc định nếu không đọc được
    }

    fetchWithAuth<{
      user_id: number;
      username?: string;
      full_name?: string;
      student_id?: string;
      identifier_code?: string;
      ma_dinh_danh?: string;
      student_code?: string;
    }>("/api/v1/auth/me")
      .then((me) => {
        if (me) {
          if (me.user_id) setCurrentUserId(Number(me.user_id));
          setStudentProfile((prev) => ({
            name: me.full_name || prev.name,
            studentId:
              me.student_id ||
              me.identifier_code ||
              me.ma_dinh_danh ||
              me.student_code ||
              prev.studentId,
          }));
        }
      })
      .catch(() => {});
  }, []);

  // Polling trạng thái bắt đầu thi thật từ Giảng viên
  useEffect(() => {
    const statusTarget = session?.roomCode || (session?.roomId ? String(session.roomId) : "");
    if (!statusTarget) return;

    let isCancelled = false;
    let backoffUntil = 0;
    const pollRoomStatus = async () => {
      if (Date.now() < backoffUntil) return;
      try {
        const res = await fetchWithAuth<{
          status: string;
          is_active: boolean;
          duration_minutes: number;
          start_time?: string;
          end_time: string;
          has_submitted?: boolean;
          is_late?: boolean;
          attendance_status?: string;
          late_approval_status?: string;
          has_template?: boolean;
        }>(`/api/v1/rooms/${encodeURIComponent(statusTarget)}/student-status`);

        if (isCancelled) return;
        setHasTemplate(res.has_template !== false);
        setScheduleWindow({
          startTime: res.start_time,
          endTime: res.end_time,
          durationMinutes: res.duration_minutes,
        });
        if (res.has_submitted) {
          setHasSubmitted(true);
          setIsRoomClosed(true);
          setIsLecturerUnlocked(false);
          setIsLateEntry(false);
          return;
        }
        const statusLower = String(res.status || '').toLowerCase();
        const isWaiting = ['chua_mo', 'waiting', 'scheduled'].includes(statusLower);
        const expired =
          ['da_dong', 'da_huy', 'da_ket_thuc', 'completed', 'ended', 'closed', 'cancelled'].includes(statusLower) ||
          !res.is_active ||
          (!isWaiting && Number.isFinite(Date.parse(res.end_time)) && Date.parse(res.end_time) <= Date.now());
        setRoomStatus(expired ? 'completed' : res.status);

        if (res.late_approval_status) {
          setLateApprovalStatus(res.late_approval_status);
        }

        if (expired) {
          setIsRoomClosed(true);
          setIsLecturerUnlocked(false);
          setIsLateEntry(false);
        } else if (res.status === "dang_dien_ra" || res.status === "in_progress") {
          if (res.is_late || res.attendance_status === "muon" || res.attendance_status === "cho_duyet_muon" || isLateEntry) {
            setIsLateEntry(true);
          } else {
            setIsLecturerUnlocked(true);
          }
        }
      } catch (err) {
        if ((err as any)?.status === 429) {
          const waitMs = Math.max(15000, (Number((err as any)?.retryAfter) || 15) * 1000);
          backoffUntil = Date.now() + waitMs;
        }
      }
    };

    pollRoomStatus();
    const interval = setInterval(pollRoomStatus, 5000);
    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, [session?.roomCode, session?.roomId, isLateEntry]);

  // Kết nối WebSocket tức thời ở phòng chờ để nhận duyệt/hủy miễn Camera ngay lập tức
  useEffect(() => {
    const rId = session?.roomId;
    const token = getAuthToken();
    if (!rId || !token || typeof window === "undefined") return;

    let cancelled = false;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(buildRoomWebSocketUrl(rId, token, "student"));
      ws.onmessage = (event) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(event.data);
          const uid = currentUserIdRef.current;

          const applyLiveCfg = (liveCfg: any) => {
            if (!liveCfg || typeof liveCfg !== "object") return;
            setSession((prev) => (prev ? { ...prev, proctoringConfig: liveCfg } : prev));
            try {
              const curSaved = sessionStorage.getItem("oculide_student_pending_exam");
              if (curSaved) {
                const curParsed = JSON.parse(curSaved);
                sessionStorage.setItem(
                  "oculide_student_pending_exam",
                  JSON.stringify({ ...curParsed, proctoringConfig: liveCfg })
                );
              }
            } catch {}
          };

          if (msg.type === "student_config_update") {
            if (msg.student_id && uid && Number(msg.student_id) !== Number(uid)) return;
            if (msg.proctoringConfig) applyLiveCfg(msg.proctoringConfig);
            if (msg.cameraExempt === true) {
              setCamExemptReqStatus("idle");
              setCamExemptFeedback("Giảng viên đã duyệt miễn Camera cho bạn!");
              toggleCameraRef.current(false).catch(() => {});
            } else if (msg.cameraExempt === false) {
              setCamExemptReqStatus("idle");
              setCamExemptFeedback("Giảng viên đã bật lại yêu cầu Camera cho bạn.");
              toggleCameraRef.current(true).catch(() => {});
            }
          } else if (msg.type === "room_config_update" && msg.proctoringConfig) {
            applyLiveCfg(msg.proctoringConfig);
            if (uid && msg.proctoringConfig?.studentOverrides?.[String(uid)]?.cameraExempt === true) {
              setCamExemptReqStatus("idle");
              setCamExemptFeedback("Giảng viên đã duyệt miễn Camera cho bạn!");
              toggleCameraRef.current(false).catch(() => {});
            }
          }
        } catch {}
      };
    } catch {}

    return () => {
      cancelled = true;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    };
  }, [session?.roomId]);

  // Polling dự phòng cấu hình miễn Camera khi đang ở phòng chờ chưa xác thực khuôn mặt
  useEffect(() => {
    const rId = session?.roomId;
    if (!rId || !isCameraExplicitlyRequired || isCameraExemptForMe || faceVerified) return;

    let cancelled = false;
    let backoffUntil = 0;

    const pollConfigAndCamRequests = async () => {
      if (cancelled || Date.now() < backoffUntil) return;
      try {
        const cfgData = await fetchWithAuth<any>(`/api/v1/rooms/${rId}/config`);
        if (cancelled) return;
        let liveCfg = cfgData?.proctoring_config;
        if (typeof liveCfg === "string") {
          try {
            liveCfg = JSON.parse(liveCfg);
          } catch {
            liveCfg = null;
          }
        }
        if (liveCfg && typeof liveCfg === "object") {
          setSession((prev) => (prev ? { ...prev, proctoringConfig: liveCfg } : prev));
          try {
            const curSaved = sessionStorage.getItem("oculide_student_pending_exam");
            if (curSaved) {
              const curParsed = JSON.parse(curSaved);
              sessionStorage.setItem(
                "oculide_student_pending_exam",
                JSON.stringify({ ...curParsed, proctoringConfig: liveCfg })
              );
            }
          } catch {}
          if (currentUserId && liveCfg?.studentOverrides?.[String(currentUserId)]?.cameraExempt) {
            setCamExemptReqStatus("idle");
            setCamExemptFeedback("Giảng viên đã duyệt miễn Camera cho bạn!");
            return;
          }
        }

        const myReqs = await fetchWithAuth<Array<{
          issue_type?: string;
          message?: string;
          status?: string;
        }>>(`/api/v1/support/my-requests?room_id=${rId}`);
        if (!cancelled && Array.isArray(myReqs)) {
          const latestCamReq = myReqs.find(
            (req) =>
              req.issue_type === "technical" ||
              String(req.message || "").toLowerCase().includes("camera") ||
              String(req.message || "").toLowerCase().includes("miễn cam")
          );
          if (latestCamReq) {
            const st = String(latestCamReq.status || "").toLowerCase();
            if (st === "open" || st === "in_progress") {
              setCamExemptReqStatus("sent");
            } else if (st === "rejected") {
              setCamExemptReqStatus("rejected");
              setCamExemptFeedback("Yêu cầu miễn Camera bị từ chối. Vui lòng thử bật lại camera.");
            }
          }
        }
      } catch (err: any) {
        if (err?.status === 429) {
          backoffUntil = Date.now() + Math.max(15000, (Number(err?.retryAfter) || 15) * 1000);
        }
      }
    };

    const timer = setInterval(pollConfigAndCamRequests, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [session?.roomId, isCameraExplicitlyRequired, isCameraExemptForMe, faceVerified, currentUserId]);

  const handleRequestWaitingCamExempt = async () => {
    if (!session?.roomId || camExemptReqStatus === "sending") return;
    setCamExemptReqStatus("sending");
    setCamExemptFeedback(null);
    try {
      await fetchWithAuth("/api/v1/support", {
        method: "POST",
        body: JSON.stringify({
          room_id: session.roomId,
          issue_type: "technical",
          message: "[Yêu cầu miễn Camera] Sinh viên không có camera hoặc webcam bị hỏng tại phòng chờ.",
        }),
      });
      setCamExemptReqStatus("sent");
      setCamExemptFeedback("Đã gửi yêu cầu miễn Camera tới Giảng viên — vui lòng chờ duyệt.");
    } catch (err: any) {
      setCamExemptReqStatus("idle");
      setCamExemptFeedback(err?.message || "Không thể gửi yêu cầu miễn Camera lúc này.");
    }
  };

  // Tự động chuyển vào phòng thi khi Giảng viên đã bấm Bắt đầu hoặc sinh viên vào muộn (chỉ chuyển khi đã xác thực khuôn mặt AI hoặc không bắt buộc cam)
  useEffect(() => {
    if ((isLecturerUnlocked || isLateEntry) && !isEntering && !needsFaceVerification) {
      const autoTimer = setTimeout(() => {
        setIsEntering(true);
        if (session?.roomId) {
          try {
            localStorage.setItem(`exam_start_timestamp_${session.roomId}`, String(Date.now()));
          } catch {}
        }
        router.push(session?.roomId ? `/student/exam-room?roomId=${session.roomId}` : "/student/exam-room");
      }, isLateEntry ? 2500 : 1500);
      return () => clearTimeout(autoTimer);
    }
  }, [isLecturerUnlocked, isLateEntry, isEntering, needsFaceVerification, router, session?.roomId]);

  // Xử lý Chuyển tiếp vào Màn hình Làm bài thi IDE
  const handleStartExam = () => {
    if (needsFaceVerification) {
      setFaceError("Vui lòng nhấn 'Xác thực khuôn mặt AI' bên phải trước khi vào làm bài.");
      return;
    }
    setIsEntering(true);
    if (session?.roomId) {
      try {
        localStorage.setItem(`exam_start_timestamp_${session.roomId}`, String(Date.now()));
      } catch {}
    }
    setTimeout(() => {
      router.push(session?.roomId ? `/student/exam-room?roomId=${session.roomId}` : "/student/exam-room");
    }, 500);
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-6">
      {/* Navigation Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <nav className="flex items-center gap-2 font-mono text-xs font-medium text-slate-500 dark:text-[#9F9690]">
            <Link href="/student" className="hover:text-slate-900 dark:hover:text-[#f0c2cf] transition">
              Sinh viên
            </Link>
            <span>/</span>
            <span className="text-slate-900 dark:text-[#f0c2cf] font-semibold">Phòng chờ thi</span>
          </nav>

          <h1 className="mt-2 text-2xl font-serif font-bold tracking-tight text-[#2A282D] dark:text-white sm:text-3xl">
            Phòng chờ phát đề thi trực tuyến
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-[#5A5555] dark:text-[#9F9690]">
            Thiết bị đã sẵn sàng. Vui lòng giữ nguyên màn hình trong khi chờ Giảng viên mở bài thi.
          </p>
        </div>

        <div className="inline-flex shrink-0 items-center gap-2 rounded-md border border-brand-300 bg-brand-50 px-3.5 py-2 text-xs font-serif font-semibold text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-[#f0c2cf]">
          <Radio size={16} className="text-brand-600 dark:text-[#f0c2cf]" />
          Trạng thái phòng: <b className="font-mono text-[#2A282D] dark:text-white">Đang trực tuyến</b>
        </div>
      </header>

      {/* Layout 2 Cột */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-stretch">
        {/* CỘT TRÁI: ĐỒNG HỒ ĐẾM NGƯỢC & NÚT VÀO THI (7/12) */}
        <section className="xl:col-span-7 flex flex-col justify-between rounded-md border border-slate-300 bg-white p-6 space-y-6 dark:border-white/10 dark:bg-neutral-900">
          <div className="flex items-center justify-between border-b border-slate-300 dark:border-white/10 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-md bg-brand text-white">
                <Code2 size={22} />
              </div>
              <div>
                <h2 className="font-serif text-base font-bold text-[#2A282D] dark:text-white">
                  {session?.examTitle || "Phòng thi & thực hành trực tuyến"}
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#9F9690]">
                  Môn học: <span className="font-semibold text-[#2A282D] dark:text-stone-300">{session?.subject || "Học phần thực hành"}</span>
                  {!isRoomClosed && <> · Mã phòng: <span className="font-mono font-bold text-slate-900 dark:text-[#f0c2cf]">{session?.roomCode || "—"}</span></>}
                </p>
                {(scheduleWindow.startTime || scheduleWindow.endTime || session?.endTime) && (
                  <p className="mt-1 text-xs text-slate-500 dark:text-[#9F9690] font-mono">
                    Thời gian:{" "}
                    <strong className="text-[#2A282D] dark:text-white">
                      {scheduleWindow.startTime
                        ? new Date(scheduleWindow.startTime).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })
                        : "—"}
                      {" – "}
                      {(scheduleWindow.endTime || session?.endTime)
                        ? new Date((scheduleWindow.endTime || session?.endTime)!).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })
                        : "—"}
                    </strong>
                    {scheduleWindow.startTime && (
                      <> ({new Date(scheduleWindow.startTime).toLocaleDateString("vi-VN")})</>
                    )}
                    {scheduleWindow.durationMinutes ? <> · {scheduleWindow.durationMinutes} phút</> : null}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Khung Trạng Thái Phòng Chờ Thực Tế */}
          <div className="flex flex-col items-center justify-center rounded-md border border-slate-300 bg-slate-50 p-8 text-center space-y-4 dark:border-white/10 dark:bg-neutral-950">
            <div className="inline-flex items-center gap-2 rounded bg-white dark:bg-neutral-900 px-3.5 py-1.5 text-xs font-mono font-bold text-slate-900 border border-slate-300 dark:border-white/10 dark:text-[#f0c2cf]">
              <Clock size={15} className="text-slate-900 dark:text-[#f0c2cf]" />
              <span>TRẠNG THÁI ĐỒNG BỘ PHÒNG THI</span>
            </div>

            {hasSubmitted ? (
              <div className="space-y-3">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-500/30">
                  <CheckCircle2 size={30} />
                </div>
                <h3 className="font-serif text-xl font-bold text-slate-900 dark:text-white">
                  Bạn đã hoàn thành và nộp bài thi
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 max-w-md mx-auto leading-relaxed">
                  Theo quy chế khảo thí, thí sinh không thể vào lại phòng thi sau khi đã nộp bài. Bạn có thể theo dõi tiến độ chấm điểm trong danh sách bài nộp.
                </p>
                <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
                  <Link
                    href="/student/submissions"
                    className="system-primary-action inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-5 py-2.5 font-serif text-xs font-bold text-white hover:bg-slate-800 transition"
                  >
                    Xem danh sách bài nộp
                    <ArrowRight size={14} />
                  </Link>
                  <Link
                    href="/student"
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-5 py-2.5 font-serif text-xs font-bold text-slate-800 hover:bg-slate-50 dark:border-white/10 dark:bg-neutral-900 dark:text-slate-200 transition"
                  >
                    Về trang tổng quan
                  </Link>
                </div>
              </div>
            ) : isLateEntry ? (
              <div className="space-y-3">
                <div className="inline-flex h-14 w-14 items-center justify-center rounded-md bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400 border border-amber-300 dark:border-amber-500/30">
                  <Clock size={30} />
                </div>
                <h3 className="font-serif text-xl font-bold text-slate-900 dark:text-white">
                  Phòng chờ đã đóng: Ca thi đang diễn ra
                </h3>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-amber-50 border border-amber-200 text-amber-800 dark:bg-amber-950/40 dark:border-amber-800/40 dark:text-amber-300 font-mono text-xs font-bold">
                  <AlertCircle size={14} />
                  <span>
                    {lateApprovalStatus === "approved"
                      ? "Trạng thái ghi nhận: ĐIỂM DANH MUỘN (ĐÃ DUYỆT)"
                      : "Trạng thái ghi nhận: VÀO TRỄ — CHỜ GIẢNG VIÊN DUYỆT"}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 max-w-md mx-auto leading-relaxed">
                  {lateApprovalStatus === "approved"
                    ? "Giảng viên đã duyệt yêu cầu vào phòng trễ. Bạn đang được chuyển tiếp vào không gian làm bài thi."
                    : "Phòng chờ đã đóng do ca thi đã bắt đầu. Bạn đang được chuyển sang màn hình gửi yêu cầu để Giảng viên xem xét duyệt vào phòng."}
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    disabled={needsFaceVerification}
                    onClick={handleStartExam}
                    className="system-primary-action inline-flex items-center gap-2 rounded-md bg-amber-600 hover:bg-amber-700 px-6 py-3 font-serif text-xs font-bold text-white shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition"
                  >
                    <span>
                      {needsFaceVerification
                        ? "Vui lòng xác thực khuôn mặt AI trước"
                        : lateApprovalStatus === "approved"
                        ? "VÀO LÀM BÀI THI NGAY"
                        : "TIẾP TỤC CHỜ DUYỆT VÀO PHÒNG"}
                    </span>
                    <ArrowRight size={16} />
                  </button>
                </div>
              </div>
            ) : isRoomClosed ? (
              <div className="space-y-3">
                <div className="inline-flex h-14 w-14 items-center justify-center rounded-md bg-slate-800/15 text-slate-800 dark:text-[#e5a9b9]">
                  <AlertCircle size={32} />
                </div>
                <h3 className="font-serif text-xl font-bold text-slate-800 dark:text-[#e5a9b9]">
                  Phòng thi đã kết thúc hoặc bị hủy
                </h3>
                <p className="text-xs text-slate-500">
                  Giảng viên đã đóng phòng chờ ({roomStatus}). Vui lòng liên hệ giảng viên hoặc tham gia phòng khác.
                </p>
                <button
                  type="button"
                  onClick={() => router.push("/student/exams")}
                  className="system-primary-action mt-2 inline-flex items-center gap-2 rounded-md bg-slate-900 px-5 py-2.5 font-serif text-xs font-bold text-white hover:bg-slate-800 cursor-pointer"
                >
                  Quay lại Cổng Tham Gia
                </button>
              </div>
            ) : !isLecturerUnlocked ? (
              <div className="space-y-3">
                <div className="inline-flex h-16 w-16 items-center justify-center rounded-md bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-200">
                  <LoaderCircle size={34} className="animate-spin" />
                </div>
                <h3 className="font-serif text-xl font-bold text-[#2A282D] dark:text-white">
                  Đang chờ Giảng viên điểm danh &amp; mở đề...
                </h3>
                <p className="text-xs text-[#5A5555] dark:text-[#9F9690] font-medium max-w-md mx-auto">
                  Hệ thống tự động kiểm tra tín hiệu mỗi 3 giây. Ngay khi Giảng viên bấm <strong>Bắt Đầu</strong>, bạn sẽ được đưa vào phòng thi tự động.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="inline-flex h-14 w-14 items-center justify-center rounded-md bg-emerald-100 text-emerald-700 font-bold text-xl dark:bg-emerald-950/40 dark:text-emerald-400">
                  <CheckCircle2 size={32} />
                </div>
                <h3 className="font-serif text-xl font-bold text-[#2A282D] dark:text-white">
                  Giảng viên đã mở đề thi!
                </h3>
                <p className="text-xs text-slate-500">
                  Đang chuyển bạn vào không gian làm bài trực tuyến Oculide...
                </p>
              </div>
            )}

            {/* Tiến trình giảng viên */}
            <div className="w-full max-w-md pt-2">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5 font-mono">
                <span className="flex items-center gap-1 font-medium">
                  <Radio size={13} className="text-brand-600 dark:text-[#f0c2cf]" /> Tín hiệu phòng thi
                </span>
                <span className="font-semibold text-[#2A282D] dark:text-white">
                  {isLecturerUnlocked ? "Đã duyệt 100%" : "Đang chờ Giảng viên phát đề..."}
                </span>
              </div>
              <div className="h-2 w-full rounded bg-stone-200 dark:bg-white/10 overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ${
                    isLecturerUnlocked ? "bg-emerald-600 w-full" : "bg-brand w-3/4"
                  }`}
                />
              </div>
            </div>
          </div>

          {/* Nút Bắt Đầu Làm Bài Thi */}
          <div className="space-y-3">
            <button
              type="button"
              disabled={!isLecturerUnlocked || isEntering || needsFaceVerification}
              onClick={handleStartExam}
              className="system-primary-action w-full flex items-center justify-center gap-2 rounded-md bg-slate-900 py-4 font-serif text-sm font-bold text-white shadow-2xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              {isEntering ? (
                <>
                  <LoaderCircle size={18} className="animate-spin" />
                  <span>Đang khởi tạo không gian IDE...</span>
                </>
              ) : needsFaceVerification ? (
                <>
                  <Lock size={18} />
                  <span>Vui lòng xác thực khuôn mặt AI bên phải...</span>
                </>
              ) : !isLecturerUnlocked ? (
                <>
                  <Lock size={18} />
                  <span>
                    {!hasTemplate
                      ? "Đã điểm danh · Chờ Giảng viên gán đề & mở phòng..."
                      : "Vui lòng chờ Giảng viên mở phòng thi..."}
                  </span>
                </>
              ) : (
                <>
                  <span>BẮT ĐẦU LÀM BÀI THI NGAY</span>
                  <ArrowRight size={18} />
                </>
              )}
            </button>

            {needsFaceVerification && !isRoomClosed && (
              <div className="rounded-md border border-indigo-300 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-200 flex items-start gap-2">
                <Sparkles size={15} className="shrink-0 mt-0.5" />
                <span>
                  Bạn đã vào phòng chờ và có thể bấm <strong>Xác thực khuôn mặt AI</strong> ngay ở khung camera bên phải mà không cần chờ Giảng viên mở phòng.
                </span>
              </div>
            )}

            {!hasTemplate && !isLecturerUnlocked && !isRoomClosed && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 flex items-start gap-2">
                <Info size={15} className="shrink-0 mt-0.5" />
                <span>
                  Bạn đã được điểm danh. Giảng viên đang hoàn tất gán đề thi cho phòng chờ này — vui lòng giữ nguyên màn hình, hệ thống sẽ tự mở khi sẵn sàng.
                </span>
              </div>
            )}

            <p className="text-center font-mono text-[11px] text-slate-500">
              Nhấn vào nút trên để vào giao diện IDE lập trình và bắt đầu tính giờ làm bài.
            </p>
          </div>
        </section>

        {/* CỘT PHẢI: XÁC THỰC AI & QUY CHẾ THI (5/12) */}
        <section className="xl:col-span-5 space-y-5 flex flex-col justify-between">
          {/* Thẻ Thí sinh đã xác thực AI */}
          <div className="rounded-md border border-slate-300 bg-white p-5 space-y-4 dark:border-white/10 dark:bg-neutral-900">
            <div className="flex items-center gap-3 border-b border-slate-300 dark:border-white/10 pb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-200 font-bold text-xs">
                <UserCheck size={20} />
              </div>
              <div>
                <h3 className="font-serif text-sm font-bold text-[#2A282D] dark:text-white">Thí sinh đã xác thực</h3>
                <p className="text-xs text-slate-500">Hồ sơ khớp dữ liệu AI Proctoring</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-md bg-slate-50 dark:bg-neutral-950 border border-slate-300 dark:border-white/10 p-3 space-y-1">
                <span className="text-slate-500 text-[11px]">Họ và tên</span>
                <p className="font-serif font-bold text-[#2A282D] dark:text-white">{studentProfile.name}</p>
              </div>
              <div className="rounded-md bg-slate-50 dark:bg-neutral-950 border border-slate-300 dark:border-white/10 p-3 space-y-1">
                <span className="text-slate-500 text-[11px]">Mã sinh viên</span>
                <p className="font-mono font-bold text-slate-900 dark:text-[#f0c2cf]">{studentProfile.studentId}</p>
              </div>
              <div className="rounded-md bg-slate-50 dark:bg-neutral-950 border border-slate-300 dark:border-white/10 p-3 space-y-1">
                <span className="text-slate-500 text-[11px]">AI Face ID</span>
                {isCameraExemptForMe || !isCameraExplicitlyRequired ? (
                  <p className="font-mono font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                    <CheckCircle2 size={13} /> {isCameraExemptForMe ? "Đã miễn camera" : "Không bắt buộc"}
                  </p>
                ) : faceVerified ? (
                  <p className="font-mono font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 size={13} /> Đã xác thực hợp lệ
                  </p>
                ) : (
                  <p className="font-mono font-bold text-amber-600 dark:text-amber-400 flex items-center gap-1">
                    <AlertCircle size={13} /> Chưa xác thực
                  </p>
                )}
              </div>
              <div className="rounded-md bg-slate-50 dark:bg-neutral-950 border border-slate-300 dark:border-white/10 p-3 space-y-1">
                <span className="text-slate-500 text-[11px]">Thời lượng thi</span>
                <p className="font-mono font-bold text-[#2A282D] dark:text-white">{session?.duration || 60} phút</p>
              </div>
            </div>
          </div>

          {/* LiveKit Video Feed Preview kết nối sớm tại phòng chờ */}
          <div className="rounded-md border border-slate-300 bg-white p-4 space-y-3 dark:border-white/10 dark:bg-neutral-900">
            <div className="flex items-center justify-between border-b border-slate-300 dark:border-white/10 pb-2.5">
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${
                  livekitState === 'connected' ? 'bg-emerald-500 animate-pulse' : livekitState === 'connecting' ? 'bg-amber-500 animate-pulse' : 'bg-slate-400'
                }`} />
                <h3 className="font-serif text-xs font-bold text-[#2A282D] dark:text-white">
                  Luồng truyền hình LiveKit WebRTC
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/10">
                  {livekitState === 'connected' ? 'Đã kết nối' : livekitState === 'connecting' ? 'Đang kết nối...' : 'Chờ phòng'}
                </span>
                {isCameraOffAllowed && (
                  <button
                    type="button"
                    onClick={handleToggleWaitingCam}
                    className={`flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold transition border cursor-pointer ${
                      !isWaitingCamOff && localVideoTrack
                        ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300"
                        : "border-slate-300 bg-slate-100 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-400"
                    }`}
                    title={!isWaitingCamOff ? "Tắt Camera (Giảng viên không bắt buộc)" : "Bật Camera"}
                  >
                    {!isWaitingCamOff && localVideoTrack ? <Camera size={12} /> : <CameraOff size={12} />}
                    <span>{!isWaitingCamOff && localVideoTrack ? "Tắt Cam" : "Bật Cam"}</span>
                  </button>
                )}
              </div>
            </div>

            <div
              ref={waitingCamContainerRef}
              className="relative h-44 w-full overflow-hidden rounded-md border border-slate-300 bg-neutral-950 dark:border-white/10 flex items-center justify-center"
            >
              {!isWaitingCamOff && localVideoTrack ? (
                <>
                  <LiveKitVideoFeed track={localVideoTrack} muted className="h-full w-full object-cover" />
                  {/* Trạng thái nhận diện người YOLOv8 tại phòng chờ */}
                  <div className="pointer-events-none absolute inset-0">
                    <div className="absolute top-2 left-2 rounded bg-black/70 px-2 py-0.5 text-[9px] font-mono font-bold text-white">
                      {waitingPersonCount > 1 ? (
                        <span className="text-rose-400">YOLO: {waitingPersonCount} người (Cảnh báo)</span>
                      ) : waitingPersonCount === 1 ? (
                        <span className="text-emerald-400">YOLO: 1 người · Hợp lệ</span>
                      ) : (
                        <span className="text-amber-300">YOLO: Đang quét...</span>
                      )}
                    </div>
                  </div>
                </>
              ) : isWaitingCamOff || isCameraOffAllowed ? (
                <div className="flex flex-col items-center justify-center gap-1.5 text-slate-400 p-4 text-center">
                  <CameraOff size={24} className="text-slate-500" />
                  <p className="text-xs font-serif font-bold text-slate-300">Camera đang tắt</p>
                  <p className="text-[10px] text-slate-500">Giảng viên không yêu cầu bắt buộc bật camera</p>
                  {isCameraOffAllowed && (
                    <button
                      type="button"
                      onClick={handleToggleWaitingCam}
                      className="mt-1 rounded bg-stone-800 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-stone-700 transition cursor-pointer"
                    >
                      Bật Camera
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 text-slate-400 p-4 text-center">
                  <LoaderCircle size={24} className="animate-spin text-brand-500" />
                  <p className="text-xs font-mono">Đang khởi tạo kết nối LiveKit...</p>
                  {livekitError && <p className="text-[10px] text-rose-400">{livekitError}</p>}
                </div>
              )}

              {/* Tag trạng thái góc dưới */}
              <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded bg-black/70 backdrop-blur-xs px-2 py-0.5 text-[9px] font-mono text-white">
                <Radio size={10} className={livekitState === 'connected' ? 'text-emerald-400' : 'text-amber-400'} />
                <span>SFU: {livekitState === 'connected' ? 'Sẵn sàng' : 'Khởi tạo'}</span>
              </div>
            </div>

            {isCameraExplicitlyRequired && !isWaitingCamOff && (
              <div className="space-y-2">
                {faceError && (
                  <p className="rounded border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                    {faceError}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-[#9F9690]">
                    {faceVerified
                      ? "Khuôn mặt đã được AI xác thực sẵn sàng."
                      : "Xác thực khuôn mặt ngay tại phòng chờ:"}
                  </span>
                  <button
                    type="button"
                    onClick={handleVerifyWaitingFace}
                    disabled={isVerifyingFace || !localVideoTrack}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 font-serif text-xs font-bold transition disabled:opacity-50 cursor-pointer ${
                      faceVerified
                        ? "border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : "bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900"
                    }`}
                  >
                    {isVerifyingFace ? (
                      <>
                        <LoaderCircle size={13} className="animate-spin" />
                        <span>Đang xác thực...</span>
                      </>
                    ) : faceVerified ? (
                      <>
                        <RefreshCw size={13} />
                        <span>Quét lại khuôn mặt</span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={13} />
                        <span>Xác thực khuôn mặt AI</span>
                      </>
                    )}
                  </button>
                </div>

                {isCameraExplicitlyRequired && !isCameraExemptForMe && (!localVideoTrack || livekitError || !faceVerified) && session?.roomId && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 dark:border-amber-500/30 dark:bg-amber-500/10">
                    <span className="text-[11px] text-amber-900 dark:text-amber-200">
                      Không có hoặc hư camera?
                    </span>
                    <button
                      type="button"
                      disabled={camExemptReqStatus === "sending" || camExemptReqStatus === "sent"}
                      onClick={handleRequestWaitingCamExempt}
                      className="inline-flex items-center gap-1.5 rounded bg-amber-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-amber-700 disabled:opacity-60 transition cursor-pointer"
                    >
                      {camExemptReqStatus === "sending" ? (
                        <LoaderCircle size={12} className="animate-spin" />
                      ) : (
                        <Send size={12} />
                      )}
                      <span>
                        {camExemptReqStatus === "sent"
                          ? "Đã gửi yêu cầu miễn Cam"
                          : "Yêu cầu miễn Camera"}
                      </span>
                    </button>
                  </div>
                )}

                {camExemptFeedback && (
                  <p className="rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    {camExemptFeedback}
                  </p>
                )}
              </div>
            )}

            <p className="text-[11px] text-slate-500 dark:text-[#9F9690] leading-relaxed">
              {isCameraOffAllowed
                ? "💡 Phòng thi này không bắt buộc bật Camera. Bạn có thể chủ động tắt hoặc bật camera theo nhu cầu."
                : "💡 LiveKit được kết nối trước ngay tại phòng chờ để đảm bảo hình ảnh mượt mà, không bị gián đoạn khi bắt đầu thi."}
            </p>
          </div>

          {/* Quy chế thi quan trọng */}
          <div className="rounded-md border border-slate-300 bg-slate-900/5 p-5 space-y-3 dark:border-white/10 dark:bg-slate-900/15">
            <div className="flex items-center gap-2 text-slate-900 dark:text-[#f0c2cf]">
              <AlertCircle size={18} className="text-slate-900 dark:text-[#f0c2cf] shrink-0" />
              <h3 className="font-serif font-bold text-xs sm:text-sm">Quy chế giám sát AI cần lưu ý:</h3>
            </div>

            <ul className="space-y-2 text-xs text-[#5A5555] dark:text-stone-300 leading-relaxed list-disc pl-4">
              <li>
                Không được rời khỏi màn hình làm bài thi. <strong>Thoát tab lần đầu</strong> sẽ nhận nhắc nhở tức thì; từ <strong>lần thứ 2 trở đi</strong> hệ thống lập tức ghi nhận vi phạm.
              </li>
              <li>
                Hệ thống <strong>cho phép sao chép và dán tối đa 5 dòng</strong> mỗi lần trong trình soạn code; dán vượt quá 5 dòng sẽ bị chặn và ghi nhận cảnh báo.
              </li>
              <li>
                {(() => {
                  const lockPol = resolveAutoLockPolicy(
                    session?.roomType === "lab" ? "lab" : "exam",
                    session?.proctoringConfig
                  );
                  if (!lockPol.isAutoLockEnabled) {
                    return (
                      <>Phòng đang ở chế độ thực hành không tự khóa theo số lần chuyển tab; tuy nhiên hành vi gian lận vẫn được lưu nhật ký gửi Giảng viên.</>
                    );
                  }
                  return (
                    <>
                      Nếu vi phạm quá <strong>{lockPol.maxViolationsAllowed} lần</strong> (hoặc phát hiện <strong>khuôn mặt xa lạ</strong> không khớp người đã xác thực), bài thi sẽ bị <strong>Tạm khóa</strong> và cần Giảng viên mở khóa.
                    </>
                  );
                })()}
              </li>
            </ul>
          </div>
        </section>
      </div>

      <footer className="pt-2 text-center font-mono text-xs text-slate-500">
        Oculide · Hệ thống thi lập trình trực tuyến chuẩn học thuật
      </footer>
    </div>
  );
}