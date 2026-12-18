"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import Link from "next/link";
import { useLiveKitRoom } from "@/hooks/useLiveKitRoom";
import { useExamCountdown } from "@/hooks/exam/useExamCountdown";
import { useCameraProctoring } from "@/hooks/exam/useCameraProctoring";
import { useRoomSessionSync } from "@/hooks/exam/useRoomSessionSync";
import { useAutoSaveDraft } from "@/hooks/exam/useAutoSaveDraft";
import LiveKitVideoFeed from "@/components/livekit/LiveKitVideoFeed";
import { ensureValidAccessToken, fetchWithAuth, getAuthToken } from "@/services/apiClient";
import { ProctoringClient } from "@/utils/proctorClient";
import { buildRoomWebSocketUrl } from "@/utils/websocket";
import {
  captureScreenSnapshotFromSources,
  captureVideoSnapshot,
  countFullscreenExitViolations,
  getViolationStorageKeys,
  normalizeExamRoomType,
  resolveAutoLockPolicy,
  summarizeCountedViolations,
} from "@/utils/proctoringCapture";
import CodeAutocompletePopup from "@/components/exam/CodeAutocompletePopup";
import {
  MAX_ALLOWED_PASTE_LINES,
  applyAutoCloseOrSmartKey,
  countPasteLines,
  extractCurrentWordPrefix,
  getCodeSuggestions,
  type CodeSuggestionItem,
} from "@/utils/codeEditorAssist";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CameraOff,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  CopyX,
  Eye,
  FileCode,
  FileText,
  HelpCircle,
  KeyRound,
  LoaderCircle,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  PhoneOff,
  Play,
  RotateCcw,
  Scan,
  Send,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unlock,
  UserCheck,
  UserX,
  XCircle,
  Sun,
  Moon,
  ChevronDown,
  ChevronUp,
  BellRing,
  X
} from "lucide-react";

// Cấu trúc khởi tạo ban đầu rỗng khi chờ dữ liệu đề thi từ Backend
const initialEmptyExam: ExamData = {
  id: "",
  title: "Đang tải đề thi...",
  subject: "Phòng thi trực tuyến",
  durationMinutes: 60,
  roomCode: "",
  problems: [],
};

type ExamState = "doing" | "confirm_submit" | "completed";

interface ExamTestcase {
  id: number;
  input: string;
  expectedOutput: string;
}

interface ExamProblem {
  id: string;
  question_id?: number;
  title: string;
  points: number;
  language: string;
  description: string;
  testcases: ExamTestcase[];
  initialCode: string;
}

interface ExamData {
  id: string;
  title: string;
  subject: string;
  durationMinutes: number;
  roomCode: string;
  problems: ExamProblem[];
}

function normalizeExamLanguage(language?: string): "cpp" | "python" | "java" {
  const lang = (language || "").toLowerCase().trim();
  if (lang === "py" || lang.includes("python")) return "python";
  if (lang.includes("java") && !lang.includes("script")) return "java";
  return "cpp";
}

function getInitialCodeTemplate(language: string): string {
  const lang = normalizeExamLanguage(language);
  if (lang === "python") {
    return "# Viết mã nguồn Python của bạn tại đây\nimport sys\n\ndef main():\n    pass\n\nif __name__ == '__main__':\n    main()\n";
  }
  if (lang === "java") {
    return "import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // Viết mã nguồn Java của bạn tại đây\n    }\n}\n";
  }
  return "#include <iostream>\nusing namespace std;\n\nint main() {\n    // Viết mã nguồn của bạn tại đây\n    return 0;\n}\n";
}

export default function ExamWorkspacePage() {
  const [theme, setTheme] = useState<"dark" | "light">("light");
  const [mounted, setMounted] = useState(false);
  const [examState, setExamState] = useState<ExamState>("doing");
  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [roomCodeForStatus, setRoomCodeForStatus] = useState<string>("");
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [lateApprovalState, setLateApprovalState] = useState<'none' | 'pending' | 'rejected'>('none');
  const [examContentReloadKey, setExamContentReloadKey] = useState<number>(0);
  const [examRoomType, setExamRoomType] = useState<'lab' | 'exam'>('lab');
  const [proctoringConfig, setProctoringConfig] = useState<any>(null);
  const isLabSession = examRoomType === "lab";

  const isCameraExemptForMe = Boolean(
    currentUserId && proctoringConfig?.studentOverrides?.[String(currentUserId)]?.cameraExempt
  );

  // Giảng viên không yêu cầu camera nếu:
  // - Sinh viên đang được miễn camera riêng (hư cam / sự cố)
  // - proctoringConfig có requireCamera === false hoặc webcam_required === false
  // - Hoặc phòng lab mà không có cấu hình bắt buộc requireCamera === true
  const isCameraExplicitlyRequired =
    !isCameraExemptForMe &&
    (proctoringConfig?.requireCamera === true ||
      proctoringConfig?.webcam_required === true ||
      (examRoomType === "exam" && proctoringConfig?.requireCamera !== false && proctoringConfig?.webcam_required !== false));
  const isCameraOffAllowed = !isCameraExplicitlyRequired;

  // Tại phòng thực hành / phòng thi: Cho phép cấu hình trực tiếp tắt/bật chia sẻ màn hình khi cần xử lý sự cố
  const isScreenShareRequired = proctoringConfig?.requireScreenShare !== false;

  // Cấu hình Chặn tab / Thoát phòng từ Giảng viên (tùy cấu hình giảng viên có chặn tab hay không)
  const shouldBlockTabSwitch = Boolean(
    proctoringConfig?.blockTabSwitch === true ||
    proctoringConfig?.allowTabSwitch === false ||
    (examRoomType === "exam" && proctoringConfig?.allowTabSwitch !== true)
  );
  const [isUserCameraOff, setIsUserCameraOff] = useState<boolean>(false);
  const [examCamExemptReqStatus, setExamCamExemptReqStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [examData, setExamData] = useState<ExamData>(initialEmptyExam);
  const [isLoadingExam, setIsLoadingExam] = useState<boolean>(true);
  const [examErrorMessage, setExamErrorMessage] = useState<string | null>(null);
  const [examErrorCode, setExamErrorCode] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [customRunOutput, setCustomRunOutput] = useState<{
    stdout: string;
    error: string | null;
    time: string;
  } | null>(null);

  // Lưu trữ kết quả chấm điểm thật phòng Lab từ Docker Sandbox / Celery
  const [labGradingResult, setLabGradingResult] = useState<{
    loading: boolean;
    score10: number | null;
    scorePercentage: number | null;
    status: string;
    details?: string;
  } | null>(null);

  // PIP Camera minimization & draggable position state
  const [isCameraExpanded, setIsCameraExpanded] = useState(true);
  const [cameraOffset, setCameraOffset] = useState({ x: 0, y: 0 });
  const [isDraggingCamera, setIsDraggingCamera] = useState(false);
  const cameraDragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    if (!isDraggingCamera) return;

    const handlePointerMove = (e: PointerEvent) => {
      if (!cameraDragRef.current) return;
      const dx = e.clientX - cameraDragRef.current.startX;
      const dy = e.clientY - cameraDragRef.current.startY;
      const maxLeft = -(window.innerWidth - 190);
      const maxTop = -(window.innerHeight - 150);
      const nextX = Math.max(maxLeft, Math.min(16, cameraDragRef.current.originX + dx));
      const nextY = Math.max(maxTop, Math.min(220, cameraDragRef.current.originY + dy));
      setCameraOffset({ x: nextX, y: nextY });
    };

    const handlePointerUp = () => {
      setIsDraggingCamera(false);
      cameraDragRef.current = null;
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [isDraggingCamera]);

  useEffect(() => {
    setMounted(true);
    const saved = localStorage.getItem("oculide_theme") as "dark" | "light" | null;
    const initial = saved || "light";
    setTheme(initial);
    applyTheme(initial);
  }, []);

  const applyTheme = (t: "dark" | "light") => {
    const html = document.documentElement;
    if (t === "dark") {
      html.classList.add("dark");
      html.setAttribute("data-theme", "dark");
    } else {
      html.classList.remove("dark");
      html.setAttribute("data-theme", "light");
    }
  };

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("oculide_theme", next);
    applyTheme(next);
  };

  useEffect(() => {
    try {
      const rawUser = localStorage.getItem("oculide_user");
      if (rawUser) {
        const parsedUser = JSON.parse(rawUser);
        if (parsedUser?.user_id) setCurrentUserId(Number(parsedUser.user_id));
      }
      const raw = sessionStorage.getItem("oculide_student_pending_exam");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.roomId) setActiveRoomId(Number(parsed.roomId));
        if (parsed.roomCode) setRoomCodeForStatus(String(parsed.roomCode));
        if (parsed.roomType || parsed.sessionType) {
          setExamRoomType(normalizeExamRoomType(parsed.roomType, parsed.sessionType));
        }
        if (parsed.proctoringConfig) setProctoringConfig(parsed.proctoringConfig);
      }
    } catch {
      // ignore
    }

    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const qRoomId = params.get("roomId") || params.get("room_id");
      const qRoomCode = params.get("room") || params.get("code") || params.get("roomCode");
      if (qRoomId && !isNaN(Number(qRoomId))) {
        setActiveRoomId(Number(qRoomId));
      } else if (qRoomCode) {
        void fetchWithAuth<any>(`/api/v1/rooms/public/${encodeURIComponent(qRoomCode)}`)
          .then((res) => {
            if (res?.room_id) setActiveRoomId(Number(res.room_id));
          })
          .catch(() => {});
      }
    }
  }, []);

  useEffect(() => {
    if (!activeRoomId) return;

    // Kiểm tra xem thí sinh đã nộp bài thi cho phòng này từ trước hay chưa
    const alreadySubmittedLocal = localStorage.getItem(`oculide_submitted_room_${activeRoomId}`) === "true";
    if (alreadySubmittedLocal) {
      setExamState("completed");
      return;
    }

    let cancelled = false;
    async function loadExamContent() {
      setIsLoadingExam(true);
      setExamErrorMessage(null);
      setExamErrorCode(null);
      try {
        const data = await fetchWithAuth<any>(`/api/v1/rooms/${activeRoomId}/exam-content`);
        if (cancelled || !data) return;
        setExamRoomType(normalizeExamRoomType(data.room_type, data.session_type));
        if (data.room_code) setRoomCodeForStatus(String(data.room_code));
        setLateApprovalState('none');
        if (data.proctoring_config) {
          let parsedConfig = data.proctoring_config;
          if (typeof parsedConfig === 'string') {
            try {
              parsedConfig = JSON.parse(parsedConfig);
            } catch {}
          }
          setProctoringConfig(parsedConfig);
        }

        if (Array.isArray(data.questions) && data.questions.length > 0) {
          const mappedProblems: ExamProblem[] = data.questions.map((q: {
            id?: string;
            question_id?: number;
            title?: string;
            max_points?: number;
            programming_language?: string;
            description?: string;
            test_cases?: Array<{ input?: string; inputData?: string; expectedOutput?: string }>;
          }) => {
            const lang = normalizeExamLanguage(q.programming_language);
            return {
              id: q.id || String(q.question_id),
              question_id: q.question_id,
              title: q.title || "Câu hỏi lập trình",
              points: q.max_points ?? 10,
              language: lang,
              description: q.description || "",
              testcases: (q.test_cases || []).map((tc, idx) => ({
                id: idx + 1,
                input: tc.input ?? tc.inputData ?? "",
                expectedOutput: tc.expectedOutput ?? "",
              })),
              initialCode: getInitialCodeTemplate(lang),
            };
          });

          setExamData({
            id: data.template_id || String(data.room_id),
            title: data.template_title || data.room_name || "Bài thi trực tuyến",
            subject: data.room_type === "lab" ? "Thực hành (Lab)" : "Kiểm tra / Thi",
            durationMinutes: data.duration_minutes || 60,
            roomCode: data.room_code || "",
            problems: mappedProblems,
          });
          setCodes((prev) => {
            const next: Record<string, string> = { ...prev };
            for (const p of mappedProblems) {
              if (!next[p.id]) next[p.id] = p.initialCode;
            }
            return next;
          });
          setSelectedLanguage(mappedProblems[0]?.language || "cpp");
          const durationMins = data.duration_minutes || 60;
          const totalSecs = durationMins * 60;
          let calculatedRemaining = totalSecs;

          if (typeof window !== "undefined" && activeRoomId) {
            try {
              const startKey = `exam_start_timestamp_${activeRoomId}`;
              const startTs = Number(localStorage.getItem(startKey));
              if (startTs && !isNaN(startTs)) {
                const elapsedSecs = Math.max(0, Math.floor((Date.now() - startTs) / 1000));
                calculatedRemaining = Math.max(0, totalSecs - elapsedSecs);
              }
            } catch {}
          }

          setTimeLeft(calculatedRemaining);
          if (calculatedRemaining <= 0) {
            setExamState("completed");
          }
        } else {
          setExamData({
            id: String(data.room_id || activeRoomId),
            title: data.room_name || "Phòng thi",
            subject: data.room_type === "lab" ? "Thực hành (Lab)" : "Kiểm tra / Thi",
            durationMinutes: data.duration_minutes || 60,
            roomCode: data.room_code || "",
            problems: [],
          });
          setExamErrorMessage("Phòng thi hiện tại chưa có đề thi hoặc câu hỏi nào từ Giảng viên.");
        }
      } catch (err: any) {
        const errCode = err?.code || err?.detail?.code;
        if (err?.detail?.room_code) {
          setRoomCodeForStatus(String(err.detail.room_code));
        }
        if (errCode === 'LATE_APPROVAL_PENDING') {
          setLateApprovalState('pending');
          return;
        }
        if (errCode === 'LATE_ENTRY_REJECTED') {
          setLateApprovalState('rejected');
          return;
        }
        if (errCode === 'SESSION_LOCKED') {
          setIsLocked(true);
          return;
        }
        if (errCode === 'FACE_VERIFICATION_REQUIRED') {
          setExamErrorCode('FACE_VERIFICATION_REQUIRED');
          setExamErrorMessage(
            err?.detail?.message ||
              "Phòng thi yêu cầu hoàn tất xác thực khuôn mặt AI trước khi vào làm bài (trừ trường hợp đã được Giảng viên miễn camera)."
          );
          return;
        }
        const errMsg = String(err?.message || err?.detail || "");
        if (errMsg.includes("đã bị khóa") || errMsg.includes("đang bị khóa")) {
          setIsLocked(true);
          return;
        }
        if (errMsg.includes("đã nộp")) {
          localStorage.setItem(`oculide_submitted_room_${activeRoomId}`, "true");
          setExamState("completed");
          showToast("Bạn đã nộp bài thi cho phòng này. Không thể truy cập lại đề bài.");
          return;
        }
        setExamErrorMessage(errMsg || "Lỗi khi nạp dữ liệu đề thi từ máy chủ.");
      } finally {
        if (!cancelled) setIsLoadingExam(false);
      }
    }
    loadExamContent();
    return () => {
      cancelled = true;
    };
  }, [activeRoomId, examContentReloadKey]);

  useEffect(() => {
    if (lateApprovalState !== 'pending' || !activeRoomId) return;
    const codeToPoll = roomCodeForStatus || examData.roomCode || String(activeRoomId);
    if (!codeToPoll) return;
    const timer = setInterval(async () => {
      try {
        const st = await fetchWithAuth<{ late_approval_status?: string }>(
          `/api/v1/rooms/${encodeURIComponent(codeToPoll)}/student-status`
        );
        if (st?.late_approval_status === 'approved') {
          setLateApprovalState('none');
          setExamContentReloadKey((k) => k + 1);
        } else if (st?.late_approval_status === 'rejected') {
          setLateApprovalState('rejected');
        }
      } catch {
        // ignore polling error
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [lateApprovalState, activeRoomId, roomCodeForStatus, examData.roomCode]);

  // Tự động kiểm tra và đồng bộ kết quả chấm điểm thực tế từ Docker Sandbox khi bật công bố điểm ngay
  const isImmediatePublish =
    proctoringConfig?.autoPublishResults !== undefined
      ? Boolean(proctoringConfig.autoPublishResults)
      : proctoringConfig?.results_published !== undefined
      ? Boolean(proctoringConfig.results_published)
      : examRoomType === "lab";

  useEffect(() => {
    if (examState !== "completed" || !isImmediatePublish || !activeRoomId) return;

    let isSubscribed = true;
    let pollCount = 0;
    const maxPolls = 10;

    const checkGrading = async () => {
      try {
        setLabGradingResult((prev) => prev || { loading: true, score10: null, scorePercentage: null, status: "grading" });
        const subs = await fetchWithAuth<any[]>(`/api/v1/submissions/my?room_id=${activeRoomId}`);
        if (!isSubscribed) return;

        if (Array.isArray(subs) && subs.length > 0) {
          const isStillGrading = subs.some((s) => s.status === "pending" || s.status === "grading");

          // Lấy điểm cao nhất của mỗi câu hỏi (tránh cộng dồn nhiều lần nộp cùng 1 câu)
          const bestByQuestion = new Map<number, { earned: number; max: number }>();
          for (const s of subs) {
            const qKey = Number(s.question_id || s.submission_id);
            const maxPts = typeof s.max_points === "number" && s.max_points > 0 ? s.max_points : 10;
            const pts = typeof s.total_points === "number" ? s.total_points : 0;
            const cur = bestByQuestion.get(qKey);
            if (!cur || pts > cur.earned) {
              bestByQuestion.set(qKey, { earned: pts, max: maxPts });
            }
          }

          let totalEarned = 0;
          let submittedMax = 0;
          bestByQuestion.forEach((v) => {
            totalEarned += v.earned;
            submittedMax += v.max;
          });

          const roomMaxFromApi = subs.reduce(
            (acc, s) => (typeof s.room_max_points === "number" && s.room_max_points > acc ? s.room_max_points : acc),
            0
          );
          const roomMaxFromExamData = examData.problems.reduce((sum, p) => sum + (Number(p.points) || 10), 0);
          const totalMax = Math.max(roomMaxFromApi, roomMaxFromExamData, submittedMax);

          const percentage = totalMax > 0 ? Math.min(100, (totalEarned / totalMax) * 100) : 0;
          const scoreOutOf10 = Math.round((percentage / 10) * 10) / 10;

          if (isStillGrading && pollCount < maxPolls) {
            pollCount++;
            setTimeout(checkGrading, 1500);
            return;
          }

          setLabGradingResult({
            loading: false,
            score10: scoreOutOf10,
            scorePercentage: Math.round(percentage),
            status: isStillGrading ? "grading" : "completed",
            details:
              scoreOutOf10 >= 10
                ? "Bài thực hành đạt chuẩn. Toàn bộ test case đã được máy chấm tự động xác nhận đạt 100%."
                : scoreOutOf10 > 0
                ? `Đạt ${Math.round(percentage)}% số điểm. Một số test case chưa vượt qua hoặc logic chưa hoàn chỉnh.`
                : "Chưa vượt qua test case nào hoặc mã nguồn gặp lỗi biên dịch / runtime error.",
          });
          return;
        }

        if (pollCount < 3) {
          pollCount++;
          setTimeout(checkGrading, 1500);
        } else {
          setLabGradingResult({
            loading: false,
            score10: 0,
            scorePercentage: 0,
            status: "not_found",
            details: "Chưa ghi nhận bài nộp có điểm cho phòng thực hành này.",
          });
        }
      } catch {
        if (!isSubscribed) return;
        setLabGradingResult({
          loading: false,
          score10: null,
          scorePercentage: null,
          status: "error",
          details: "Không thể lấy kết quả chấm tự động từ máy chủ.",
        });
      }
    };

    checkGrading();

    return () => {
      isSubscribed = false;
    };
  }, [examState, isImmediatePublish, activeRoomId]);

  const {
    connectionState: livekitState,
    localVideoTrack,
    localScreenTrack,
    localScreenStream,
    isScreenSharing,
    enableScreenShare,
    disableScreenShare,
    toggleCamera,
  } = useLiveKitRoom({
    roomId: activeRoomId,
    mode: "publish",
    enabled: Boolean(activeRoomId) && examState !== "completed",
    initialCameraEnabled: isCameraExplicitlyRequired,
  });

  // Luồng camera vật lý trực tiếp & màn hình chia sẻ LiveKit
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localScreenRef = useRef<HTMLVideoElement | null>(null);
  const proctorClientRef = useRef<ProctoringClient | null>(null);
  const { localStream, setLocalStream, isCameraOn, handleToggleCamera } = useCameraProctoring({
    localVideoTrack,
    localVideoRef,
    isCameraOffAllowed,
    isUserCameraOff,
    setIsUserCameraOff,
    toggleCamera,
    reattachKey: `${isCameraExpanded}:${examState}`,
  });

  useEffect(() => {
    const screenVideoEl = localScreenRef.current;
    if (!screenVideoEl) return;

    if (localScreenTrack) {
      localScreenTrack.attach(screenVideoEl);
      return () => {
        try {
          localScreenTrack.detach(screenVideoEl);
        } catch {}
      };
    }

    if (localScreenStream) {
      screenVideoEl.srcObject = localScreenStream;
      screenVideoEl.play().catch(() => {});
      return () => {
        if (screenVideoEl.srcObject === localScreenStream) {
          screenVideoEl.srcObject = null;
        }
      };
    }

    screenVideoEl.srcObject = null;
  }, [localScreenTrack, localScreenStream]);
  const [activeProblemIdx, setActiveProblemIdx] = useState(0);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [selectedLanguage, setSelectedLanguage] = useState("cpp");
  const [timeLeft, setTimeLeft] = useState<number>(() => {
    if (typeof window === "undefined" || !activeRoomId) return 60 * 60;
    try {
      const startTs = Number(localStorage.getItem(`exam_start_timestamp_${activeRoomId}`));
      if (startTs && !isNaN(startTs)) {
        const elapsed = Math.floor((Date.now() - startTs) / 1000);
        return Math.max(0, 60 * 60 - elapsed);
      }
    } catch {}
    return 60 * 60;
  });

  // Trạng thái yêu cầu chia sẻ màn hình bắt buộc (chỉ yêu cầu cấp quyền 1 lần)
  const [showScreenShareModal, setShowScreenShareModal] = useState(false);
  const [isRequestingScreenShare, setIsRequestingScreenShare] = useState(false);
  const [screenShareError, setScreenShareError] = useState<string | null>(null);
  const hasGrantedScreenShareRef = useRef(false);

  const handleTriggerScreenShare = async () => {
    if (isRequestingScreenShare) return;
    setIsRequestingScreenShare(true);
    setScreenShareError(null);
    try {
      const ok = await enableScreenShare();
      if (!ok) {
        setScreenShareError("Vui lòng cấp quyền chia sẻ Toàn bộ màn hình (Entire Screen) để tiếp tục làm bài.");
      } else {
        hasGrantedScreenShareRef.current = true;
        setShowScreenShareModal(false);
        // Khi được cấp quyền chia sẻ màn hình -> Ép chế độ toàn màn hình (Fullscreen)
        try {
          if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
            await document.documentElement.requestFullscreen().catch(() => {});
          }
        } catch (fsErr) {
          console.warn("Lỗi kích hoạt toàn màn hình:", fsErr);
        }
      }
    } catch (err: any) {
      setScreenShareError(err?.message || "Không thể khởi động chia sẻ màn hình. Vui lòng cấp quyền cho trình duyệt.");
    } finally {
      setIsRequestingScreenShare(false);
    }
  };

  // Khi sinh viên kết thúc / nộp bài: tắt ép chia sẻ màn hình và thoát toàn màn hình ngay
  useEffect(() => {
    if (examState !== "completed") return;
    setShowScreenShareModal(false);
    setShowFullscreenWarningModal(false);
    if (isScreenSharing) {
      disableScreenShare?.().catch(() => {});
    }
    try {
      localScreenTrack?.stop?.();
    } catch {}
    if (typeof document !== "undefined" && document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    try {
      (navigator as any).keyboard?.unlock?.();
    } catch {}
  }, [examState, isScreenSharing, disableScreenShare, localScreenTrack]);

  useEffect(() => {
    if (lateApprovalState !== "none") return;
    if (examState !== "doing") return;
    if (isScreenSharing) {
      hasGrantedScreenShareRef.current = true;
      setShowScreenShareModal(false);
      return;
    }

    if (isScreenShareRequired && !hasGrantedScreenShareRef.current) {
      setShowScreenShareModal(true);
    }
  }, [examState, isScreenSharing, isScreenShareRequired, lateApprovalState]);

  // ─── CHẶN SINH VIÊN TỰ Ý THOÁT PHÒNG THI KHI ĐANG LÀM BÀI ─────────
  // Tùy cấu hình của giảng viên có chặn tab hay không (shouldBlockTabSwitch)
  const [showExitPreventedModal, setShowExitPreventedModal] = useState(false);

  // 1. Chặn reload / đóng tab trình duyệt (chỉ khi giảng viên cấu hình chặn tab)
  useEffect(() => {
    if (examState !== "doing" || !shouldBlockTabSwitch) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "Bạn đang trong ca thi chính thức. Theo quy chế khảo thí, thí sinh không được tự ý rời khỏi phòng thi trước khi nộp bài!";
      return e.returnValue;
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [examState, shouldBlockTabSwitch]);

  // 2. Chặn nút Back / Forward và phím điều hướng của trình duyệt (chỉ khi giảng viên cấu hình chặn tab)
  useEffect(() => {
    if (examState !== "doing" || !shouldBlockTabSwitch) return;
    window.history.pushState(null, "", window.location.href);

    const handlePopState = () => {
      window.history.pushState(null, "", window.location.href);
      setShowExitPreventedModal(true);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        setShowExitPreventedModal(true);
      }
    };

    window.addEventListener("popstate", handlePopState);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("popstate", handlePopState);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [examState, shouldBlockTabSwitch]);

  // Cảnh báo AI & Đếm Vi Phạm theo đúng session_id (nạp lại từ máy chủ, không dùng nhầm khóa roomId cũ)
  const [pasteCount, setPasteCount] = useState<number>(0);
  const [tabSwitchCount, setTabSwitchCount] = useState<number>(0);
  const [aiViolationCount, setAiViolationCount] = useState<number>(0);
  const [fullscreenExitCount, setFullscreenExitCount] = useState<number>(0);
  const [unlockViolationBaseline, setUnlockViolationBaseline] = useState<number>(0);
  const activeSessionIdRef = useRef<number | null>(null);
  const totalLockViolationsRef = useRef<number>(0);
  const unlockBaselineRef = useRef<number>(0);
  const isAutoLockEnabledRef = useRef<boolean>(false);
  const maxViolationsAllowedRef = useRef<number>(3);
  unlockBaselineRef.current = unlockViolationBaseline;
  const lastTabSwitchTsRef = useRef<number>(0);
  const isOutsideExamTabRef = useRef<boolean>(false);
  const tabWarnedRef = useRef<boolean>(false);
  const lastPasteTsRef = useRef<number>(0);
  const lastPasteViolationTsRef = useRef<number>(0);
  const pasteWarnedRef = useRef<boolean>(false);
  const fullscreenWarnedRef = useRef<boolean>(false);
  const lastFullscreenViolationTsRef = useRef<number>(0);
  const reportViolationToBackendRef = useRef<((
    violationType: "tab_switch" | "copy_paste" | "fullscreen_exit",
    severity: "low" | "medium" | "high",
    description: string,
  ) => Promise<void>) | null>(null);
  const localScreenTrackRef = useRef(localScreenTrack);
  localScreenTrackRef.current = localScreenTrack;
  const localScreenStreamRef = useRef(localScreenStream);
  localScreenStreamRef.current = localScreenStream;

  // Hệ thống Notification Dock hợp nhất (Reminder / Violation / Announcement / Info — tuyệt đối không chồng lấn)
  const [examNotifications, setExamNotifications] = useState<Array<{
    id: string;
    kind: "reminder" | "violation" | "announcement" | "info";
    title: string;
    message: string;
    sender?: string;
    timestamp: string;
    pinned?: boolean;
  }>>([]);
  const lastNotificationDedupeRef = useRef<Record<string, number>>({});
  const [showFullscreenWarningModal, setShowFullscreenWarningModal] = useState(false);

  // Trạng thái Khóa / Treo Máy do vi phạm (Chỉ Giảng viên mới được mở khóa từ xa)
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [lockReason, setLockReason] = useState<string | null>(null);
  const [helpRequested, setHelpRequested] = useState(false);
  const isExamActive = examState === "doing" && !isLocked && lateApprovalState === "none";
  const needsScreenShareOverlay =
    examState === "doing" &&
    !isLoadingExam &&
    examData.problems.length > 0 &&
    lateApprovalState === "none" &&
    !isLocked &&
    isScreenShareRequired &&
    !isScreenSharing;
  const examProblemCountRef = useRef<number>(0);
  examProblemCountRef.current = examData.problems.length;

  const notifyStudent = useCallback((opts: {
    kind: "reminder" | "violation" | "announcement" | "info";
    title: string;
    message: string;
    sender?: string;
    timestamp?: string;
    dedupeKey?: string;
    pinned?: boolean;
  }) => {
    const nowTs = Date.now();
    const dKey = opts.dedupeKey || `${opts.kind}:${opts.title}:${opts.message}`;
    const lastTs = lastNotificationDedupeRef.current[dKey] || 0;
    const minWindowMs =
      opts.kind === "reminder" ? 15000 : opts.kind === "announcement" ? 1500 : 4000;
    if (nowTs - lastTs < minWindowMs) return;
    lastNotificationDedupeRef.current[dKey] = nowTs;

    const id = `${nowTs}-${Math.random().toString(36).slice(2, 7)}`;
    const timeLabel = opts.timestamp || new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
    const item = {
      id,
      kind: opts.kind,
      title: opts.title,
      message: opts.message,
      sender: opts.sender,
      timestamp: timeLabel,
      pinned: Boolean(opts.pinned),
    };

    setExamNotifications((prev) => {
      const pinnedItems = prev.filter((x) => x.pinned);
      const transientItems = prev.filter((x) => !x.pinned);
      if (item.pinned) {
        return [item, ...pinnedItems, ...transientItems].slice(0, 3);
      }
      // Thay thế thẻ tạm cùng tiêu đề hoặc nhắc nhở AI trước đó để không dồn hàng loạt banner khi mới vào phòng
      const filteredTransient = transientItems.filter((x) => {
        if (x.title === item.title) return false;
        if (item.kind === "reminder" && x.kind === "reminder") return false;
        return true;
      });
      const nextTransient = [item, ...filteredTransient];
      const maxTransient = Math.max(1, 2 - pinnedItems.length);
      return [...pinnedItems, ...nextTransient.slice(0, maxTransient)];
    });

    if (!item.pinned) {
      const ttl = opts.kind === "violation" ? 7000 : opts.kind === "reminder" ? 5000 : 4000;
      window.setTimeout(() => {
        setExamNotifications((prev) => prev.filter((x) => x.id !== id));
      }, ttl);
    }
  }, []);

  const applyRemoteUnlock = useCallback(() => {
    setIsLocked(false);
    setLockReason(null);
    setHelpRequested(false);
    const nextBaseline = totalLockViolationsRef.current;
    setUnlockViolationBaseline(nextBaseline);
    const sessId = activeSessionIdRef.current || activeSessionId;
    if (sessId && typeof window !== "undefined") {
      try {
        const keys = getViolationStorageKeys(sessId);
        localStorage.removeItem(keys.locked);
        localStorage.setItem(keys.baseline, String(nextBaseline));
      } catch {}
    }
    if (examProblemCountRef.current === 0) {
      setExamContentReloadKey((k) => k + 1);
    }
    notifyStudent({
      kind: "info",
      title: "Đã mở khóa bài thi",
      message: "Giảng viên đã phê duyệt mở khóa bài thi từ xa. Bạn có thể tiếp tục làm bài.",
      dedupeKey: "remote_unlock",
    });
  }, [activeSessionId, notifyStudent]);

  const applyRemoteUnlockRef = useRef(applyRemoteUnlock);
  applyRemoteUnlockRef.current = applyRemoteUnlock;

  // Đồng bộ thống kê dán code / rời tab từ máy chủ khi ở màn hình Hoàn thành (kể cả khi F5 reload)
  useEffect(() => {
    if (examState !== "completed" || !activeRoomId) return;
    let cancelled = false;
    fetchWithAuth<Array<{ violation_type?: string; severity?: string; review_status?: string }>>(`/api/v1/violations/my?room_id=${activeRoomId}`)
      .then((rows) => {
        if (cancelled || !Array.isArray(rows)) return;
        const summary = summarizeCountedViolations(rows);
        setTabSwitchCount(summary.tabSwitchCount);
        setPasteCount(summary.pasteCount);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [examState, activeRoomId]);

  const [cameraWarmupDone, setCameraWarmupDone] = useState(false);

  // Chờ hoàn tất bước chia sẻ màn hình & khởi tạo webcam (tối đa 4.5s) trước khi gửi frame AI để tránh báo lỗi giả khi mới vào phòng
  useEffect(() => {
    if (
      examState !== "doing" ||
      isLocked ||
      lateApprovalState !== "none" ||
      needsScreenShareOverlay
    ) {
      setCameraWarmupDone(false);
      return;
    }
    if (localVideoTrack || localStream || !isCameraExplicitlyRequired) {
      setCameraWarmupDone(true);
      return;
    }
    const timer = window.setTimeout(() => setCameraWarmupDone(true), 4500);
    return () => window.clearTimeout(timer);
  }, [
    examState,
    isLocked,
    lateApprovalState,
    needsScreenShareOverlay,
    localVideoTrack,
    localStream,
    isCameraExplicitlyRequired,
  ]);

  // Khởi động Engine AI Proctoring Client theo đúng cấu hình quy định của phòng
  useEffect(() => {
    if (
      !activeSessionId ||
      examState !== "doing" ||
      isLocked ||
      lateApprovalState !== "none" ||
      needsScreenShareOverlay ||
      !cameraWarmupDone
    ) {
      return;
    }
    const videoEl = localVideoRef.current;
    if (!videoEl) return;

    const hasActiveCamera = Boolean((localVideoTrack || localStream) && !isUserCameraOff);
    const hasAiRule =
      proctoringConfig?.aiFaceDetection !== false ||
      proctoringConfig?.aiObjectDetection !== false;
    if (!isCameraExplicitlyRequired && (!hasActiveCamera || !hasAiRule)) {
      return;
    }

    const token = getAuthToken() || "";
    const client = new ProctoringClient(activeSessionId, window.location.origin, token);
    proctorClientRef.current = client;
    client.setCameraActive(hasActiveCamera, isCameraExplicitlyRequired);
    client.start(videoEl);

    return () => {
      client.stop();
      if (proctorClientRef.current === client) {
        proctorClientRef.current = null;
      }
    };
  }, [
    activeSessionId,
    examState,
    isLocked,
    lateApprovalState,
    needsScreenShareOverlay,
    cameraWarmupDone,
    localVideoTrack,
    localStream,
    isUserCameraOff,
    isCameraExplicitlyRequired,
    proctoringConfig,
    examData.problems.length,
  ]);

  // YOLOv8 AI Proctoring State - Khởi tạo sạch sẽ, không giả lập tĩnh cứng
  const [yoloDetections, setYoloDetections] = useState<{
    label: string;
    confidence: number;
    bbox: { x: number; y: number; w: number; h: number };
    status: "ok" | "warning" | "danger";
  }>({
    label: "Giám sát AI",
    confidence: 1.0,
    bbox: { x: 0, y: 0, w: 0, h: 0 },
    status: "ok",
  });

  // Console Testcases Logic
  const [activeTestTab, setActiveTestTab] = useState<number | "custom">(1);
  const [customInput, setCustomInput] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [isConsoleExpanded, setIsConsoleExpanded] = useState(false);
  const consoleBodyRef = useRef<HTMLDivElement | null>(null);
  const [testResultsByProblem, setTestResultsByProblem] = useState<
    Record<string, Record<number, { status: "passed" | "failed"; actualOutput: string; time: string }>>
  >({});
  const [submittingProblemId, setSubmittingProblemId] = useState<string | null>(null);
  const [submittedProblems, setSubmittedProblems] = useState<
    Record<string, { attempt: number; code: string; status: string; scoreText?: string }>
  >({});

  const [isFullscreen, setIsFullscreen] = useState(false);
  const currentProblem = examData.problems[activeProblemIdx] ?? examData.problems[0] ?? null;
  const testResults = currentProblem ? testResultsByProblem[currentProblem.id] || {} : {};

  const normalizeCodeForCheck = (s: string) => s.replace(/\s+/g, " ").trim();
  const isProblemAnswered = (prob: ExamProblem) => {
    if (submittedProblems[prob.id]) return true;
    const norm = normalizeCodeForCheck(codes[prob.id] ?? "");
    if (!norm) return false;
    const defaultTemplates = [
      prob.initialCode,
      getInitialCodeTemplate("cpp"),
      getInitialCodeTemplate("python"),
      getInitialCodeTemplate("java"),
    ].map(normalizeCodeForCheck);
    return !defaultTemplates.includes(norm);
  };

  // Đồng bộ ngôn ngữ lập trình & tab console theo câu hỏi do Giảng viên cấu hình
  useEffect(() => {
    if (currentProblem?.language) {
      setSelectedLanguage(currentProblem.language);
    }
    if (currentProblem?.testcases && currentProblem.testcases.length > 0) {
      setActiveTestTab(currentProblem.testcases[0].id);
    } else {
      setActiveTestTab("custom");
    }
  }, [currentProblem?.id, currentProblem?.language, currentProblem?.testcases]);

  const handleLanguageChange = (newLang: string) => {
    setSelectedLanguage(newLang);
    if (!currentProblem) return;
    const currentCode = codes[currentProblem.id] ?? "";
    const isTemplateOrEmpty =
      !currentCode.trim() ||
      currentCode === getInitialCodeTemplate("cpp") ||
      currentCode === getInitialCodeTemplate("python") ||
      currentCode === getInitialCodeTemplate("java");

    if (isTemplateOrEmpty) {
      setCodes((prev) => ({
        ...prev,
        [currentProblem.id]: getInitialCodeTemplate(newLang),
      }));
    }
  };

  const {
    isTabSwitchBlocked,
    isAutoLockEnabled,
    maxViolationsAllowed,
  } = resolveAutoLockPolicy(examRoomType, proctoringConfig);
  const totalLockViolations = pasteCount + (isTabSwitchBlocked ? tabSwitchCount : 0) + aiViolationCount + fullscreenExitCount;
  totalLockViolationsRef.current = totalLockViolations;
  isAutoLockEnabledRef.current = isAutoLockEnabled;
  maxViolationsAllowedRef.current = maxViolationsAllowed;
  const effectiveViolations = Math.max(0, totalLockViolations - unlockViolationBaseline);

  // Khóa bài khi vượt quá số lần vi phạm cấu hình, trừ phòng Lab hoặc khi cấu hình autoLock = false
  useEffect(() => {
    if (!isAutoLockEnabled) {
      return;
    }

    if (effectiveViolations >= maxViolationsAllowed && !isLocked && examState === "doing") {
      setIsLocked(true);
      setLockReason((prev) => prev || `Vượt quá ${maxViolationsAllowed} lần vi phạm quy chế trong ca thi.`);
      setHelpRequested(false);
      const sessId = activeSessionIdRef.current || activeSessionId;
      if (sessId && typeof window !== "undefined") {
        try {
          localStorage.setItem(getViolationStorageKeys(sessId).locked, "true");
        } catch {}
      }
      if (sessId) {
        // Đồng bộ trạng thái khóa trực tiếp vào CSDL để không thể F5 mở lại
        fetchWithAuth(`/api/v1/sessions/${sessId}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status: "locked" }),
        }).catch(() => {});
      }
      notifyStudent({
        kind: "violation",
        title: "Bài thi đã bị tạm khóa",
        message: `Đã ghi nhận ${effectiveViolations}/${maxViolationsAllowed} lần vi phạm quy chế. Vui lòng chờ Giảng viên phê duyệt mở khóa.`,
        dedupeKey: "session_auto_locked",
      });
    }
  }, [isAutoLockEnabled, effectiveViolations, maxViolationsAllowed, isLocked, examState, activeSessionId, notifyStudent]);

  // Polling dự phòng kiểm tra mở khóa khi sinh viên đang bị khóa (tránh rớt WebSocket)
  useEffect(() => {
    if (!isLocked || examState !== "doing" || !activeSessionId) return;
    let cancelled = false;

    const pollUnlockStatus = async () => {
      try {
        const sess = await fetchWithAuth<{ status?: string }>(`/api/v1/sessions/${activeSessionId}`);
        if (cancelled || !sess) return;
        const st = String(sess.status || "").toLowerCase();
        if (st && st !== "locked" && st !== "bi_khoa" && st !== "disqualified" && st !== "kicked") {
          applyRemoteUnlockRef.current();
        }
      } catch {
        // ignore transient polling error
      }
    };

    const timer = setInterval(pollUnlockStatus, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isLocked, examState, activeSessionId]);

  // Đồng bộ định kỳ số lần vi phạm & trạng thái khóa từ máy chủ (dự phòng khi Redis/WS trễ hoặc mất kết nối)
  useEffect(() => {
    if (isLocked || examState !== "doing" || !activeSessionId) return;
    let cancelled = false;

    const syncViolationsAndLockState = async () => {
      try {
        const [sess, serverViolations] = await Promise.all([
          fetchWithAuth<{ status?: string; last_unlocked_at?: string | null }>(`/api/v1/sessions/${activeSessionId}`).catch(() => null),
          fetchWithAuth<Array<{ violation_type?: string; severity?: string; review_status?: string; detected_at?: string }>>(`/api/v1/violations/session/${activeSessionId}`).catch(() => null),
        ]);
        if (cancelled) return;

        if (Array.isArray(serverViolations) && serverViolations.length > 0) {
          const summary = summarizeCountedViolations(serverViolations);
          const fsCount = countFullscreenExitViolations(serverViolations);
          setTabSwitchCount((prev) => Math.max(prev, summary.tabSwitchCount));
          setPasteCount((prev) => Math.max(prev, summary.pasteCount));
          setAiViolationCount((prev) => Math.max(prev, summary.aiViolationCount));
          setFullscreenExitCount((prev) => Math.max(prev, fsCount));

          const unlockMs = sess?.last_unlocked_at ? Date.parse(sess.last_unlocked_at) : Number.NaN;
          if (Number.isFinite(unlockMs)) {
            const preUnlockRows = serverViolations.filter((v) => {
              const dt = v.detected_at ? Date.parse(v.detected_at) : Number.NaN;
              return Number.isFinite(dt) && dt <= unlockMs;
            });
            const preSum = summarizeCountedViolations(preUnlockRows);
            const preFs = countFullscreenExitViolations(preUnlockRows);
            const srvBaseline = preSum.pasteCount + preSum.tabSwitchCount + preSum.aiViolationCount + preFs;
            setUnlockViolationBaseline((prev) => Math.max(prev, srvBaseline));
          }
        }

        const st = String(sess?.status || "").toLowerCase();
        if (st === "locked" || st === "bi_khoa") {
          setIsLocked(true);
          setLockReason((prev) => prev || "Bài thi đã bị tạm khóa tự động do vượt ngưỡng vi phạm quy chế.");
          try {
            localStorage.setItem(getViolationStorageKeys(activeSessionId).locked, "true");
          } catch {}
        }
      } catch {
        // Bỏ qua lỗi mạng tạm thời
      }
    };

    const timer = setInterval(syncViolationsAndLockState, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isLocked, examState, activeSessionId]);

  // Bắt buộc toàn màn hình khi là phòng thi nghiêm túc (phòng Lab mặc định tự do trừ khi giảng viên bật khóa toàn diện)
  const isFullscreenEnforced =
    examRoomType === "lab"
      ? proctoringConfig?.lockdownFullscreen === true && proctoringConfig?.allowTabSwitch === false
      : proctoringConfig?.lockdownFullscreen !== false;

  // Tự động kích hoạt toàn màn hình nếu ca thi bật ràng buộc Lockdown; chỉ chạy khi không bị modal Chia sẻ màn hình che phủ
  useEffect(() => {
    if (!isFullscreenEnforced || !isExamActive || needsScreenShareOverlay) return;

    const enterFullscreen = async () => {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
          setIsFullscreen(true);
          setShowFullscreenWarningModal(false);
          if ("keyboard" in navigator && (navigator as any).keyboard?.lock) {
            try {
              await (navigator as any).keyboard.lock(["Escape", "Tab"]);
            } catch {}
          }
        }
      } catch {
        // Trình duyệt yêu cầu thao tác click của người dùng -> ép hiện modal chặn để sinh viên bấm vào toàn màn hình
        if (!document.fullscreenElement) {
          setIsFullscreen(false);
          setShowFullscreenWarningModal(true);
        }
      }
    };
    enterFullscreen();
  }, [isFullscreenEnforced, isExamActive, needsScreenShareOverlay]);

  // Giám sát trạng thái toàn màn hình khi có ràng buộc Lockdown (nhắc nhở lần đầu, tái phạm mới ghi vi phạm)
  useEffect(() => {
    function handleFullscreenChange() {
      if (!document.fullscreenElement && isExamActive && !needsScreenShareOverlay) {
        setIsFullscreen(false);
        if (isFullscreenEnforced) {
          setShowFullscreenWarningModal(true);
          if (!fullscreenWarnedRef.current) {
            fullscreenWarnedRef.current = true;
            notifyStudent({
              kind: "reminder",
              title: "Nhắc nhở toàn màn hình",
              message: "Bạn vừa thoát chế độ toàn màn hình. Đây là nhắc nhở lần đầu — lần tiếp theo sẽ bị ghi nhận vi phạm.",
              dedupeKey: "fs_warn_1",
            });
            return;
          }

          const now = Date.now();
          if (now - lastFullscreenViolationTsRef.current < 10000) return;
          lastFullscreenViolationTsRef.current = now;

          const nextCount = Math.max(1, totalLockViolationsRef.current + 1 - unlockBaselineRef.current);
          setFullscreenExitCount((prev) => prev + 1);
          notifyStudent({
            kind: "violation",
            title: "Vi phạm thoát toàn màn hình",
            message: isAutoLockEnabledRef.current
              ? `Hệ thống đã ghi nhận hành vi thoát khỏi chế độ làm bài toàn màn hình (Số lần vi phạm: ${nextCount}/${maxViolationsAllowedRef.current}).`
              : `Hệ thống đã ghi nhận hành vi thoát khỏi chế độ làm bài toàn màn hình (Số lần vi phạm: ${nextCount}).`,
            dedupeKey: `fs_vio_${now}`,
          });
          void reportViolationToBackendRef.current?.(
            "fullscreen_exit",
            "medium",
            "Sinh viên thoát chế độ làm bài toàn màn hình sau khi đã được nhắc nhở."
          );
        }
      } else if (document.fullscreenElement) {
        setIsFullscreen(true);
        setShowFullscreenWarningModal(false);
      }
    }

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, [isFullscreenEnforced, isExamActive, needsScreenShareOverlay]);

  // Đếm ngược thời gian qua custom hook
  const handleCountdownTick = useCallback(() => {
    setTimeLeft((prev) => {
      if (prev <= 1) {
        setExamState("completed");
        return 0;
      }
      return prev - 1;
    });
  }, []);
  useExamCountdown({
    enabled: isExamActive,
    onTick: handleCountdownTick,
  });

  // Tự động lưu nháp bài làm qua custom hook
  useAutoSaveDraft({
    roomId: activeRoomId,
    questionId: currentProblem?.id,
    code: currentProblem ? codes[currentProblem.id] || "" : "",
    language: selectedLanguage,
    enabled: isExamActive,
  });

  useEffect(() => {
    if (!activeRoomId) return;
    let cancelled = false;
    let ws: WebSocket | null = null;

    async function initSessionAndWs() {
      try {
        const sess = await fetchWithAuth<{
          session_id: number;
          status?: string;
          is_locked?: boolean;
          started_at?: string;
          start_time?: string;
          tab_warned?: boolean;
          last_unlocked_at?: string | null;
        }>("/api/v1/sessions", {
          method: "POST",
          body: JSON.stringify({ room_id: activeRoomId }),
        });
        if (!cancelled && sess?.session_id) {
          activeSessionIdRef.current = sess.session_id;
          setActiveSessionId(sess.session_id);
          if (sess.status === "pending_late") {
            setLateApprovalState("pending");
          } else if (sess.status === "rejected_late") {
            setLateApprovalState("rejected");
          }
          const keys = getViolationStorageKeys(sess.session_id);
          const isSessionLocked = sess.status === "locked" || sess.status === "bi_khoa" || Boolean(sess.is_locked);
          let wasLockedLocally = false;
          let savedBaseline = 0;
          if (typeof window !== "undefined") {
            try {
              wasLockedLocally = localStorage.getItem(keys.locked) === "true";
              savedBaseline = Number(localStorage.getItem(keys.baseline)) || 0;
              pasteWarnedRef.current = localStorage.getItem(keys.pasteWarned) === "true";
              tabWarnedRef.current = Boolean(sess.tab_warned) || localStorage.getItem(keys.tabWarned) === "true";
            } catch {}
          } else {
            tabWarnedRef.current = Boolean(sess.tab_warned);
          }
          if (isSessionLocked) {
            setIsLocked(true);
            if (typeof window !== "undefined") {
              try {
                localStorage.setItem(keys.locked, "true");
              } catch {}
            }
          } else {
            setIsLocked(false);
            if (typeof window !== "undefined") {
              try {
                localStorage.removeItem(keys.locked);
              } catch {}
            }
          }

          // Nạp lịch sử vi phạm thực tế từ máy chủ (luôn đồng bộ theo session_id và bỏ qua mục low / rejected)
          try {
            const serverViolations = await fetchWithAuth<Array<{
              violation_id: number;
              violation_type: string;
              severity?: string;
              review_status?: string;
              detected_at?: string;
            }>>(`/api/v1/violations/session/${sess.session_id}`);
            if (Array.isArray(serverViolations)) {
              const summary = summarizeCountedViolations(serverViolations);
              const fsCount = countFullscreenExitViolations(serverViolations);
              setTabSwitchCount(summary.tabSwitchCount);
              setPasteCount(summary.pasteCount);
              setAiViolationCount(summary.aiViolationCount);
              setFullscreenExitCount(fsCount);
              if (summary.pasteCount > 0) pasteWarnedRef.current = true;
              if (summary.tabSwitchCount > 0) tabWarnedRef.current = true;
              const unlockMs = sess.last_unlocked_at ? Date.parse(sess.last_unlocked_at) : Number.NaN;
              if (Number.isFinite(unlockMs)) {
                const preUnlockRows = serverViolations.filter((v) => {
                  const dt = v.detected_at ? Date.parse(v.detected_at) : Number.NaN;
                  return Number.isFinite(dt) && dt <= unlockMs;
                });
                const preSum = summarizeCountedViolations(preUnlockRows);
                const preFs = countFullscreenExitViolations(preUnlockRows);
                savedBaseline = preSum.pasteCount + preSum.tabSwitchCount + preSum.aiViolationCount + preFs;
              } else if (wasLockedLocally && !isSessionLocked) {
                savedBaseline = Math.max(savedBaseline, summary.pasteCount + summary.tabSwitchCount + summary.aiViolationCount + fsCount);
              }
              setUnlockViolationBaseline(savedBaseline);
              if (typeof window !== "undefined") {
                try {
                  localStorage.setItem(keys.tab, String(summary.tabSwitchCount));
                  localStorage.setItem(keys.paste, String(summary.pasteCount));
                  localStorage.setItem(keys.ai, String(summary.aiViolationCount));
                  if (savedBaseline > 0) {
                    localStorage.setItem(keys.baseline, String(savedBaseline));
                  }
                } catch {}
              }
            }
          } catch {}

          // Lấy mốc thời gian bắt đầu làm bài chính thức từ API session
          const apiStartTimeRaw = sess.started_at || sess.start_time;
          let officialStartTs = 0;
          if (apiStartTimeRaw) {
            const parsedMs = Date.parse(apiStartTimeRaw);
            if (!Number.isNaN(parsedMs) && parsedMs > 0) {
              officialStartTs = parsedMs;
            }
          }

          const startKey = `exam_start_timestamp_${activeRoomId}`;
          if (officialStartTs > 0) {
            localStorage.setItem(startKey, String(officialStartTs));
            setTimeLeft((prev) => {
              const totalSecs = (examData.durationMinutes || 60) * 60;
              const elapsed = Math.max(0, Math.floor((Date.now() - officialStartTs) / 1000));
              return Math.max(0, totalSecs - elapsed);
            });
          } else if (typeof window !== "undefined" && !localStorage.getItem(startKey)) {
            // Lưu mốc khi bắt đầu phiên làm bài nếu chưa có
            localStorage.setItem(startKey, String(Date.now()));
          }
        }

        const me = await fetchWithAuth<{ user_id: number }>("/api/v1/auth/me");
        const initialToken = await ensureValidAccessToken(60_000);
        if (cancelled || !me?.user_id || !initialToken || typeof window === "undefined") return;

        const connectWs = async () => {
          if (cancelled) return;
          const freshToken = (await ensureValidAccessToken(60_000)) || initialToken;
          if (cancelled || !freshToken) return;
          const wsUrl = buildRoomWebSocketUrl(activeRoomId, me.user_id, freshToken);
          ws = new WebSocket(wsUrl);
          let pingTimer: ReturnType<typeof setInterval> | null = null;
          ws.onopen = () => {
            pingTimer = setInterval(() => {
              if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "ping", timestamp: Date.now() }));
              }
            }, 25000);
          };
          ws.onclose = () => {
            if (pingTimer) clearInterval(pingTimer);
            if (!cancelled) {
              setTimeout(() => {
                if (!cancelled) void connectWs();
              }, 3000);
            }
          };
          ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (
              msg.type === "student_unlocked" ||
              msg.type === "ROOM_UNLOCKED" ||
              msg.type === "room_unlocked"
            ) {
              if (!msg.student_id || String(msg.student_id) === String(me.user_id)) {
                applyRemoteUnlockRef.current();
              }
            } else if (
              msg.type === "ROOM_ENDED" ||
              msg.type === "room_ended" ||
              (msg.type === "ROOM_STATUS_CHANGED" &&
                ["da_dong", "ended", "completed", "closed", "da_ket_thuc"].includes(String(msg.status).toLowerCase()))
            ) {
              setExamState("completed");
              setIsLocked(true);
              showToast("PHÒNG THI ĐÃ KẾT THÚC: Giảng viên đã kết thúc phòng thi. Đang chuyển hướng...");
              setTimeout(() => {
                window.location.href = "/student/exams";
              }, 2500);
            } else if (msg.type === "room_extended") {
              const addedMins = Math.max(0, Number(msg.extend_minutes || 0));
              if (addedMins > 0 || typeof msg.duration_minutes === "number") {
                setExamData((prev) =>
                  prev
                    ? {
                        ...prev,
                        durationMinutes:
                          typeof msg.duration_minutes === "number"
                            ? msg.duration_minutes
                            : prev.durationMinutes + addedMins,
                      }
                    : prev
                );
                if (addedMins > 0) {
                  setTimeLeft((prev) => Math.max(0, prev + Math.round(addedMins * 60)));
                }
              }
              if (msg.notify !== false && msg.message) {
                notifyStudent({
                  kind: "announcement",
                  title: "Gia hạn thời gian làm bài",
                  message: String(msg.message),
                  sender: msg.instructor_name || "Giảng viên",
                  timestamp: msg.timestamp,
                  pinned: true,
                  dedupeKey: `extend:${msg.end_time || msg.duration_minutes || addedMins}`,
                });
              }
            } else if (msg.type === "announcement" || msg.type === "notice") {
              const myIds = [
                String(me.user_id),
                String((me as any).student_id || ""),
                String((me as any).identifier_code || ""),
                String((me as any).user_code || ""),
                String((me as any).username || ""),
              ].filter(Boolean);
              const targetStr = msg.target_id ? String(msg.target_id).trim() : "";
              const targetUserIdStr = msg.target_user_id ? String(msg.target_user_id).trim() : "";
              const targetType = msg.target_type || (targetStr ? "individual" : "all");
              const isTargetMe =
                targetType === "all" ||
                (!targetStr && !targetUserIdStr) ||
                targetStr.toLowerCase() === "all" ||
                (targetUserIdStr
                  ? targetUserIdStr === String(me.user_id)
                  : myIds.some((id) => id.toLowerCase() === targetStr.toLowerCase()));

              if (isTargetMe && msg.message) {
                notifyStudent({
                  kind: msg.notice_type === "urgent" ? "violation" : "announcement",
                  title: msg.notice_type === "urgent" ? "Cảnh báo khẩn từ Giảng viên" : "Thông báo từ Giảng viên",
                  message: String(msg.message),
                  sender: msg.instructor_name || "Giảng viên",
                  timestamp: msg.timestamp,
                  pinned: msg.notice_type !== "urgent",
                  dedupeKey: `announce:${msg.message}`,
                });
              }
            } else if (msg.type === "chat_message") {
              // Tin nhắn chung cả lớp hoặc tin nhắn riêng từ giảng viên
              const myIds = [
                String(me.user_id),
                String((me as any).student_id || ""),
                String((me as any).identifier_code || ""),
                String((me as any).user_code || ""),
                String((me as any).username || ""),
              ].filter(Boolean);
              const recipientStr = msg.recipient_id ? String(msg.recipient_id).trim() : "";
              const isForMe =
                !recipientStr ||
                recipientStr.toLowerCase() === "all" ||
                myIds.some((id) => id.toLowerCase() === recipientStr.toLowerCase());

              if (isForMe && msg.message) {
                notifyStudent({
                  kind: "announcement",
                  title: "Tin nhắn từ Giảng viên",
                  message: String(msg.message),
                  sender: msg.sender_name || "Giảng viên",
                  pinned: true,
                  dedupeKey: `chat:${msg.message}`,
                });
              }
            } else if (msg.type === "instructor_hint") {
              if (msg.message) {
                notifyStudent({
                  kind: "announcement",
                  title: "Gợi ý từ Giảng viên",
                  message: String(msg.message),
                  sender: "Giảng viên",
                  pinned: true,
                  dedupeKey: `hint:${msg.message}`,
                });
              }
            } else if (msg.type === "late_entry_approved") {
              setLateApprovalState("none");
              setExamContentReloadKey((k) => k + 1);
              showToast("Giảng viên đã duyệt yêu cầu vào phòng trễ. Bạn có thể bắt đầu làm bài!");
            } else if (msg.type === "late_entry_rejected") {
              setLateApprovalState("rejected");
            } else if (msg.type === "student_config_update") {
              if (msg.proctoringConfig) {
                setProctoringConfig(msg.proctoringConfig);
              }
              if (msg.cameraExempt === true) {
                setExamCamExemptReqStatus("idle");
                setIsUserCameraOff(true);
                handleToggleCamera(false).catch(() => null);
                showToast("Giảng viên đã cho phép bạn tắt camera (miễn kiểm tra camera do sự cố).");
              } else if (msg.cameraExempt === false) {
                setExamCamExemptReqStatus("idle");
                setIsUserCameraOff(false);
                handleToggleCamera(true).catch(() => null);
                showToast("Giảng viên đã bật lại yêu cầu camera cho bạn.");
              }
            } else if (msg.type === "room_config_update") {
              if (msg.proctoringConfig) {
                setProctoringConfig(msg.proctoringConfig);
                const myExempt = Boolean(
                  msg.proctoringConfig?.studentOverrides?.[String(me.user_id)]?.cameraExempt
                );
                if (myExempt) {
                  setIsUserCameraOff(true);
                  handleToggleCamera(false).catch(() => null);
                } else if (msg.proctoringConfig.requireCamera === true) {
                  setIsUserCameraOff(false);
                  handleToggleCamera(true).catch(() => null);
                }
              } else if (typeof msg.requireCamera === "boolean") {
                setProctoringConfig((prev: any) => ({ ...prev, requireCamera: msg.requireCamera }));
                if (msg.requireCamera) {
                  setIsUserCameraOff(false);
                  handleToggleCamera(true).catch(() => null);
                }
              }
            } else if (msg.type === "snapshot_update") {
              if (String(msg.student_id) === String(me.user_id)) {
                if (msg.camera_status === "off") {
                  setYoloDetections({
                    label: "Camera tắt",
                    confidence: 1.0,
                    bbox: { x: 0, y: 0, w: 0, h: 0 },
                    status: "danger",
                  });
                } else if (msg.camera_status === "covered") {
                  setYoloDetections({
                    label: "Camera bị che",
                    confidence: 1.0,
                    bbox: { x: 0, y: 0, w: 0, h: 0 },
                    status: "danger",
                  });
                } else if (msg.face_count === 0) {
                  setYoloDetections({
                    label: "Không thấy mặt",
                    confidence: 0.0,
                    bbox: { x: 0, y: 0, w: 0, h: 0 },
                    status: "warning",
                  });
                } else if (msg.face_count > 1) {
                  setYoloDetections({
                    label: `${msg.face_count} khuôn mặt`,
                    confidence: msg.confidence_score || 0.95,
                    bbox: { x: 10, y: 10, w: 80, h: 80 },
                    status: "danger",
                  });
                } else if (msg.face_count === 1) {
                  setYoloDetections({
                    label: msg.looking_at_screen ? "Hợp lệ" : "Lệch hướng",
                    confidence: msg.confidence_score || 0.95,
                    bbox: { x: 20, y: 15, w: 60, h: 70 },
                    status: msg.looking_at_screen ? "ok" : "warning",
                  });
                }
              }
            } else if (msg.type === "session_locked") {
              const targetLockStu = msg.student_id;
              if (targetLockStu && String(targetLockStu) === String(me.user_id)) {
                const reasonText =
                  String(msg.reason || "").trim() ||
                  "Bài thi đã bị tạm khóa tự động do phát hiện vi phạm nghiêm trọng.";
                setIsLocked(true);
                setLockReason(reasonText);
                const sessId = activeSessionIdRef.current;
                if (sessId && typeof window !== "undefined") {
                  try {
                    localStorage.setItem(getViolationStorageKeys(sessId).locked, "true");
                  } catch {}
                }
                notifyStudent({
                  kind: "violation",
                  title: "Bài thi đã bị tạm khóa",
                  message: reasonText,
                  dedupeKey: `ws_locked:${msg.violation_type || "lock"}`,
                });
              }
            } else if (msg.type === "proctor_reminder") {
              const targetRemStu = msg.student_id;
              if (targetRemStu && String(targetRemStu) === String(me.user_id) && msg.message) {
                notifyStudent({
                  kind: "reminder",
                  title: "Nhắc nhở từ AI Giám sát",
                  message: String(msg.message),
                  dedupeKey: "proctor_rem:active",
                });
              }
            } else if (msg.type === "violation_report_created") {
              if (String(msg.student_id || "") === String(me.user_id) && msg.review_status === "confirmed") {
                notifyStudent({
                  kind: "violation",
                  title: "Biên bản vi phạm đã được lập",
                  message: msg.description || `Giảng viên đã xác nhận lập biên bản vi phạm (${msg.violation_type || "quy chế thi"}).`,
                  dedupeKey: `report:${msg.violation_id || msg.violation_type}`,
                });
              }
            } else if (msg.type === "violation_alert") {
              const targetAlertStu = msg.student_id ?? msg.violation?.student_id;
              if (targetAlertStu && String(targetAlertStu) === String(me.user_id)) {
                const vType = msg.violation_type || msg.violation?.violation_type || "";
                const vSeverity = String(msg.severity || msg.violation?.severity || "").toLowerCase();
                // Không đếm trùng sự kiện browser hoặc các cảnh báo mức thấp (chỉ tham khảo)
                if (
                  vType === "copy_paste" ||
                  vType === "tab_switch" ||
                  vType === "fullscreen_exit" ||
                  vSeverity === "low"
                ) {
                  return;
                }
                const nextAiTotal = Math.max(1, totalLockViolationsRef.current + 1 - unlockBaselineRef.current);
                setAiViolationCount((prev) => {
                  const next = prev + 1;
                  const sessId = activeSessionIdRef.current;
                  if (sessId && typeof window !== "undefined") {
                    try {
                      localStorage.setItem(getViolationStorageKeys(sessId).ai, String(next));
                    } catch {}
                  }
                  return next;
                });
                if (msg.detection) {
                  setYoloDetections(msg.detection);
                }
                const vNameMap: Record<string, string> = {
                  phone_detected: "Phát hiện điện thoại di động",
                  looking_away: "Quay đầu / Cúi mặt rời màn hình",
                  camera_blocked: "Camera bị che hoặc tắt",
                  no_face_detected: "Không phát hiện khuôn mặt",
                  multiple_faces: "Phát hiện nhiều khuôn mặt",
                  face_mismatch: "Khuôn mặt không khớp với người đã xác thực",
                  suspicious_object: "Phát hiện vật thể khả nghi",
                };
                const vTitle = vNameMap[vType] || vType || "Vi phạm quy chế";
                const vDesc = msg.description || msg.violation?.description || vTitle;
                if (msg.session_locked) {
                  setIsLocked(true);
                  setLockReason(vDesc);
                  const sessId = activeSessionIdRef.current;
                  if (sessId && typeof window !== "undefined") {
                    try {
                      localStorage.setItem(getViolationStorageKeys(sessId).locked, "true");
                    } catch {}
                  }
                }
                const countNote = isAutoLockEnabledRef.current
                  ? ` (Vi phạm ${nextAiTotal}/${maxViolationsAllowedRef.current} lần)`
                  : ` (Vi phạm ${nextAiTotal} lần)`;
                notifyStudent({
                  kind: "violation",
                  title: vTitle,
                  message: msg.session_locked ? vDesc : `${vDesc}${countNote}`,
                  dedupeKey: `ai_vio:${vType}:${nextAiTotal}`,
                });
              }
            }
          } catch {
            // ignore
          }
          };
        };
        connectWs();
      } catch {
        // ignore
      }
    }

    initSessionAndWs();
    return () => {
      cancelled = true;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    };
  }, [activeRoomId]);

  // Polling dự phòng kiểm tra trạng thái phòng thi đã bị đóng bởi Giảng viên
  const handleRoomClosedByInstructor = useCallback(() => {
    setExamState("completed");
    setIsLocked(true);
    showToast("PHÒNG THI ĐÃ KẾT THÚC: Giảng viên đã kết thúc phòng thi. Đang chuyển hướng...");
  }, []);
  useRoomSessionSync({
    roomId: activeRoomId,
    enabled: examState !== "completed",
    onRoomClosed: handleRoomClosedByInstructor,
  });

  // Chụp ảnh từ webcam của sinh viên
  const captureWebcamSnapshot = useCallback((): string | null => {
    return captureVideoSnapshot(localVideoRef.current, 640, 0.65);
  }, []);

  // Chụp ảnh toàn màn hình đang chia sẻ (dùng cho tab_switch / fullscreen_exit)
  const captureScreenSnapshot = useCallback(async (): Promise<string | null> => {
    return captureScreenSnapshotFromSources({
      videoEl: localScreenRef.current,
      mediaStreamTrack: localScreenTrackRef.current?.mediaStreamTrack ?? null,
      stream: localScreenStreamRef.current,
      maxWidth: 1280,
      quality: 0.7,
    });
  }, []);

  const reportViolationToBackend = useCallback(async (
    violationType: "tab_switch" | "copy_paste" | "fullscreen_exit",
    severity: "low" | "medium" | "high",
    description: string,
  ) => {
    const sessId = activeSessionIdRef.current || activeSessionId;
    if (!sessId) return;
    const preferScreen = violationType === "tab_switch" || violationType === "fullscreen_exit";
    const snapshotBase64 = preferScreen
      ? ((await captureScreenSnapshot()) || captureWebcamSnapshot())
      : captureWebcamSnapshot();

    try {
      const res = await fetchWithAuth<{
        session_locked?: boolean;
        effective_violations?: number;
        max_violations_allowed?: number;
        description?: string;
      }>("/api/v1/violations", {
        method: "POST",
        body: JSON.stringify({
          session_id: sessId,
          violation_type: violationType,
          severity,
          description,
          snapshot_url: snapshotBase64,
        }),
      });
      if (res?.session_locked) {
        setIsLocked(true);
        setLockReason((prev) =>
          prev ||
          res.description ||
          `Vượt quá ${res.max_violations_allowed || maxViolationsAllowedRef.current} lần vi phạm quy chế trong ca thi.`
        );
        setHelpRequested(false);
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem(getViolationStorageKeys(sessId).locked, "true");
          } catch {}
        }
        notifyStudent({
          kind: "violation",
          title: "Bài thi đã bị tạm khóa",
          message: `Đã ghi nhận ${res.effective_violations ?? maxViolationsAllowedRef.current}/${res.max_violations_allowed ?? maxViolationsAllowedRef.current} lần vi phạm quy chế. Vui lòng chờ Giảng viên phê duyệt mở khóa.`,
          dedupeKey: "session_auto_locked",
        });
      }
    } catch {
      // Bỏ qua lỗi mạng tạm thời
    }
  }, [activeSessionId, captureScreenSnapshot, captureWebcamSnapshot, notifyStudent]);
  reportViolationToBackendRef.current = reportViolationToBackend;

  const recordPasteAttempt = useCallback((description: string, lineCount?: number) => {
    const now = Date.now();
    // Chống đếm trùng 2 lần cho cùng 1 thao tác (ví dụ keydown Ctrl+V + paste event)
    if (now - lastPasteTsRef.current < 150) return;
    lastPasteTsRef.current = now;

    const sessId = activeSessionIdRef.current || activeSessionId;
    if (!pasteWarnedRef.current) {
      pasteWarnedRef.current = true;
      if (sessId && typeof window !== "undefined") {
        try {
          localStorage.setItem(getViolationStorageKeys(sessId).pasteWarned, "true");
        } catch {}
      }
      const warnMsg = lineCount
        ? `Chỉ được phép dán tối đa ${MAX_ALLOWED_PASTE_LINES} dòng/lần (bạn vừa dán ${lineCount} dòng). Đây là nhắc nhở lần đầu; lần tiếp theo sẽ bị ghi nhận vi phạm.`
        : "Hệ thống hạn chế dán nội dung từ ngoài vào phòng làm bài. Đây là nhắc nhở lần đầu; lần tiếp theo sẽ bị ghi nhận vi phạm.";
      notifyStudent({
        kind: "reminder",
        title: "Nhắc nhở quy chế dán code",
        message: warnMsg,
        dedupeKey: "paste_warn_1",
      });
      return;
    }

    // Cooldown 15 giây giữa các lần ghi nhận vi phạm dán code để tránh spam đếm chồng
    if (now - lastPasteViolationTsRef.current < 15000) {
      showToast(
        lineCount
          ? `Chỉ được phép dán tối đa ${MAX_ALLOWED_PASTE_LINES} dòng mỗi lần (nội dung dán có ${lineCount} dòng).`
          : "Hệ thống không cho phép dán nội dung từ ngoài vào phòng làm bài."
      );
      return;
    }
    lastPasteViolationTsRef.current = now;

    const nextPasteEff = Math.max(1, totalLockViolationsRef.current + 1 - unlockBaselineRef.current);
    setPasteCount((prev) => {
      const next = prev + 1;
      if (sessId && typeof window !== "undefined") {
        try {
          localStorage.setItem(getViolationStorageKeys(sessId).paste, String(next));
        } catch {}
      }
      return next;
    });
    showToast(
      isAutoLockEnabledRef.current
        ? `CẢNH BÁO VI PHẠM: Hệ thống đã ghi nhận hành vi dán mã nguồn sau khi đã nhắc nhở (Vi phạm ${nextPasteEff}/${maxViolationsAllowedRef.current} lần)!`
        : `CẢNH BÁO VI PHẠM: Hệ thống đã ghi nhận hành vi dán mã nguồn sau khi đã nhắc nhở (Vi phạm ${nextPasteEff} lần)!`
    );
    void reportViolationToBackend("copy_paste", "medium", description);
  }, [activeSessionId, reportViolationToBackend]);

  // Bắt mọi thao tác dán (Ctrl+V, Shift+Insert, chuột phải Paste) ở mức toàn trang khi đang làm bài
  useEffect(() => {
    if (!isExamActive) return;

    const handleGlobalPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isCodeEditor = Boolean(target?.closest('[data-code-editor="true"]'));
      const isOtherEditable =
        !isCodeEditor &&
        Boolean(
          target &&
            (target.tagName === "INPUT" ||
              target.tagName === "TEXTAREA" ||
              target.isContentEditable),
        );
      // Cho phép dán tự do vào ô Custom Input thử nghiệm; trình soạn code xử lý giới hạn 5 dòng riêng trong onPaste
      if (isOtherEditable || isCodeEditor) return;

      e.preventDefault();
      recordPasteAttempt("Sinh viên thực hiện thao tác dán (Paste) trong phòng làm bài.");
    };

    document.addEventListener("paste", handleGlobalPaste, true);
    return () => document.removeEventListener("paste", handleGlobalPaste, true);
  }, [isExamActive, recordPasteAttempt]);

  // Giám sát chuyển tab & rời cửa sổ: Lần 1 nhắc nhở tức thì, từ lần 2 trở đi báo vi phạm ngay lập tức
  useEffect(() => {
    const isTabSwitchAllowed =
      proctoringConfig?.allowTabSwitch === true ||
      (examRoomType === "lab" && proctoringConfig?.allowTabSwitch !== false);
    const shouldPenalize = shouldBlockTabSwitch && !isTabSwitchAllowed;

    const markReturnedToExamTab = () => {
      if (!document.hidden) {
        isOutsideExamTabRef.current = false;
      }
    };

    const recordTabOrWindowLeave = (reason: string) => {
      if (!isExamActive) return;
      // Bỏ qua sự kiện blur khi các hộp thoại xin quyền chia sẻ màn hình / toàn màn hình đang mở lúc mới vào phòng
      if (
        isRequestingScreenShare ||
        needsScreenShareOverlay ||
        showFullscreenWarningModal ||
        (isScreenShareRequired && !isScreenSharing)
      ) {
        return;
      }
      // Phòng thực hành hoặc phòng cho phép chuyển tab: không nhắc nhở và không ghi nhận vi phạm
      if (!shouldPenalize) return;

      // Chống bắn trùng cho cùng 1 lượt rời tab (vd visibilitychange + window.blur bắn cùng lúc)
      const now = Date.now();
      if (isOutsideExamTabRef.current || now - lastTabSwitchTsRef.current < 400) return;
      isOutsideExamTabRef.current = true;
      lastTabSwitchTsRef.current = now;

      const sessId = activeSessionIdRef.current || activeSessionId;

      if (!tabWarnedRef.current) {
        tabWarnedRef.current = true;
        if (sessId && typeof window !== "undefined") {
          try {
            localStorage.setItem(getViolationStorageKeys(sessId).tabWarned, "true");
          } catch {}
        }
        if (sessId) {
          fetchWithAuth(`/api/v1/sessions/${sessId}/tab-warned`, { method: "POST" }).catch(() => {});
        }
        notifyStudent({
          kind: "reminder",
          title: "Nhắc nhở rời màn hình thi (Lần 1)",
          message:
            "Bạn vừa rời khỏi cửa sổ làm bài. Đây là nhắc nhở lần đầu — từ lần thoát tab thứ 2 trở đi hệ thống sẽ lập tức ghi nhận vi phạm!",
          dedupeKey: "tab_warn_1",
        });
        return;
      }

      const nextTabEff = Math.max(1, totalLockViolationsRef.current + 1 - unlockBaselineRef.current);
      setTabSwitchCount((prev) => {
        const next = prev + 1;
        if (sessId && typeof window !== "undefined") {
          try {
            localStorage.setItem(getViolationStorageKeys(sessId).tab, String(next));
          } catch {}
        }
        return next;
      });

      notifyStudent({
        kind: "violation",
        title: "Vi phạm chuyển tab / rời màn hình",
        message: isAutoLockEnabledRef.current
          ? `Hệ thống đã lập tức ghi nhận vi phạm rời cửa sổ làm bài (Vi phạm ${nextTabEff}/${maxViolationsAllowedRef.current} lần).`
          : `Hệ thống đã lập tức ghi nhận vi phạm rời cửa sổ làm bài (Vi phạm ${nextTabEff} lần).`,
        dedupeKey: `tab_vio_${now}`,
      });
      void reportViolationToBackend("tab_switch", "high", reason);
    };

    function handleVisibilityChange() {
      if (document.hidden) {
        recordTabOrWindowLeave("Sinh viên chuyển tab hoặc ẩn cửa sổ làm bài trong ca thi.");
      } else {
        markReturnedToExamTab();
      }
    }

    function handleWindowBlur() {
      recordTabOrWindowLeave("Sinh viên chuyển tiêu điểm rời khỏi cửa sổ làm bài trong ca thi.");
    }

    function handleWindowFocus() {
      markReturnedToExamTab();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("focus", handleWindowFocus);
    window.addEventListener("pointerdown", markReturnedToExamTab);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("focus", handleWindowFocus);
      window.removeEventListener("pointerdown", markReturnedToExamTab);
    };
  }, [
    isExamActive,
    activeSessionId,
    shouldBlockTabSwitch,
    proctoringConfig,
    examRoomType,
    isRequestingScreenShare,
    isScreenShareRequired,
    isScreenSharing,
    needsScreenShareOverlay,
    showFullscreenWarningModal,
    reportViolationToBackend,
    notifyStudent,
  ]);

  // Giám sát khi sinh viên DỪNG chia sẻ màn hình giữa chừng khi đang làm bài
  const wasScreenSharingRef = useRef(false);
  useEffect(() => {
    // Nếu trước đó đang chia sẻ màn hình mà giờ bị dừng giữa chừng khi đang làm bài
    if (wasScreenSharingRef.current && !isScreenSharing && examState === "doing") {
      // 1. Hệ thống lập tức khóa lại giao diện và yêu cầu cấp quyền tiếp tục
      setShowScreenShareModal(true);

      // 2. Ghi nhận vi phạm theo cấu hình của Giảng viên
      const shouldRecordViolation =
        isScreenShareRequired ||
        shouldBlockTabSwitch ||
        proctoringConfig?.recordScreenShareStop !== false;

      if (shouldRecordViolation && !isLocked) {
        showToast("CẢNH BÁO QUY CHẾ: Bạn vừa dừng chia sẻ màn hình! Hành vi này đã được ghi nhận vi phạm.");
        void reportViolationToBackend(
          "tab_switch",
          proctoringConfig?.tabSwitchSeverity || "high",
          "Sinh viên dừng chia sẻ màn hình làm bài trong phiên thi."
        );

        const sessId = activeSessionIdRef.current || activeSessionId;
        setTabSwitchCount((prev) => {
          const next = prev + 1;
          if (sessId && typeof window !== "undefined") {
            try {
              localStorage.setItem(getViolationStorageKeys(sessId).tab, String(next));
            } catch {}
          }
          return next;
        });
      }
    }

    wasScreenSharingRef.current = isScreenSharing;
  }, [isScreenSharing, examState, isScreenShareRequired, shouldBlockTabSwitch, proctoringConfig, isLocked, activeSessionId, reportViolationToBackend]);

  const codeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [autocompleteItems, setAutocompleteItems] = useState<CodeSuggestionItem[]>([]);
  const [selectedSuggestionIdx, setSelectedSuggestionIdx] = useState<number>(0);
  const [autocompletePos, setAutocompletePos] = useState<{ top: number; left: number }>({ top: 36, left: 60 });

  const updateAutocomplete = useCallback(
    (nextCode: string, cursorPos: number, forceOpen = false) => {
      const items = getCodeSuggestions(nextCode, cursorPos, selectedLanguage, forceOpen);
      setAutocompleteItems(items);
      setSelectedSuggestionIdx(0);
      if (items.length > 0) {
        const before = nextCode.slice(0, cursorPos);
        const lines = before.split("\n");
        const lineIdx = lines.length - 1;
        const colIdx = lines[lineIdx].length;
        const scrollTop = codeTextareaRef.current?.scrollTop ?? 0;
        const top = Math.max(24, Math.min(240, 28 + lineIdx * 21 - scrollTop));
        const left = Math.max(48, Math.min(360, 56 + Math.min(colIdx, 36) * 8));
        setAutocompletePos({ top, left });
      }
    },
    [selectedLanguage]
  );

  const applySuggestion = useCallback(
    (item: CodeSuggestionItem) => {
      const target = codeTextareaRef.current;
      if (!target || !currentProblem) return;
      const val = codes[currentProblem.id] ?? "";
      const cursorPos = target.selectionStart ?? val.length;
      const { start } = extractCurrentWordPrefix(val, cursorPos);
      const nextVal = val.slice(0, start) + item.insertText + val.slice(cursorPos);
      const nextCursor =
        typeof item.cursorOffset === "number"
          ? start + item.cursorOffset
          : start + item.insertText.length;

      setCodes((prev) => ({
        ...prev,
        [currentProblem.id]: nextVal,
      }));
      setAutocompleteItems([]);
      requestAnimationFrame(() => {
        if (codeTextareaRef.current) {
          codeTextareaRef.current.focus();
          codeTextareaRef.current.selectionStart = codeTextareaRef.current.selectionEnd = nextCursor;
        }
      });
    },
    [codes, currentProblem]
  );

  // Hỗ trợ gợi ý code VS Code, tự đóng ngoặc/nháy, Tab, Enter thụt lề & Paste tối đa 5 dòng/lần
  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (isLocked) return;

    const target = e.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const val = target.value;

    // 1. Điều hướng popup gợi ý code (khi đang mở)
    if (autocompleteItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedSuggestionIdx((prev) => (prev + 1) % autocompleteItems.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedSuggestionIdx((prev) => (prev - 1 + autocompleteItems.length) % autocompleteItems.length);
        return;
      }
      if (e.key === "Tab" || e.key === "Enter") {
        e.preventDefault();
        const chosen = autocompleteItems[selectedSuggestionIdx] || autocompleteItems[0];
        if (chosen) applySuggestion(chosen);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setAutocompleteItems([]);
        return;
      }
    }

    // 2. Ctrl+Space: mở gợi ý code thủ công
    if (e.ctrlKey && e.code === "Space") {
      e.preventDefault();
      updateAutocomplete(val, start, true);
      return;
    }

    // 3. Tự động đóng ngoặc/nháy, Enter giữa {}, Backspace cặp rỗng, Shift+Tab
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      const smart = applyAutoCloseOrSmartKey(val, start, end, e.key, e.shiftKey);
      if (smart.handled) {
        e.preventDefault();
        target.value = smart.value;
        target.selectionStart = smart.selectionStart;
        target.selectionEnd = smart.selectionEnd;
        if (currentProblem) {
          setCodes((prev) => ({
            ...prev,
            [currentProblem.id]: smart.value,
          }));
        }
        setAutocompleteItems([]);
        return;
      }
    }

    // 4. Phím Tab: thụt dòng 4 spaces thay vì mất focus
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      const tabSpaces = "    ";
      const newVal = val.substring(0, start) + tabSpaces + val.substring(end);
      target.value = newVal;
      target.selectionStart = target.selectionEnd = start + tabSpaces.length;
      if (currentProblem) {
        setCodes((prev) => ({
          ...prev,
          [currentProblem.id]: newVal,
        }));
      }
      return;
    }

    // 5. Phím Enter: Tự động thụt lề (Auto-indent) theo dòng trước đó
    if (e.key === "Enter") {
      const lastLineBreak = val.lastIndexOf("\n", start - 1);
      const currentLine = val.substring(lastLineBreak + 1, start);
      const matchIndent = currentLine.match(/^[ \t]+/);
      let indent = matchIndent ? matchIndent[0] : "";

      const trimmedLine = currentLine.trimEnd();
      if (trimmedLine.endsWith("{") || trimmedLine.endsWith(":")) {
        indent += "    ";
      }

      if (indent.length > 0) {
        e.preventDefault();
        const newVal = val.substring(0, start) + "\n" + indent + val.substring(end);
        target.value = newVal;
        target.selectionStart = target.selectionEnd = start + 1 + indent.length;
        if (currentProblem) {
          setCodes((prev) => ({
            ...prev,
            [currentProblem.id]: newVal,
          }));
        }
        return;
      }
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (isLocked) return;
    const pastedText = e.clipboardData?.getData("text/plain") ?? "";
    const lineCount = countPasteLines(pastedText);
    if (lineCount > MAX_ALLOWED_PASTE_LINES) {
      e.preventDefault();
      recordPasteAttempt(
        `Sinh viên cố gắng dán ${lineCount} dòng mã nguồn (vượt mức tối đa ${MAX_ALLOWED_PASTE_LINES} dòng/lần).`,
        lineCount,
      );
    }
  }

  function showToast(msg: string) {
    const upper = msg.toUpperCase();
    const isViolation = upper.includes("KHÓA") || upper.includes("VI PHẠM") || upper.includes("CẢNH BÁO");
    const isReminder = upper.includes("NHẮC NHỞ");
    notifyStudent({
      kind: isViolation ? "violation" : isReminder ? "reminder" : "info",
      title: isViolation ? "Cảnh báo quy chế" : isReminder ? "Nhắc nhở" : "Thông báo",
      message: msg.replace(/^(NHẮC NHỞ|CẢNH BÁO VI PHẠM|CẢNH BÁO QUY CHẾ):\s*/i, ""),
    });
  }

  function pushInstructorNotice(
    title: string,
    message: string,
    noticeType: "info" | "warning" | "time" | "urgent" | "report" = "info",
    timestamp?: string
  ) {
    notifyStudent({
      kind: noticeType === "urgent" || noticeType === "report" ? "violation" : noticeType === "warning" || noticeType === "time" ? "reminder" : "announcement",
      title,
      message,
      timestamp,
      pinned: noticeType === "info",
    });
  }

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const handleRequestExamCamExempt = async () => {
    if (!activeRoomId || examCamExemptReqStatus !== "idle") return;
    setExamCamExemptReqStatus("sending");
    try {
      await fetchWithAuth(`/api/v1/support`, {
        method: "POST",
        body: JSON.stringify({
          room_id: activeRoomId,
          session_id: activeSessionIdRef.current || activeSessionId || undefined,
          issue_type: "technical",
          message: "[Yêu cầu miễn Camera] Sinh viên bị hư/mất camera trong lúc làm bài thi.",
        }),
      });
      setExamCamExemptReqStatus("sent");
      showToast("Đã gửi yêu cầu miễn Camera tới Giảng viên. Vui lòng giữ nguyên màn hình!");
    } catch (err: any) {
      setExamCamExemptReqStatus("idle");
      showToast(err?.message || "Không thể gửi yêu cầu miễn Camera lúc này.");
    }
  };

  const handleRequestInstructorHelp = async () => {
    if (!activeRoomId) return;
    setHelpRequested(true);
    try {
      await fetchWithAuth(`/api/v1/support`, {
        method: "POST",
        body: JSON.stringify({
          room_id: activeRoomId,
          session_id: activeSessionIdRef.current || activeSessionId || undefined,
          issue_type: "permission",
          message: `Yêu cầu mở khóa bài thi do vi phạm quy chế (rời tab: ${tabSwitchCount}, dán: ${pasteCount}, AI: ${aiViolationCount}).`
        })
      });
      showToast("Đã gửi yêu cầu mở khóa tới Giảng viên. Vui lòng giữ nguyên màn hình!");
    } catch (err: any) {
      setHelpRequested(false);
      showToast(err?.message || "Không thể gửi yêu cầu mở khóa lúc này. Vui lòng thử lại!");
    }
  };

  const handleRunAllTests = async () => {
    if (!currentProblem) return;
    const codeContent = (codes[currentProblem.id] ?? "").trim();
    if (!codeContent) {
      showToast("Vui lòng nhập mã nguồn trước khi chạy thử!");
      return;
    }
    const probId = currentProblem.id;
    setIsRunning(true);
    setTestResultsByProblem((prev) => ({ ...prev, [probId]: {} }));
    setCustomRunOutput(null);

    const rawLang = (selectedLanguage || "cpp").toLowerCase().trim();
    const normalizedLang =
      rawLang === "c++" || rawLang === "cpp"
        ? "cpp"
        : rawLang === "py" || rawLang.includes("python")
        ? "python"
        : rawLang.includes("java")
        ? "java"
        : rawLang;

    try {
      if (activeTestTab === "custom" || currentProblem.testcases.length === 0) {
        if (activeTestTab !== "custom") setActiveTestTab("custom");
        const data = await fetchWithAuth<{ stdout?: string; error?: string | null; execution_ms?: number }>("/api/v1/submissions/run", {
          method: "POST",
          body: JSON.stringify({
            code_content: codeContent,
            language: normalizedLang,
            custom_input: customInput,
          }),
        });
        setCustomRunOutput({
          stdout: data.stdout || "",
          error: data.error || null,
          time: `${((data.execution_ms || 0) / 1000).toFixed(2)}s`,
        });
      } else {
        const results: Record<number, { status: "passed" | "failed"; actualOutput: string; time: string }> = {};
        await Promise.all(
          currentProblem.testcases.map(async (tc) => {
            try {
              const data = await fetchWithAuth<{ stdout?: string; error?: string | null; execution_ms?: number }>("/api/v1/submissions/run", {
                method: "POST",
                body: JSON.stringify({
                  code_content: codeContent,
                  language: normalizedLang,
                  custom_input: tc.input,
                }),
              });
              const actual = (data.stdout ?? "").trim();
              const expected = (tc.expectedOutput ?? "").trim();
              const isPass = !data.error && actual === expected;
              results[tc.id] = {
                status: isPass ? "passed" : "failed",
                actualOutput: data.error ? String(data.error) : String(data.stdout ?? ""),
                time: `${((data.execution_ms || 0) / 1000).toFixed(2)}s`,
              };
            } catch (err) {
              results[tc.id] = {
                status: "failed",
                actualOutput: err instanceof Error ? err.message : "Lỗi kết nối máy chủ",
                time: "0.00s",
              };
            }
          }),
        );
        setTestResultsByProblem((prev) => ({ ...prev, [probId]: results }));
      }
      // Tự cuộn khung console xuống phần kết quả chạy để người dùng thấy ngay output/lỗi
      window.setTimeout(() => {
        if (consoleBodyRef.current) {
          consoleBodyRef.current.scrollTo({
            top: consoleBodyRef.current.scrollHeight,
            behavior: "smooth",
          });
        }
      }, 60);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Lỗi khi chạy thử code.");
    } finally {
      setIsRunning(false);
    }
  };

  const normalizeLangForSubmit = (lang: string) => {
    const l = (lang || "").toLowerCase().trim();
    if (l.includes("python") || l === "py") return "python";
    if (l.includes("java") && !l.includes("script")) return "java";
    if (l.includes("c++") || l.includes("cpp")) return "cpp";
    if (l === "c") return "c";
    return "cpp";
  };

  const handleSubmitSingleProblem = async () => {
    if (!currentProblem || !activeRoomId) return;
    if (!isProblemAnswered(currentProblem)) {
      showToast("Bạn chưa viết bài giải cho câu này (đang là khung code mẫu)!");
      return;
    }
    const qId = Number(currentProblem.question_id || currentProblem.id);
    if (isNaN(qId) || qId <= 0) {
      showToast("Không xác định được mã câu hỏi để nộp.");
      return;
    }

    const probId = currentProblem.id;
    const code = codes[probId] || "";
    const safeLang = normalizeLangForSubmit(selectedLanguage || currentProblem.language);
    const nextAttempt = (submittedProblems[probId]?.attempt || 0) + 1;

    setSubmittingProblemId(probId);
    try {
      const created = await fetchWithAuth<any>("/api/v1/submissions", {
        method: "POST",
        body: JSON.stringify({
          room_id: activeRoomId,
          question_id: qId,
          attempt_number: nextAttempt,
          code_content: code,
          language: safeLang,
        }),
      });

      setSubmittedProblems((prev) => ({
        ...prev,
        [probId]: {
          attempt: nextAttempt,
          code,
          status: created?.status || "pending",
          scoreText: "Đang chấm...",
        },
      }));
      showToast(`Đã nộp riêng Câu ${activeProblemIdx + 1} (lần ${nextAttempt})! Đang chấm tự động...`);

      const subId = created?.submission_id;
      if (subId) {
        let tries = 0;
        const pollSingle = async () => {
          tries += 1;
          try {
            const sub = await fetchWithAuth<any>(`/api/v1/submissions/${subId}`);
            if (sub && sub.status !== "pending" && sub.status !== "grading") {
              const pts = typeof sub.total_points === "number" ? sub.total_points : null;
              const maxPts = typeof sub.max_points === "number" && sub.max_points > 0 ? sub.max_points : currentProblem.points;
              const scoreText =
                isImmediatePublish && pts !== null
                  ? `${Math.round(pts * 10) / 10}/${maxPts}đ`
                  : "Đã chấm";
              setSubmittedProblems((prev) => ({
                ...prev,
                [probId]: {
                  ...(prev[probId] || { attempt: nextAttempt, code, status: "completed" }),
                  status: sub.status,
                  scoreText,
                },
              }));
              if (isImmediatePublish && pts !== null) {
                showToast(`Câu ${activeProblemIdx + 1} chấm xong: ${scoreText}`);
              }
              return;
            }
          } catch {
            // ignore transient polling error
          }
          if (tries < 8) {
            window.setTimeout(pollSingle, 1500);
          } else {
            setSubmittedProblems((prev) => ({
              ...prev,
              [probId]: {
                ...(prev[probId] || { attempt: nextAttempt, code, status: "pending" }),
                scoreText: "Đã nộp",
              },
            }));
          }
        };
        window.setTimeout(pollSingle, 1200);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thể nộp câu này. Vui lòng thử lại.");
    } finally {
      setSubmittingProblemId(null);
    }
  };

  const handleSubmitExam = async () => {
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      if (activeRoomId) {
        // Nộp mã nguồn cho các câu đã thực sự làm (bỏ qua câu chưa viết gì ngoài template mẫu và câu đã nộp riêng với code y hệt)
        for (const prob of examData.problems) {
          const qId = Number(prob.question_id || prob.id);
          if (isNaN(qId) || qId <= 0) continue;

          const code = codes[prob.id] || codes[String(prob.question_id)] || "";
          const prevSub = submittedProblems[prob.id];
          if (!isProblemAnswered(prob)) continue;
          if (prevSub && prevSub.code === code) continue;

          const safeLang = normalizeLangForSubmit(
            prob.id === currentProblem?.id ? selectedLanguage : prob.language || selectedLanguage
          );

          try {
            await fetchWithAuth("/api/v1/submissions", {
              method: "POST",
              body: JSON.stringify({
                room_id: activeRoomId,
                question_id: qId,
                attempt_number: (prevSub?.attempt || 0) + 1,
                code_content: code,
                language: safeLang,
              }),
            });
          } catch (subErr) {
            console.warn(`Lỗi khi nộp bài cho câu hỏi #${qId}:`, subErr);
          }
        }

        // Đánh dấu chính thức nộp bài trên Backend và kết thúc phiên thi
        await fetchWithAuth(`/api/v1/rooms/${activeRoomId}/submit-exam`, {
          method: "POST",
        }).catch(() => {});

        // Lưu cờ vào localStorage để ngăn vào lại phòng thi kể cả khi bấm back hoặc tải lại trang
        // Giữ lại exam_paste_ & exam_tab_switch_ để màn hình Hoàn thành luôn hiển thị đúng số liệu kể cả khi F5
        localStorage.setItem(`oculide_submitted_room_${activeRoomId}`, "true");
        localStorage.removeItem(`exam_start_timestamp_${activeRoomId}`);
        const sessId = activeSessionIdRef.current || activeSessionId;
        if (sessId) {
          const keys = getViolationStorageKeys(sessId);
          localStorage.removeItem(keys.locked);
          localStorage.removeItem(keys.baseline);
        }
        sessionStorage.removeItem("oculide_student_pending_exam");
      }

      // Tắt stream camera khi đã nộp bài
      if (localStream) {
        localStream.getTracks().forEach((track) => track.stop());
        setLocalStream(null);
      }

      setExamState("completed");
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Không thể nộp bài. Vui lòng thử lại.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
        if ("keyboard" in navigator && (navigator as any).keyboard?.lock) {
          try {
            await (navigator as any).keyboard.lock(["Escape", "Tab"]);
          } catch {}
        }
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
          setIsFullscreen(false);
          if ("keyboard" in navigator && (navigator as any).keyboard?.unlock) {
            try {
              (navigator as any).keyboard.unlock();
            } catch {}
          }
        }
      }
    } catch {}
  };

  return (
    <div className={`${examState === "doing" ? "h-screen overflow-hidden" : "min-h-screen overflow-x-hidden"} bg-slate-50 text-slate-800 dark:bg-neutral-950 dark:text-slate-300 font-sans flex flex-col select-none relative transition-colors duration-200`}>
      
      {/* Unified Notification Dock (Top-Center bên dưới Header — không chồng lấn & không che Editor/PIP Camera/Console) */}
      {examNotifications.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[440px] max-w-[calc(100vw-2rem)] flex flex-col gap-2 pointer-events-none"
        >
          {examNotifications.map((item) => {
            const isViolation = item.kind === "violation";
            const isReminder = item.kind === "reminder";
            const isAnnouncement = item.kind === "announcement";
            const cardCls = isViolation
              ? "border-rose-500 bg-rose-950/95 text-white"
              : isReminder
              ? "border-amber-400 bg-amber-950/95 text-amber-50"
              : isAnnouncement
              ? "border-indigo-400 bg-slate-900/95 text-white"
              : "border-emerald-500/70 bg-slate-900/95 text-emerald-50";
            return (
              <div
                key={item.id}
                className={`pointer-events-auto rounded-lg border px-4 py-3 shadow-2xl backdrop-blur-md transition-all animate-in fade-in slide-in-from-top-2 duration-200 ${cardCls}`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    {isAnnouncement ? (
                      <BellRing size={16} className="shrink-0 text-indigo-300 animate-pulse" />
                    ) : (
                      <ShieldAlert
                        size={16}
                        className={`shrink-0 ${
                          isViolation ? "text-rose-400" : isReminder ? "text-amber-300" : "text-emerald-400"
                        }`}
                      />
                    )}
                    <span className="text-xs font-bold truncate">
                      {item.sender ? `${item.sender} • ${item.title}` : item.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[10px] opacity-70">{item.timestamp}</span>
                    <button
                      type="button"
                      onClick={() => setExamNotifications((prev) => prev.filter((x) => x.id !== item.id))}
                      className="rounded px-1 text-xs opacity-75 hover:opacity-100 hover:bg-white/10 cursor-pointer"
                      aria-label="Đóng thông báo"
                    >
                      ✕
                    </button>
                  </div>
                </div>
                <p className="mt-1 text-xs leading-relaxed opacity-95 break-words">{item.message}</p>
                {item.pinned && (
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setExamNotifications((prev) => prev.filter((x) => x.id !== item.id))}
                      className="rounded bg-indigo-500 hover:bg-indigo-400 px-3 py-1 text-[11px] font-bold text-white transition cursor-pointer"
                    >
                      Đã hiểu
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Cảnh báo Thoát Toàn Màn Hình (Lockdown Enforcement) */}
      {showFullscreenWarningModal && examState === "doing" && lateApprovalState === "none" && !isLocked && !needsScreenShareOverlay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md rounded-lg border-2 border-rose-500 bg-slate-900 p-6 text-white shadow-2xl text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-500/20 text-rose-400">
              <ShieldAlert className="h-8 w-8 animate-bounce" />
            </div>
            <div className="space-y-1.5">
              <h3 className="font-serif text-lg font-bold text-white">
                Cảnh Báo: Chế Độ Khóa Toàn Màn Hình!
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Phòng thi này yêu cầu làm bài ở chế độ toàn màn hình (Lockdown Mode). Bạn vừa thoát hoặc thu nhỏ cửa sổ trình duyệt. Hành vi này đã được gửi về máy chủ giám sát.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                document.documentElement.requestFullscreen().catch(() => {});
                setShowFullscreenWarningModal(false);
              }}
              className="w-full rounded-md bg-rose-600 hover:bg-rose-500 py-2.5 text-xs font-bold text-white transition shadow-md cursor-pointer flex items-center justify-center gap-2"
            >
              <Maximize2 size={15} />
              Quay lại chế độ toàn màn hình ngay
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* HEADER BÀI THI: GỌN GÀNG, ĐẦY ĐỦ THÔNG TIN THEO CHUẨN UX HỌC THUẬT */}
      {/* ------------------------------------------------------------------ */}
      <header className="h-14 shrink-0 border-b border-slate-300 bg-white px-4 sm:px-6 flex items-center justify-between dark:border-white/10 dark:bg-neutral-900 transition-colors z-30">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand text-white font-bold text-xs shadow-sm">
            <Code2 size={20} />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-serif font-bold text-[#2A282D] dark:text-white truncate max-w-xs sm:max-w-md">
              {examData.title}
            </h1>
            <p className="text-[11px] text-slate-500 dark:text-[#a59fa3]">
              Mã ca thi: <span className="font-mono font-semibold text-slate-900 dark:text-[#e5a9b9]">{examData.roomCode}</span>
            </p>
          </div>
        </div>

        {/* Thanh Giám sát vi phạm + Đếm ngược + Nút Nộp bài */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          
          {/* Bộ đếm số lần vi phạm — luôn hiển thị rõ trên màn hình sinh viên */}
          {isAutoLockEnabled ? (
            <div
              data-testid="student-violation-badge"
              className="flex items-center gap-1.5 rounded-md bg-slate-50 border border-slate-300 px-2.5 sm:px-3 py-1.5 text-xs dark:bg-[#221e27] dark:border-white/10"
              title={`Tab: ${tabSwitchCount} | Dán: ${pasteCount} | Toàn màn hình: ${fullscreenExitCount} | AI: ${aiViolationCount}${unlockViolationBaseline > 0 ? ` | Tổng từ đầu ca: ${totalLockViolations}` : ""}`}
            >
              <span className="text-[#5a565e] dark:text-[#b0a7aa]">Vi phạm:</span>
              <span
                className={`font-mono font-bold px-2 py-0.5 rounded text-xs ${
                  effectiveViolations >= maxViolationsAllowed
                    ? "bg-rose-700 text-white"
                    : effectiveViolations > 0
                    ? "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300"
                    : "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-400"
                }`}
              >
                {effectiveViolations} / {maxViolationsAllowed}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <div className="hidden md:flex items-center gap-1.5 rounded-md bg-slate-50 border border-slate-300 px-3 py-1.5 text-xs dark:bg-[#221e27] dark:border-white/10">
                <span className="text-[#5a565e] dark:text-[#b0a7aa]">Chế độ:</span>
                <span className="font-mono font-bold px-2 py-0.5 rounded text-xs bg-emerald-100 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-400">
                  Thực hành
                </span>
              </div>
              <div
                data-testid="student-violation-badge"
                className="flex items-center gap-1.5 rounded-md bg-slate-50 border border-slate-300 px-2.5 sm:px-3 py-1.5 text-xs dark:bg-[#221e27] dark:border-white/10"
                title={`Tab: ${tabSwitchCount} | Dán: ${pasteCount} | Toàn màn hình: ${fullscreenExitCount} | AI: ${aiViolationCount}`}
              >
                <span className="text-[#5a565e] dark:text-[#b0a7aa]">Vi phạm:</span>
                <span
                  className={`font-mono font-bold px-2 py-0.5 rounded text-xs ${
                    effectiveViolations > 0
                      ? "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300"
                      : "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-400"
                  }`}
                >
                  {effectiveViolations} lần
                </span>
              </div>
            </div>
          )}

          {/* Đồng hồ đếm ngược */}
          <div
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 border font-mono font-bold text-xs sm:text-sm ${
              timeLeft < 300
                ? "bg-rose-50 border-rose-300 text-rose-700 dark:bg-rose-500/10 dark:border-rose-500/30 dark:text-rose-400"
                : "bg-slate-50 border-slate-300 text-slate-900 dark:bg-[#221e27] dark:border-white/10 dark:text-[#e5a9b9]"
            }`}
          >
            <Clock size={15} />
            <span>{formatTime(timeLeft)}</span>
          </div>

          {/* Nút Đổi Theme Sáng / Tối */}
          {mounted && (
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "Chuyển sang giao diện Sáng" : "Chuyển sang giao diện Tối"}
              className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-white/10 dark:bg-[#221e27] dark:text-amber-300 dark:hover:bg-[#2b2532] transition-colors cursor-pointer"
              aria-label="Đổi theme sáng / tối"
            >
              {theme === "dark" ? (
                <Sun size={16} className="text-amber-300" />
              ) : (
                <Moon size={16} className="text-slate-800" />
              )}
            </button>
          )}

          {/* Toàn màn hình */}
          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? "Thoát toàn màn hình" : "Chế độ toàn màn hình"}
            className="hidden md:flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-white/10 dark:bg-[#221e27] dark:text-slate-300 dark:hover:bg-[#2b2532] transition-colors cursor-pointer"
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>

          {/* Nút Nộp bài */}
          {examState === "doing" && !isLocked && (
            <button
              type="button"
              onClick={() => setExamState("confirm_submit")}
              className="system-primary-action inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-900 px-4 text-xs font-semibold text-white shadow-xs hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Send size={14} />
              <span>Nộp bài</span>
            </button>
          )}
        </div>
      </header>

      {/* Banner cảnh báo chia sẻ màn hình bắt buộc khi đang làm bài mà chưa share */}
      {examState === "doing" && isScreenShareRequired && !isScreenSharing && !needsScreenShareOverlay && !isLocked && lateApprovalState === "none" && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200 z-20">
          <div className="flex items-center gap-2">
            <Monitor className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 animate-pulse" />
            <span>
              <strong>YÊU CẦU QUY CHẾ:</strong> Bạn chưa chia sẻ màn hình làm bài. Vui lòng chia sẻ <strong>Toàn bộ màn hình (Entire Screen)</strong> hoặc <strong>Cửa sổ IDE</strong> để Giám thị theo dõi ca thi.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              enableScreenShare().then((success) => {
                if (!success) setShowScreenShareModal(true);
              });
            }}
            className="system-primary-action shrink-0 px-3.5 py-1.5 text-xs rounded-md font-bold bg-amber-600 hover:bg-amber-700 text-white shadow-xs transition-colors cursor-pointer"
          >
            Bật chia sẻ màn hình ngay
          </button>
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* KHÔNG GIAN LÀM BÀI: 2 CỘT CÂN ĐỐI TUYỆT ĐỐI (ĐỀ BÀI vs IDE) */}
      {/* ------------------------------------------------------------------ */}
      {examState === "doing" && (
        <>
          {/* THẺ VIDEO DUY TRÌ LIÊN TỤC TRONG VIEWPORT CHO PROCTORING CLIENT CHỤP FRAME PHÂN TÍCH */}
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            style={{
              position: "fixed",
              bottom: 0,
              right: 0,
              width: 160,
              height: 120,
              opacity: 0.001,
              pointerEvents: "none",
              zIndex: -1,
            }}
            aria-hidden="true"
          />
          <video
            ref={localScreenRef}
            autoPlay
            playsInline
            muted
            style={{
              position: "fixed",
              bottom: 0,
              right: 0,
              width: 160,
              height: 90,
              opacity: 0.001,
              pointerEvents: "none",
              zIndex: -1,
            }}
            aria-hidden="true"
          />
          {!currentProblem ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-white dark:bg-neutral-900">
            {isLoadingExam ? (
              <div className="space-y-4">
                <LoaderCircle className="h-10 w-10 animate-spin text-slate-800 dark:text-slate-200 mx-auto" />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Đang tải nội dung đề thi từ hệ thống...
                </p>
              </div>
            ) : (
              <div className="max-w-md space-y-4">
                <FileCode className="h-12 w-12 text-slate-400 mx-auto" />
                <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">
                  {examErrorMessage || "Phòng thi hiện chưa có câu hỏi nào"}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {examErrorCode === "FACE_VERIFICATION_REQUIRED"
                    ? "Vui lòng quay về Phòng chờ để hoàn tất xác thực khuôn mặt AI (hoặc gửi yêu cầu miễn Camera nếu bị hư webcam)."
                    : "Vui lòng liên hệ Giám thị hoặc Giảng viên phụ trách để cập nhật bộ đề thi cho phòng này."}
                </p>
                {examErrorCode === "FACE_VERIFICATION_REQUIRED" && activeRoomId ? (
                  <Link
                    href={`/student/waiting-room?roomId=${activeRoomId}`}
                    className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 cursor-pointer"
                  >
                    <ArrowLeft size={14} />
                    <span>Quay lại Phòng chờ để xác thực AI</span>
                  </Link>
                ) : (
                  <Link
                    href="/student/exams"
                    className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 cursor-pointer"
                  >
                    <ArrowLeft size={14} />
                    <span>Quay về danh sách phòng thi</span>
                  </Link>
                )}
              </div>
            )}
          </div>
        ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden relative">
          
          {/* CỘT TRÁI (5/12): ĐỀ BÀI & ĐIỀU HƯỚNG CÂU HỎI */}
          <div className="lg:col-span-5 min-h-0 flex flex-col border-r border-slate-300 bg-white dark:border-white/10 dark:bg-neutral-900 overflow-hidden relative transition-colors">
            
            {/* Tabs chọn câu hỏi */}
            <div className="flex items-center gap-1.5 border-b border-slate-300 bg-slate-50 p-2 overflow-x-auto dark:border-white/10 dark:bg-[#18151D]">
              {examData.problems.map((prob, idx) => {
                const isAnswered = isProblemAnswered(prob);
                const subInfo = submittedProblems[prob.id];
                return (
                  <button
                    key={prob.id}
                    type="button"
                    disabled={isLocked}
                    onClick={() => {
                      setActiveProblemIdx(idx);
                      setActiveTestTab(prob.testcases?.[0]?.id ?? "custom");
                    }}
                    className={`inline-flex h-8 items-center gap-2 rounded-md px-3 text-xs font-semibold transition-colors shrink-0 cursor-pointer ${
                      activeProblemIdx === idx
                        ? "system-selected-module shadow-xs"
                        : "bg-white text-[#5a565e] border border-slate-300 hover:bg-[#FAF9F9] dark:border-white/10 dark:bg-[#221e27] dark:text-[#b0a7aa] dark:hover:bg-[#2b2532]"
                    }`}
                  >
                    <FileText size={14} />
                    <span>Câu {idx + 1}</span>
                    {subInfo ? (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-mono text-emerald-700 dark:text-emerald-300">
                        {subInfo.scoreText || "Đã nộp"}
                      </span>
                    ) : isAnswered ? (
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" title="Đã chỉnh sửa bài làm" />
                    ) : (
                      <span className="h-1.5 w-1.5 rounded-full bg-slate-300 dark:bg-slate-600" title="Chưa làm" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Nội dung câu hỏi */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-slate-800 dark:text-slate-300 text-xs sm:text-sm leading-relaxed pb-16">
              <div className="flex items-center justify-between border-b border-slate-300 dark:border-white/10 pb-3">
                <h2 className="text-base font-serif font-bold text-[#2A282D] dark:text-white">
                  {currentProblem.title}
                </h2>
                <span className="rounded border border-brand-300 bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-[#f0c2cf]">
                  {currentProblem.points} Điểm
                </span>
              </div>

              <div className="whitespace-pre-line font-sans leading-relaxed">
                {currentProblem.description}
              </div>

              {/* Sample Testcases */}
              <div className="space-y-3 pt-3">
                <h3 className="text-xs font-serif font-bold uppercase tracking-wider text-slate-500 dark:text-[#a59fa3]">
                  Ví dụ mẫu (Sample Testcase):
                </h3>
                {currentProblem.testcases.slice(0, 1).map((tc) => (
                  <div key={tc.id} className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-xs">
                    <div className="rounded-md border border-slate-300 bg-slate-50 p-3 space-y-1 dark:border-white/10 dark:bg-[#221e27]">
                      <p className="text-[10px] font-sans font-bold text-slate-500 dark:text-[#a59fa3]">Input mẫu:</p>
                      <pre className="text-emerald-800 dark:text-emerald-400 whitespace-pre-wrap">{tc.input}</pre>
                    </div>
                    <div className="rounded-md border border-slate-300 bg-slate-50 p-3 space-y-1 dark:border-white/10 dark:bg-[#221e27]">
                      <p className="text-[10px] font-sans font-bold text-slate-500 dark:text-[#a59fa3]">Output kỳ vọng:</p>
                      <pre className="text-slate-900 dark:text-[#e5a9b9] whitespace-pre-wrap">{tc.expectedOutput}</pre>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Điều hướng Câu trước / Câu tiếp theo */}
            <div className="absolute bottom-0 left-0 right-0 h-14 border-t border-slate-300 bg-white p-2.5 flex items-center justify-between dark:border-white/10 dark:bg-neutral-900">
              <button
                type="button"
                disabled={activeProblemIdx === 0 || isLocked}
                onClick={() => {
                  setActiveProblemIdx((prev) => Math.max(0, prev - 1));
                  setActiveTestTab(1);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 transition-colors dark:border-white/10 dark:bg-neutral-900 dark:text-slate-300 dark:hover:bg-[#2b2532] cursor-pointer"
              >
                <ChevronLeft size={16} /> Câu trước
              </button>

              <span className="text-xs font-mono font-semibold text-slate-500 dark:text-[#a59fa3]">
                {activeProblemIdx + 1} / {examData.problems.length}
              </span>

              {activeProblemIdx < examData.problems.length - 1 ? (
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => {
                    setActiveProblemIdx((prev) => Math.min(examData.problems.length - 1, prev + 1));
                    setActiveTestTab(1);
                  }}
                  className="system-primary-action inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 transition-colors shadow-xs disabled:opacity-40 cursor-pointer"
                >
                  Câu tiếp theo <ChevronRight size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => setExamState("confirm_submit")}
                  className="system-primary-action inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors shadow-xs disabled:opacity-40 cursor-pointer"
                >
                  Hoàn thành <Send size={14} />
                </button>
              )}
            </div>
          </div>

          {/* CỘT PHẢI (7/12): TRÌNH SOẠN THẢO CODE, TOOLBAR, CONSOLE TEST */}
          <div className="lg:col-span-7 min-h-0 flex flex-col bg-[#FAF9F9] dark:bg-neutral-950 overflow-hidden relative transition-colors">
            
            {/* IDE Toolbar */}
            <div className="flex items-center justify-between border-b border-slate-300 bg-white px-4 py-2 shrink-0 dark:border-white/10 dark:bg-neutral-900">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-slate-500 dark:text-[#a59fa3] flex items-center gap-1.5">
                  <FileCode size={15} className="text-slate-900 dark:text-[#e5a9b9]" /> Ngôn ngữ:
                </span>
                <span className="rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800 dark:border-white/10 dark:bg-[#221e27] dark:text-slate-200">
                  {selectedLanguage.toLowerCase().includes("py")
                    ? "Python 3.10"
                    : selectedLanguage.toLowerCase().includes("java")
                    ? "Java 17"
                    : "C++ (GCC 11)"}
                </span>

                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() =>
                    currentProblem &&
                    setCodes((prev) => ({
                      ...prev,
                      [currentProblem.id]: getInitialCodeTemplate(selectedLanguage),
                    }))
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:text-[#a59fa3] dark:hover:text-white transition-colors cursor-pointer"
                >
                  <RotateCcw size={12} /> Đặt lại mẫu
                </button>
              </div>

              {/* Tình trạng AI Vision & Nút bật/tắt Camera & Trạng thái Chia sẻ Màn hình */}
              <div className="flex items-center gap-2">
                {isScreenSharing ? (
                  <div
                    title="Đang chia sẻ màn hình làm bài cho Giám thị"
                    className="flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300 select-none"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    <Monitor size={12} />
                    <span>Đang chia sẻ MH</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => enableScreenShare()}
                    title="Bấm để kích hoạt chia sẻ toàn màn hình cho Giám thị"
                    className="flex items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    <Monitor size={12} />
                    <span>Chia sẻ MH</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (isCameraOn && !isCameraOffAllowed) {
                      showToast("Phòng thi này bắt buộc bật Camera trong suốt quá trình làm bài.");
                      return;
                    }
                    handleToggleCamera();
                  }}
                  disabled={isCameraOn && !isCameraOffAllowed}
                  title={
                    isCameraOn
                      ? isCameraOffAllowed
                        ? "Tắt Camera (Được phép theo cấu hình phòng)"
                        : "Camera bắt buộc bật theo cấu hình phòng thi"
                      : "Bật Camera"
                  }
                  className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors ${
                    isCameraOn && !isCameraOffAllowed
                      ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300 opacity-85 cursor-not-allowed"
                      : isCameraOn
                      ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300 cursor-pointer"
                      : "border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 cursor-pointer"
                  }`}
                >
                  {isCameraOn ? <Camera size={12} /> : <CameraOff size={12} />}
                  <span>
                    {isCameraOn
                      ? isCameraOffAllowed
                        ? "Tắt Cam"
                        : "Cam Bắt Buộc"
                      : "Bật Cam"}
                  </span>
                </button>

                <div className="rounded-md bg-slate-50 border border-slate-300 px-2.5 py-1 text-[10px] font-mono text-[#5a565e] dark:bg-white/5 dark:border-white/10 dark:text-slate-300 flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                  <span>AI Proctoring</span>
                </div>

                <button
                  type="button"
                  onClick={() => setIsCameraExpanded(!isCameraExpanded)}
                  title={isCameraExpanded ? "Thu nhỏ camera giám sát" : "Mở rộng camera giám sát"}
                  className="flex items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-medium text-[#5a565e] hover:bg-[#eae5e7] dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <Camera size={13} className="text-slate-900 dark:text-[#e5a9b9]" />
                  <span>{isCameraExpanded ? "Ẩn cam" : "Hiện cam"}</span>
                  {isCameraExpanded ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                </button>
              </div>
            </div>

            {/* Trình soạn thảo Code (Textarea + Line Numbers + Gợi ý VS Code) */}
            <div className="flex-1 min-h-0 relative flex bg-white font-mono text-xs sm:text-sm dark:bg-[#18151D] overflow-hidden">
              {/* Cột số dòng */}
              <div className="w-11 shrink-0 select-none overflow-hidden border-r border-slate-300 bg-slate-50 py-3.5 text-right pr-2 text-slate-500 font-mono text-xs leading-relaxed dark:border-white/5 dark:bg-neutral-950 dark:text-slate-500">
                {Array.from({ length: Math.max(30, (codes[currentProblem.id] ?? "").split("\n").length) }).map((_, i) => (
                  <div key={i}>{i + 1}</div>
                ))}
              </div>

              {/* Textarea nhập code */}
              <textarea
                ref={codeTextareaRef}
                data-code-editor="true"
                value={codes[currentProblem.id] ?? ""}
                disabled={isLocked}
                onChange={(e) => {
                  if (activeRoomId && typeof window !== "undefined") {
                    const startKey = `exam_start_timestamp_${activeRoomId}`;
                    if (!localStorage.getItem(startKey)) {
                      localStorage.setItem(startKey, String(Date.now()));
                    }
                  }
                  const val = e.target.value;
                  const cursorPos = e.target.selectionStart ?? val.length;
                  setCodes((prev) => ({
                    ...prev,
                    [currentProblem.id]: val,
                  }));
                  updateAutocomplete(val, cursorPos, false);
                  proctorClientRef.current?.reportCodeChange(val.length);
                }}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                onBlur={() => {
                  setTimeout(() => setAutocompleteItems([]), 150);
                }}
                spellCheck={false}
                className="flex-1 resize-none bg-transparent p-3.5 text-[#2A282D] outline-none font-mono leading-relaxed placeholder:text-slate-500 disabled:opacity-40 dark:text-slate-300 dark:placeholder:text-slate-500"
                placeholder="// Viết mã nguồn bài giải tại đây (Hỗ trợ gợi ý code & tự đóng ngoặc • Dán tối đa 5 dòng/lần)..."
              />

              <CodeAutocompletePopup
                items={autocompleteItems}
                selectedIndex={selectedSuggestionIdx}
                position={autocompletePos}
                onSelect={applySuggestion}
              />
            </div>

            {/* PIP CAMERA CÓ THỂ KÉO DI CHUYỂN TỰ DO TRONG IDE */}
            {isCameraExpanded && (
              <div
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest("button")) return;
                  e.preventDefault();
                  cameraDragRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    originX: cameraOffset.x,
                    originY: cameraOffset.y,
                  };
                  setIsDraggingCamera(true);
                }}
                style={{
                  transform: `translate3d(${cameraOffset.x}px, ${cameraOffset.y}px, 0)`,
                }}
                title="Kéo để di chuyển khung camera"
                className={`absolute top-14 right-4 z-20 flex flex-col items-end gap-1 select-none touch-none ${
                  isDraggingCamera ? "cursor-grabbing" : "cursor-grab"
                }`}
              >
                <div className="relative h-28 w-40 overflow-hidden rounded-md border border-slate-300 bg-neutral-950 p-0.5 shadow-md dark:border-white/10">
                  <div className="relative h-full w-full rounded bg-black overflow-hidden flex items-center justify-center">
                    {localVideoTrack && !isUserCameraOff ? (
                      <LiveKitVideoFeed
                        track={localVideoTrack}
                        muted
                        className="h-full w-full object-cover"
                      />
                    ) : isCameraOffAllowed ? (
                      <div className="flex flex-col items-center justify-center gap-1.5 text-slate-400 p-2 text-center bg-stone-900/90 h-full w-full">
                        <CameraOff size={20} className="text-slate-500" />
                        <span className="text-[9px] font-mono">Camera đang tắt (Giảng viên không yêu cầu)</span>
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => handleToggleCamera(true)}
                          className="mt-1 rounded bg-stone-800 px-2 py-0.5 text-[9px] font-bold text-white hover:bg-stone-700 transition cursor-pointer"
                        >
                          Bật lại Cam
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-1.5 px-2 text-center text-slate-400">
                        <Camera size={20} className="animate-pulse text-slate-500" />
                        <span className="text-[9px] font-mono leading-tight">Đang kết nối camera...</span>
                        {activeRoomId && !isCameraExemptForMe && (
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            disabled={examCamExemptReqStatus !== "idle"}
                            onClick={handleRequestExamCamExempt}
                            className="rounded border border-amber-500/40 bg-amber-500/20 px-2 py-0.5 text-[9px] font-bold text-amber-200 hover:bg-amber-500/30 disabled:opacity-60 transition cursor-pointer"
                          >
                            {examCamExemptReqStatus === "sent"
                              ? "Đã xin miễn Cam"
                              : examCamExemptReqStatus === "sending"
                              ? "Đang gửi..."
                              : "Hư cam? Xin miễn"}
                          </button>
                        )}
                      </div>
                    )}

                    <div className="absolute bottom-1 left-1 right-1 flex items-center justify-between text-[8px] font-mono text-slate-300 bg-black/70 px-1 py-0.5 rounded">
                      <span>{livekitState === "connected" ? "LiveKit SFU" : "AI Camera"}</span>
                      {Boolean(localVideoTrack || localStream) ? (
                        <span className="text-emerald-400 font-bold">ON</span>
                      ) : (
                        <span className="text-rose-400 font-bold">OFF</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* CONSOLE & TESTCASE RUNNER PANEL */}
            <div className={`${isConsoleExpanded ? "h-[46vh]" : "h-64"} shrink-0 border-t border-slate-300 bg-white flex flex-col dark:border-white/10 dark:bg-neutral-900 transition-all duration-150`}>
              {/* Header của Console */}
              <div className="flex items-center justify-between gap-2 border-b border-slate-300 px-3 py-1.5 text-xs dark:border-white/10 bg-slate-50 dark:bg-[#18151D] shrink-0">
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {currentProblem.testcases.map((tc) => {
                    const res = testResults[tc.id];
                    return (
                      <button
                        key={tc.id}
                        type="button"
                        disabled={isLocked}
                        onClick={() => setActiveTestTab(tc.id)}
                        className={`inline-flex h-7.5 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                          activeTestTab === tc.id
                            ? "bg-white text-slate-900 border border-slate-300 shadow-xs dark:bg-white/10 dark:text-[#f0c2cf] dark:border-white/20"
                            : "text-[#5a565e] hover:text-[#2A282D] dark:text-[#b0a7aa] dark:hover:text-white"
                        }`}
                      >
                        <span>Testcase {tc.id}</span>
                        {res && (
                          res.status === "passed" ? (
                            <CheckCircle2 size={12} className="text-emerald-700 dark:text-emerald-400" />
                          ) : (
                            <XCircle size={12} className="text-rose-600 dark:text-rose-400" />
                          )
                        )}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => setActiveTestTab("custom")}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                      activeTestTab === "custom"
                        ? "bg-white text-slate-900 border border-slate-300 shadow-xs dark:bg-white/10 dark:text-[#f0c2cf] dark:border-white/20"
                        : "text-[#5a565e] hover:text-[#2A282D] dark:text-[#b0a7aa] dark:hover:text-white"
                    }`}
                  >
                    Tự nhập Input
                  </button>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsConsoleExpanded((v) => !v)}
                    title={isConsoleExpanded ? "Thu gọn khung kết quả" : "Mở rộng khung kết quả"}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10 cursor-pointer"
                  >
                    {isConsoleExpanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                    <span className="hidden sm:inline">{isConsoleExpanded ? "Thu gọn" : "Mở rộng"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleRunAllTests}
                    disabled={isRunning || isLocked}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors disabled:opacity-50 shrink-0 cursor-pointer dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
                  >
                    {isRunning ? (
                      <LoaderCircle size={14} className="animate-spin" />
                    ) : (
                      <Play size={14} />
                    )}
                    <span>Chạy thử Testcase</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSubmitSingleProblem}
                    disabled={submittingProblemId === currentProblem.id || isSubmitting || isLocked}
                    className="system-primary-action inline-flex h-8 items-center gap-1.5 rounded-md bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 transition-colors disabled:opacity-50 shrink-0 cursor-pointer shadow-xs"
                  >
                    {submittingProblemId === currentProblem.id ? (
                      <LoaderCircle size={14} className="animate-spin" />
                    ) : (
                      <Send size={13} />
                    )}
                    <span>Nộp câu này</span>
                  </button>
                </div>
              </div>

              {/* Console Body */}
              <div
                ref={consoleBodyRef}
                className="flex-1 min-h-0 p-3 pb-5 font-mono text-xs overflow-y-auto text-slate-800 dark:text-slate-300"
              >
                {typeof activeTestTab === "number" ? (
                  (() => {
                    const tc = currentProblem.testcases.find((t) => t.id === activeTestTab);
                    const res = testResults[activeTestTab];
                    if (!tc) return null;

                    return (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-2 gap-3 text-xs">
                          <div className="min-w-0">
                            <p className="text-[10px] font-sans font-bold text-slate-500 mb-1">Input:</p>
                            <pre className="rounded-md bg-slate-50 p-2 text-slate-800 border border-slate-300 dark:bg-[#221e27] dark:text-slate-300 dark:border-white/10 font-mono whitespace-pre-wrap break-words max-h-24 overflow-y-auto">{tc.input}</pre>
                          </div>
                          <div className="min-w-0">
                            <p className="text-[10px] font-sans font-bold text-slate-500 mb-1">Output kỳ vọng:</p>
                            <pre className="rounded-md bg-slate-50 p-2 text-slate-900 border border-slate-300 dark:bg-[#221e27] dark:text-[#e5a9b9] dark:border-white/10 font-mono whitespace-pre-wrap break-words max-h-24 overflow-y-auto">{tc.expectedOutput}</pre>
                          </div>
                        </div>

                        {res && (
                          <div className="pt-2 border-t border-slate-300 dark:border-white/10 space-y-1.5">
                            <div className="flex items-center gap-2">
                              <span className="font-sans font-bold text-slate-500">Kết quả chạy:</span>
                              {res.status === "passed" ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-bold">
                                  <CheckCircle2 size={13} /> PASSED ({res.time})
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-bold">
                                  <XCircle size={13} /> FAILED ({res.time})
                                </span>
                              )}
                            </div>
                            <pre className={`rounded-md bg-slate-50 p-2 border border-slate-300 dark:bg-[#221e27] dark:border-white/10 font-mono whitespace-pre-wrap break-words ${res.status === "passed" ? "text-emerald-800 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>
                              {res.actualOutput || "(Không có output)"}
                            </pre>
                          </div>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  <div className="space-y-2">
                    <p className="text-[10px] font-sans font-bold text-slate-500">Tự nhập Input tùy chỉnh để kiểm thử:</p>
                    <textarea
                      value={customInput}
                      onChange={(e) => setCustomInput(e.target.value)}
                      disabled={isLocked}
                      placeholder="Nhập dữ liệu testcase..."
                      className="w-full h-16 rounded-md border border-slate-300 bg-white p-2 text-xs font-mono text-slate-800 outline-none focus:border-slate-900 disabled:opacity-30 dark:border-white/10 dark:bg-[#221e27] dark:text-slate-300"
                    />
                    {customRunOutput && (
                      <div className="pt-2 border-t border-slate-200 dark:border-white/10 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-sans font-bold text-slate-500">
                              Kết quả chạy thử ({customRunOutput.time}):
                            </span>
                            {customRunOutput.error ? (
                              <span className="inline-flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-800/40">
                                <XCircle size={12} /> FAILED (Lỗi thực thi / Biên dịch)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800/40">
                                <CheckCircle2 size={12} /> CHẠY THÀNH CÔNG (OK)
                              </span>
                            )}
                          </div>
                          {currentProblem.testcases.length === 0 && (
                            <span className="text-[10px] font-sans text-slate-400">
                              Đề không có testcase mẫu — PASSED/FAILED theo đáp án được chấm khi bấm Hoàn thành nộp bài
                            </span>
                          )}
                        </div>
                        <pre className={`rounded-md bg-slate-50 p-2 border border-slate-300 dark:bg-[#221e27] dark:border-white/10 font-mono whitespace-pre-wrap break-words ${customRunOutput.error ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`}>
                          {customRunOutput.error || customRunOutput.stdout || "(Không có output)"}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

          </div>
        </div>
        )}
        </>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* PHASE 2: CONFIRM SUBMIT MODAL */}
      {/* ------------------------------------------------------------------ */}
      {examState === "confirm_submit" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-md border border-slate-300 bg-white p-6 shadow-xl space-y-5 dark:border-white/10 dark:bg-neutral-900">
            <div className="flex items-center gap-3 border-b border-slate-300 dark:border-white/10 pb-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                <AlertOctagon size={22} />
              </div>
              <div>
                <h2 className="text-base font-serif font-bold text-[#2A282D] dark:text-white">Xác nhận nộp bài thi</h2>
                <p className="text-xs text-slate-500 dark:text-[#a59fa3]">Kiểm tra lại trạng thái bài làm trước khi nộp chính thức</p>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              {examData.problems.map((prob, idx) => {
                const isAnswered = isProblemAnswered(prob);
                const subInfo = submittedProblems[prob.id];
                return (
                  <div key={prob.id} className="flex items-center justify-between rounded-md bg-slate-50 p-3 border border-slate-300 dark:bg-[#221e27] dark:border-white/10">
                    <span className="font-semibold text-[#2A282D] dark:text-white">Câu {idx + 1}: {prob.title}</span>
                    {subInfo ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 size={13} /> Đã nộp riêng ({subInfo.scoreText || `lần ${subInfo.attempt}`})
                      </span>
                    ) : isAnswered ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 size={13} /> Đã có bài làm
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
                        <HelpCircle size={13} /> Chưa làm
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {submitError && (
              <div className="rounded-md border border-rose-300 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300">
                {submitError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setExamState("doing")}
                className="rounded-md border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors disabled:opacity-50 dark:border-white/10 dark:bg-[#221e27] dark:text-slate-300 dark:hover:bg-[#2b2532] cursor-pointer"
              >
                Quay lại làm tiếp
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleSubmitExam}
                className="system-primary-action inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {isSubmitting ? <LoaderCircle size={14} className="animate-spin" /> : <Send size={14} />}
                <span>{isSubmitting ? "Đang nộp bài..." : "Xác nhận nộp bài"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* PHASE 3: COMPLETED SCREEN */}
      {/* ------------------------------------------------------------------ */}
      {examState === "completed" && (
        <main className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-md border border-slate-300 bg-white p-6 sm:p-8 text-center space-y-6 shadow-md dark:border-white/10 dark:bg-neutral-900">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
              <CheckCircle2 size={32} />
            </div>

            <div>
              <span className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-white/20 bg-slate-100 dark:bg-white/10 px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                HỆ THỐNG ĐÃ TIẾP NHẬN BÀI LÀM
              </span>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                {examRoomType === 'lab' ? 'Hoàn thành bài thực hành' : 'Hoàn thành ca thi'}
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Mã nguồn của bạn đã được ghi nhận và gửi đến hệ thống lưu trữ an toàn.
              </p>
            </div>

            {/* Quy tắc công bố điểm: Theo cấu hình phòng (autoPublishResults) hoặc mặc định Lab công bố ngay */}
            {isImmediatePublish ? (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-white/5 text-center space-y-2">
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Kết quả chấm điểm tự động (Máy chấm test case):
                </p>
                {labGradingResult?.loading ? (
                  <div className="py-2 flex flex-col items-center justify-center gap-1.5">
                    <LoaderCircle className="animate-spin text-slate-800 dark:text-slate-200" size={26} />
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Đang chấm điểm tự động trong Sandbox...
                    </p>
                  </div>
                ) : (
                  <>
                    <p className={`text-3xl font-black font-mono ${
                      (labGradingResult?.score10 ?? 0) >= 10
                        ? "text-emerald-600 dark:text-emerald-400"
                        : (labGradingResult?.score10 ?? 0) > 0
                        ? "text-amber-500 dark:text-amber-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}>
                      {labGradingResult?.score10 !== null && labGradingResult?.score10 !== undefined
                        ? `${labGradingResult.score10} / 10`
                        : "-- / 10"}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {labGradingResult?.details || "Kết quả chấm máy tự động."}
                    </p>
                  </>
                )}
              </div>
            ) : (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-white/5 text-center space-y-1.5">
                <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Quy chế bảo mật điểm thi
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Theo quy chế khảo thí, điểm số bài thi chính thức sẽ được công bố sau khi Giảng viên hoàn tất đối soát biên bản giám sát AI và nhấn nút công bố điểm.
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-left text-xs">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 space-y-1 dark:border-white/10 dark:bg-white/5">
                <p className="text-slate-500 dark:text-slate-400">Số lần cố gắng dán code</p>
                <p className="font-mono font-bold text-slate-900 dark:text-white text-sm">{pasteCount} lần</p>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 space-y-1 dark:border-white/10 dark:bg-white/5">
                <p className="text-slate-500 dark:text-slate-400">Số lần rời tab / cửa sổ</p>
                <p className="font-mono font-bold text-slate-900 dark:text-white text-sm">{tabSwitchCount} lần</p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <Link
                href="/student/submissions"
                className="system-primary-action w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-md bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-slate-800 transition-colors"
              >
                Xem danh sách bài nộp
                <ArrowRight size={15} />
              </Link>
              <Link
                href="/student"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-white/10 dark:bg-[#221e27] dark:text-slate-300 dark:hover:bg-[#2b2532] transition-colors"
              >
                Về trang tổng quan
              </Link>
            </div>
          </div>
        </main>
      )}

      {/* MÀN HÌNH ÉP CHIA SẺ MÀN HÌNH & TỰ ĐỘNG ÉP TOÀN MÀN HÌNH KHI ĐƯỢC CẤP QUYỀN */}
      {needsScreenShareOverlay && (
        <div
          onClick={!isRequestingScreenShare ? handleTriggerScreenShare : undefined}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-md p-4 cursor-pointer select-none"
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
            }}
            className="w-full max-w-lg rounded-2xl border border-rose-500/40 bg-neutral-900/95 p-7 sm:p-8 shadow-2xl text-center space-y-5 text-white cursor-default"
          >
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-rose-500/20 text-rose-400 border border-rose-500/40 animate-pulse">
              <Monitor size={40} />
            </div>

            <div className="space-y-2">
              <span className="inline-block px-3 py-1 rounded-full text-xs font-mono font-bold uppercase tracking-wider bg-rose-500/20 text-rose-300 border border-rose-500/30">
                Yêu cầu hệ thống bắt buộc
              </span>
              <h2 className="font-serif text-xl sm:text-2xl font-bold tracking-tight text-white">
                Cung Cấp Quyền Chia Sẻ Màn Hình
              </h2>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-md mx-auto">
                Hệ thống yêu cầu chia sẻ <strong>Toàn bộ màn hình (Entire Screen)</strong> để bắt đầu làm bài. Khi được cấp quyền, hệ thống sẽ tự động ép chế độ Toàn màn hình (Fullscreen).
              </p>
            </div>

            {screenShareError && (
              <div className="rounded-lg border border-rose-500/50 bg-rose-950/60 p-3.5 text-xs text-rose-200 text-left">
                {screenShareError}
              </div>
            )}

            <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-left space-y-1.5 text-xs text-slate-300">
              <p className="font-semibold text-white">Hướng dẫn:</p>
              <ul className="space-y-1 list-disc list-inside text-slate-300">
                <li>Bấm vào <strong>màn hình này</strong> để mở hộp thoại chia sẻ của trình duyệt.</li>
                <li>Chọn tab <strong>&quot;Toàn bộ màn hình&quot; (Entire Screen)</strong>.</li>
                <li>Bấm <strong>Chia sẻ (Share)</strong> để hệ thống tự động ép Fullscreen và mở giao diện bài thi.</li>
              </ul>
            </div>

            <div className="pt-2">
              <button
                type="button"
                disabled={isRequestingScreenShare}
                onClick={handleTriggerScreenShare}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-rose-600 py-4 font-serif text-xs sm:text-sm font-bold text-white shadow-xl hover:bg-rose-500 transition active:scale-98 cursor-pointer disabled:opacity-50"
              >
                <Monitor size={18} />
                <span>
                  {isRequestingScreenShare
                    ? "Đang chờ bạn chọn màn hình..."
                    : "Bấm vào đây để Cung cấp quyền chia sẻ màn hình"}
                </span>
              </button>
            </div>

            <p className="font-mono text-[11px] text-slate-400">
              * Hệ thống sẽ tự động chuyển sang chế độ Toàn màn hình (Fullscreen) ngay sau khi được cấp quyền.
            </p>
          </div>
        </div>
      )}

      {/* MODAL CẢNH BÁO QUY CHẾ: KHÔNG ĐƯỢC TỰ Ý THOÁT PHÒNG THI */}
      {showExitPreventedModal && !isLocked && lateApprovalState === "none" && !needsScreenShareOverlay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-xl border border-amber-500/30 bg-white p-6 shadow-2xl dark:border-amber-500/30 dark:bg-neutral-900 space-y-4 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30">
              <ShieldAlert size={28} />
            </div>
            <div className="space-y-1.5">
              <h3 className="font-serif text-lg font-bold text-slate-900 dark:text-white">
                Không Thể Tự Ý Rời Khỏi Phòng Thi
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Theo quy chế khảo thí, sinh viên đang trong phiên làm bài <strong>tuyệt đối không được tự ý rời khỏi phòng thi</strong> khi chưa hoàn thành bài thi.
              </p>
            </div>
            <div className="rounded-md border border-amber-200 dark:border-amber-500/20 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 text-left">
              Nếu bạn đã hoàn thành bài làm, vui lòng bấm nút <strong>&quot;Nộp bài&quot;</strong> ở góc trên bên phải màn hình để hệ thống ghi nhận kết quả chính thức.
            </div>
            <button
              type="button"
              onClick={() => setShowExitPreventedModal(false)}
              className="w-full rounded-md bg-slate-900 py-3 font-serif text-xs sm:text-sm font-bold text-white hover:bg-slate-800 transition cursor-pointer"
            >
              Đã hiểu, quay lại làm bài
            </button>
          </div>
        </div>
      )}

      {/* MÀN HÌNH MÁY BỊ KHÓA / TREO BÀI THI DO VI PHẠM (độc lập với currentProblem để luôn hiển thị cả khi F5 lúc đang bị khóa) */}
      {isLocked && examState === "doing" && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-md border border-rose-300 bg-white dark:border-rose-500/40 dark:bg-neutral-900 p-6 shadow-xl space-y-5 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-md bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30">
              <Lock size={28} />
            </div>

            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1 rounded bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700 dark:bg-rose-500/10 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30">
                <ShieldAlert size={14} /> BÀI THI BỊ TẠM KHÓA
              </span>
              <h2 className="text-lg font-serif font-bold text-[#2A282D] dark:text-white">
                Đã ghi nhận {effectiveViolations} / {maxViolationsAllowed} sự kiện vi phạm
              </h2>
              {unlockViolationBaseline > 0 && (
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  (Tổng vi phạm quy chế tích lũy: {totalLockViolations})
                </p>
              )}
              <p className="text-xs text-slate-600 dark:text-[#a59fa3] leading-relaxed">
                {lockReason ||
                  "Hệ thống đã tạm dừng làm bài do vượt quá số lần cảnh báo quy chế. Vui lòng liên hệ Giảng viên phụ trách để thẩm định và mở khóa."}
              </p>
            </div>

            {/* Danh sách vi phạm */}
            <div className="rounded-md bg-slate-50 dark:bg-[#221e27] p-3.5 border border-slate-300 dark:border-white/10 text-xs space-y-2 text-left">
              <p className="font-bold text-[#2A282D] dark:text-white">Nhật ký sự kiện:</p>
              <div className="flex justify-between text-[#5a565e] dark:text-[#b0a7aa]">
                <span>• Lần rời tab/cửa sổ thi:</span>
                <span className="font-bold font-mono text-rose-600 dark:text-rose-400">{tabSwitchCount} lần</span>
              </div>
              <div className="flex justify-between text-[#5a565e] dark:text-[#b0a7aa]">
                <span>• Lần cố gắng dán code:</span>
                <span className="font-bold font-mono text-amber-600 dark:text-amber-400">{pasteCount} lần</span>
              </div>
              <div className="flex justify-between text-[#5a565e] dark:text-[#b0a7aa]">
                <span>• Thoát toàn màn hình:</span>
                <span className="font-bold font-mono text-amber-600 dark:text-amber-400">{fullscreenExitCount} lần</span>
              </div>
              <div className="flex justify-between text-[#5a565e] dark:text-[#b0a7aa]">
                <span>• Cảnh báo AI Vision / Khuôn mặt:</span>
                <span className="font-bold font-mono text-rose-600 dark:text-rose-400">{aiViolationCount} lần</span>
              </div>
            </div>

            {/* Hướng dẫn quy chế: Sinh viên tuyệt đối không thể tự mở khóa */}
            <div className="rounded-md bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 p-3 text-xs text-amber-900 dark:text-amber-200 text-left space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle size={14} className="text-amber-600 shrink-0" />
                Quy định mở khóa bài thi:
              </p>
              <p className="text-[11px] leading-relaxed">
                Theo quy chế thi trực tuyến Oculide, <b>thí sinh không thể tự mở khóa</b> bài làm. Vui lòng giữ nguyên màn hình và liên hệ Giảng viên giám thị để được kiểm tra và kích hoạt mở khóa từ xa.
              </p>
            </div>

            <div className="pt-1 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleRequestInstructorHelp}
                disabled={helpRequested}
                className="system-primary-action inline-flex items-center justify-center gap-2 rounded-md bg-slate-900 py-2.5 px-4 text-xs font-semibold text-white hover:bg-slate-800 transition-colors shadow-sm disabled:opacity-60 cursor-pointer"
              >
                {helpRequested ? (
                  <>
                    <CheckCircle2 size={15} className="text-emerald-400" />
                    <span>Đã gửi tín hiệu tới Giảng viên — Đang chờ phê duyệt...</span>
                  </>
                ) : (
                  <>
                    <Send size={14} />
                    <span>Gửi thông báo trợ giúp tới Giảng viên</span>
                  </>
                )}
              </button>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5">
                <LoaderCircle size={13} className="animate-spin text-slate-400" />
                Hệ thống sẽ tự động mở khóa ngay khi Giảng viên nhấn duyệt.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* MÀN HÌNH CHỜ GIẢNG VIÊN DUYỆT VÀO PHÒNG TRỄ */}
      {lateApprovalState !== "none" && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-neutral-950/90 p-4 backdrop-blur-md">
          <div className="w-full max-w-md rounded-xl border border-amber-500/40 bg-white p-7 text-center shadow-2xl space-y-4 dark:bg-neutral-900">
            <div
              className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full border ${
                lateApprovalState === "rejected"
                  ? "border-rose-300 bg-rose-50 text-rose-600 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300"
                  : "border-amber-300 bg-amber-50 text-amber-600 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300"
              }`}
            >
              <Clock size={30} className={lateApprovalState === "pending" ? "animate-pulse" : ""} />
            </div>

            <h2 className="font-serif text-lg font-bold text-slate-900 dark:text-white">
              {lateApprovalState === "rejected"
                ? "Yêu Cầu Vào Phòng Trễ Bị Từ Chối"
                : "Bạn Vào Phòng Trễ Giờ — Đang Chờ Duyệt"}
            </h2>

            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {lateApprovalState === "rejected"
                ? "Giảng viên đã từ chối yêu cầu tham gia làm bài trễ của bạn cho phòng này. Vui lòng liên hệ trực tiếp Giảng viên coi thi nếu có nhầm lẫn."
                : "Phòng thi đã bắt đầu trước khi bạn vào. Hệ thống đã gửi cảnh báo tới Giảng viên giám sát — đề thi sẽ tự động mở ngay khi Giảng viên bấm duyệt."}
            </p>

            {lateApprovalState === "pending" ? (
              <div className="flex items-center justify-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                <LoaderCircle size={15} className="animate-spin" />
                <span>Đang chờ Giảng viên phê duyệt...</span>
              </div>
            ) : (
              <Link
                href="/student/exams"
                className="inline-flex w-full items-center justify-center rounded-md bg-slate-900 py-2.5 text-xs font-bold text-white hover:bg-slate-800 transition"
              >
                Quay về danh sách phòng thi
              </Link>
            )}
          </div>
        </div>
      )}

    </div>
  );
}
