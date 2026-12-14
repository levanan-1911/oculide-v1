'use client';

import React, { useEffect, useRef, useState } from 'react';
import LiveKitVideoFeed from '@/components/livekit/LiveKitVideoFeed';
import { captureScreenSnapshotFromSources } from '@/utils/proctoringCapture';
import {
  X,
  Video,
  Monitor,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  Send,
  Camera,
  CameraOff,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  Clock,
  User,
  Laptop,
  CheckCircle2,
  FileCode2,
  Terminal,
  Layers,
  Sparkles,
  Eye,
  Info,
  Unlock,
} from 'lucide-react';

export interface StudentDetailInfo {
  id: string;
  userId?: number;
  name: string;
  status: 'normal' | 'warning' | 'critical' | 'submitted';
  statusText: string;
  sessionStateText?: string;
  latestAlertText?: string | null;
  isLate?: boolean;
  isLocked?: boolean;
  isAbsent?: boolean;
  violationsCount: number;
  entryTime: string;
  fps: number;
  deviceInfo?: string;
  trustScore: number;
  studentClass: string;
  passedCases: string;
  gazeStatus: string;
  faceDetected: number;
  activeApp: string;
  currentFile: string;
  codeSnippet: string;
  timeline: {
    time: string;
    text: string;
    type: 'info' | 'warning' | 'critical' | 'code';
  }[];
}

interface StudentDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  student: StudentDetailInfo | null;
  sessionType: 'LAB' | 'EXAM';
  requireCamera: boolean;
  isCameraExempt?: boolean;
  environmentLabel?: string;
  videoTrack?: any;
  screenTrack?: any;
  onSendNotice: (studentId: string, studentName: string) => void;
  onRecordViolation: (studentId: string) => void;
  onCaptureSnapshot?: (student: StudentDetailInfo, snapshotBase64: string) => Promise<boolean> | boolean | void;
  onToggleCameraExempt?: (student: StudentDetailInfo, exempt: boolean) => void;
  onUnlockStudent?: (student: StudentDetailInfo) => void;
  onNextStudent?: () => void;
  onPrevStudent?: () => void;
}

export default function StudentDetailModal({
  isOpen,
  onClose,
  student,
  sessionType,
  requireCamera,
  isCameraExempt = false,
  environmentLabel,
  videoTrack,
  screenTrack,
  onSendNotice,
  onRecordViolation,
  onCaptureSnapshot,
  onToggleCameraExempt,
  onUnlockStudent,
  onNextStudent,
  onPrevStudent,
}: StudentDetailModalProps) {
  const [snapshotStatus, setSnapshotStatus] = useState<'idle' | 'saved' | 'empty' | 'error'>('idle');
  const [viewMode, setViewMode] = useState<'screen-pip' | 'split' | 'screen-only'>('screen-pip');
  const [activeTab, setActiveTab] = useState<'info' | 'timeline'>('info');
  const mainStreamContainerRef = useRef<HTMLDivElement | null>(null);
  const splitCamContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSnapshotStatus('idle');
  }, [student?.userId, student?.id]);

  if (!isOpen || !student) return null;

  const studentStreamKey = String(student.userId ?? student.id);

  const handleTakeSnapshot = async () => {
    const mainVideos = mainStreamContainerRef.current?.querySelectorAll('video') || [];
    const primaryVideoEl = mainVideos[0] ?? null;
    const secondaryVideoEl = mainVideos[1] ?? splitCamContainerRef.current?.querySelector('video') ?? null;

    let snapshotBase64: string | null = null;
    if (screenTrack) {
      snapshotBase64 = await captureScreenSnapshotFromSources({
        videoEl: primaryVideoEl,
        mediaStreamTrack: screenTrack?.mediaStreamTrack ?? null,
        maxWidth: 1280,
        quality: 0.7,
      });
    }
    if (!snapshotBase64 && videoTrack) {
      const camVideoEl = screenTrack ? secondaryVideoEl : primaryVideoEl || secondaryVideoEl;
      snapshotBase64 = await captureScreenSnapshotFromSources({
        videoEl: camVideoEl,
        mediaStreamTrack: videoTrack?.mediaStreamTrack ?? null,
        maxWidth: 640,
        quality: 0.65,
      });
    }

    if (!snapshotBase64) {
      setSnapshotStatus('empty');
      setTimeout(() => setSnapshotStatus('idle'), 2500);
      return;
    }

    try {
      if (onCaptureSnapshot) {
        const saved = await onCaptureSnapshot(student, snapshotBase64);
        if (saved === false) {
          setSnapshotStatus('error');
          setTimeout(() => setSnapshotStatus('idle'), 2500);
          return;
        }
      }
      setSnapshotStatus('saved');
      setTimeout(() => setSnapshotStatus('idle'), 2500);
    } catch {
      setSnapshotStatus('error');
      setTimeout(() => setSnapshotStatus('idle'), 2500);
    }
  };

  const hasAlert = student.status === 'warning' || student.status === 'critical';
  // Camera hiển thị nếu buổi kiểm tra (bắt buộc) hoặc buổi lab có yêu cầu bật camera
  const showWebcam = sessionType === 'EXAM' || requireCamera;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 dark:bg-stone-950/80 p-2 sm:p-5 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-6xl rounded-md border border-slate-300 bg-white text-slate-900 shadow-2xl transition-all my-auto max-h-[96vh] flex flex-col overflow-hidden dark:border-white/10 dark:bg-neutral-950 dark:text-stone-100">
        {/* ── 1. HEADER MODAL: ĐỊNH DANH SINH VIÊN & ĐIỀU HƯỚNG ── */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 shrink-0 bg-slate-50 dark:border-white/10 dark:bg-neutral-900">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-white text-slate-700 border border-slate-200 dark:bg-white/5 dark:text-stone-300 dark:border-white/10">
              <Monitor className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-serif font-bold tracking-tight text-slate-900 dark:text-stone-100">
                  {student.name}
                </h2>
                <span className="font-mono text-xs text-slate-800 font-bold bg-slate-200/70 px-2 py-0.5 rounded border border-slate-300 dark:text-stone-200 dark:bg-white/10 dark:border-white/10">
                  {student.id}
                </span>
                <span className="text-xs text-slate-500 dark:text-stone-400 font-medium">({student.studentClass})</span>

                {/* Badge Trạng thái */}
                <span
                  className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[10px] font-mono font-bold bg-white text-slate-700 border border-slate-300 dark:bg-white/10 dark:text-stone-300 dark:border-white/10"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      hasAlert ? 'bg-brand' : 'bg-slate-400 dark:bg-stone-400'
                    }`}
                  />
                  {student.status === 'critical'
                    ? 'Vi phạm'
                    : student.status === 'warning'
                    ? 'Cảnh báo'
                    : student.status === 'submitted'
                    ? 'Đã nộp bài'
                    : 'Bình thường'}
                </span>

                {(student.isLate ||
                  student.statusText?.includes('muộn') ||
                  student.sessionStateText?.includes('muộn')) && (
                  <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-mono font-bold bg-amber-50 text-amber-800 border border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40">
                    <Clock className="h-2.5 w-2.5" />
                    Điểm danh muộn
                  </span>
                )}
                {isCameraExempt && (
                  <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-mono font-bold bg-sky-50 text-sky-800 border border-sky-300 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/40">
                    <CameraOff className="h-2.5 w-2.5" />
                    Miễn Camera
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-stone-400 mt-0.5">
                Thiết bị: <strong className="text-slate-800 dark:text-stone-200">{student.deviceInfo || 'Thiết bị cá nhân'}</strong> • Vào phòng: <span className="font-mono">{student.entryTime}</span>
              </p>
            </div>
          </div>

          {/* Chọn chế độ hiển thị & Nút chuyển thí sinh */}
          <div className="flex items-center gap-2">
            {/* Bộ chọn layout */}
            {showWebcam && (
              <div className="hidden sm:flex items-center rounded-md bg-slate-200/70 p-0.5 border border-slate-300 dark:bg-stone-900/80 dark:border-white/10 text-xs">
                <button
                  type="button"
                  onClick={() => setViewMode('screen-pip')}
                  className={`rounded px-2.5 py-1 text-[11px] font-serif font-bold transition cursor-pointer ${
                    viewMode === 'screen-pip'
                      ? 'bg-brand text-white shadow-2xs'
                      : 'bg-transparent text-slate-600 hover:text-slate-900 dark:text-stone-400 dark:hover:text-white'
                  }`}
                >
                  Màn hình + Cam (PiP)
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('split')}
                  className={`rounded px-2.5 py-1 text-[11px] font-serif font-bold transition cursor-pointer ${
                    viewMode === 'split'
                      ? 'bg-brand text-white shadow-2xs'
                      : 'bg-transparent text-slate-600 hover:text-slate-900 dark:text-stone-400 dark:hover:text-white'
                  }`}
                >
                  Song song
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('screen-only')}
                  className={`rounded px-2.5 py-1 text-[11px] font-serif font-bold transition cursor-pointer ${
                    viewMode === 'screen-only'
                      ? 'bg-brand text-white shadow-2xs'
                      : 'bg-transparent text-slate-600 hover:text-slate-900 dark:text-stone-400 dark:hover:text-white'
                  }`}
                >
                  Chỉ Màn hình
                </button>
              </div>
            )}

            {/* Chuyển SV */}
            {onPrevStudent && (
              <button
                type="button"
                onClick={onPrevStudent}
                className="flex h-8 items-center gap-1 rounded-md bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer border border-slate-300 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700 dark:hover:text-white dark:border-white/10"
              >
                <ChevronLeft className="h-4 w-4" />
                <span className="hidden sm:inline">Trước</span>
              </button>
            )}

            {onNextStudent && (
              <button
                type="button"
                onClick={onNextStudent}
                className="flex h-8 items-center gap-1 rounded-md bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer border border-slate-300 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700 dark:hover:text-white dark:border-white/10"
              >
                <span className="hidden sm:inline">Sau</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-md bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition cursor-pointer ml-1 border border-slate-300 dark:bg-stone-800 dark:text-stone-400 dark:hover:bg-stone-700 dark:hover:text-white dark:border-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* ── 2. NỘI DUNG CHÍNH: MÀN HÌNH SINH VIÊN + WEBCAM ── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 overflow-y-auto">
          {/* CỘT TRÁI (8 Cột): Khung Màn hình sinh viên + Webcam */}
          <div className="lg:col-span-8 p-4 sm:p-5 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-white/10 bg-white dark:bg-neutral-950 flex flex-col justify-between space-y-4">
            {/* KHUNG STREAM CHÍNH: MÀN HÌNH HOẶC WEBCAM LIVE */}
            <div ref={mainStreamContainerRef} className="relative aspect-video w-full rounded-md bg-black overflow-hidden border border-slate-300 dark:border-white/10 shadow-lg dark:shadow-2xl">
              {screenTrack ? (
                /* Có luồng Màn hình LiveKit thật */
                <LiveKitVideoFeed
                  key={`detail-main-screen-${studentStreamKey}-${screenTrack.sid || 'screen'}`}
                  track={screenTrack}
                  muted
                  className="h-full w-full object-contain bg-black"
                />
              ) : videoTrack && viewMode === 'screen-only' ? (
                /* Nếu chọn chỉ xem và chỉ có webcam */
                <LiveKitVideoFeed
                  key={`detail-main-cam-${studentStreamKey}-${videoTrack.sid || 'cam'}`}
                  track={videoTrack}
                  muted
                  className="h-full w-full object-cover"
                />
              ) : student.status === 'submitted' ? (
                /* Thí sinh đã nộp bài */
                <div className="absolute inset-0 bg-neutral-950 flex flex-col items-center justify-center p-6 text-center space-y-3">
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                    <CheckCircle2 className="h-8 w-8" />
                  </div>
                  <h3 className="text-base font-bold text-white font-serif">Thí sinh đã nộp bài thành công</h3>
                  <p className="text-xs text-stone-400 max-w-sm">
                    Bài thi đã được ghi nhận vào hệ thống CSDL và đóng phiên làm bài. Thí sinh đã rời khỏi phòng thi.
                  </p>
                </div>
              ) : (
                /* Chưa nhận được luồng chia sẻ màn hình thật từ LiveKit */
                <div className="absolute inset-0 bg-neutral-950 flex flex-col items-center justify-center p-6 text-center space-y-3">
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-stone-900 border border-white/10 text-stone-400">
                    <Monitor className="h-7 w-7" />
                  </div>
                  <div className="space-y-1 max-w-md">
                    <h3 className="text-sm font-bold text-white font-serif">
                      Chưa nhận được luồng chia sẻ màn hình
                    </h3>
                    <p className="text-xs text-stone-400 leading-relaxed">
                      Thí sinh có thể đang ở bước kiểm tra thiết bị / phòng chờ, hoặc chưa cấp quyền chia sẻ màn hình trong trình duyệt.
                    </p>
                  </div>
                </div>
              )}

              {/* Tag MÀN HÌNH CHIA SẺ LIVE */}
              <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 rounded bg-black/80 px-2 py-0.5 text-[10px] font-mono text-white backdrop-blur-xs border border-white/10 z-10">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    screenTrack ? 'bg-emerald-400' : 'bg-stone-400'
                  }`}
                />
                <span>
                  {screenTrack ? 'MÀN HÌNH SV • LIVE STREAM' : 'MÀN HÌNH SOẠN THẢO SV'}
                </span>
              </div>

              {/* WEBCAM SINH VIÊN (Picture-in-Picture ở góc dưới bên phải) */}
              {showWebcam && viewMode === 'screen-pip' && student.status !== 'submitted' && (
                <div className="absolute bottom-3 right-3 w-44 sm:w-52 aspect-video rounded-md bg-stone-950 border border-white/20 shadow-2xl overflow-hidden group/cam">
                  {videoTrack ? (
                    <LiveKitVideoFeed
                      key={`detail-pip-cam-${studentStreamKey}-${videoTrack.sid || 'cam'}`}
                      track={videoTrack}
                      muted
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="absolute inset-0 bg-stone-900 flex items-center justify-center">
                      <Video className="h-6 w-6 text-stone-600" />
                    </div>
                  )}

                  {/* Tag trên webcam nhỏ */}
                  <div className="absolute top-1 left-1.5 flex items-center gap-1 rounded bg-black/75 px-1.5 py-0.2 text-[9px] font-mono text-white">
                    <span
                      className={`h-1 w-1 rounded-full ${
                        hasAlert ? 'bg-rose-400' : videoTrack ? 'bg-emerald-400' : 'bg-stone-400'
                      }`}
                    />
                    <span>
                      {videoTrack ? (student.fps > 0 ? `CAM • ${student.fps} FPS` : 'CAM • LIVE') : 'CAM • TẮT'}
                    </span>
                  </div>

                  <div className="absolute bottom-1 left-1.5 bg-black/80 px-1.5 py-0.2 rounded text-[9px] font-serif font-bold text-white truncate max-w-[120px]">
                    {student.name}
                  </div>
                </div>
              )}

              {/* Thông báo Chụp bằng chứng */}
              {snapshotStatus !== 'idle' && (
                <div className="absolute inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center">
                  <div className="rounded-md bg-stone-900 px-4 py-2.5 text-xs font-serif font-bold text-stone-200 border border-white/20 shadow-xl flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {snapshotStatus === 'saved'
                        ? 'Đã chụp khung hình thực tế và lưu bằng chứng vào hệ thống!'
                        : snapshotStatus === 'empty'
                        ? 'Chưa có luồng màn hình/camera trực tiếp để chụp.'
                        : 'Không thể lưu ảnh bằng chứng lên máy chủ lúc này.'}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Chế độ chia đôi (Split Mode): Nếu chọn hiển thị song song */}
            {showWebcam && viewMode === 'split' && (
              <div ref={splitCamContainerRef} className="aspect-video w-full rounded-md bg-stone-950 border border-white/10 relative overflow-hidden flex items-center justify-center">
                {videoTrack ? (
                  <LiveKitVideoFeed
                    key={`detail-split-cam-${studentStreamKey}-${videoTrack.sid || 'cam'}`}
                    track={videoTrack}
                    muted
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Video className="h-10 w-10 text-stone-700" />
                )}
                <div className="absolute top-2 left-2 flex items-center gap-1.5 rounded bg-black/80 px-2 py-0.5 text-[10px] font-mono text-white">
                  <span className={`h-1.5 w-1.5 rounded-full ${videoTrack ? 'bg-emerald-400' : 'bg-stone-400'}`} />
                  <span>
                    {videoTrack
                      ? `WEBCAM THÍ SINH • ${student.fps > 0 ? `${student.fps} FPS` : 'LIVE'}`
                      : 'WEBCAM THÍ SINH • CHƯA BẬT'}
                  </span>
                </div>
              </div>
            )}

            {/* Thông báo nếu buổi Lab không yêu cầu camera */}
            {!showWebcam && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-white/10 dark:bg-stone-900/60 dark:text-stone-300 flex items-center gap-2">
                <Info className="h-4 w-4 shrink-0 text-slate-500 dark:text-stone-400" />
                <span>
                  Buổi thực hành Lab đang tắt webcam thí sinh. Giảng viên đang theo dõi tiến độ code trực tiếp qua màn hình.
                </span>
              </div>
            )}

            {/* Thanh công cụ: Chụp bằng chứng + Miễn cam + Gửi cảnh báo riêng + Lập biên bản */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleTakeSnapshot}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 hover:bg-slate-200 px-3.5 py-2 text-xs font-serif font-bold text-slate-800 transition border border-slate-300 dark:bg-stone-800 dark:hover:bg-stone-700 dark:text-stone-200 dark:border-white/10 cursor-pointer"
                >
                  <Camera className="h-4 w-4 text-slate-600 dark:text-stone-300" />
                  Chụp ảnh bằng chứng
                </button>

                {student.isLocked && onUnlockStudent && (
                  <button
                    type="button"
                    onClick={() => onUnlockStudent(student)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 hover:bg-rose-700 px-3.5 py-2 text-xs font-serif font-bold text-white transition shadow-sm cursor-pointer"
                  >
                    <Unlock className="h-4 w-4" />
                    Mở khóa bài thi
                  </button>
                )}

                {onToggleCameraExempt && student.userId && (
                  <button
                    type="button"
                    onClick={() => onToggleCameraExempt(student, !isCameraExempt)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-serif font-bold transition border cursor-pointer ${
                      isCameraExempt
                        ? 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-500/40 dark:bg-sky-500/20 dark:text-sky-200 dark:hover:bg-sky-500/30'
                        : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25'
                    }`}
                  >
                    {isCameraExempt ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
                    {isCameraExempt ? 'Bật lại yêu cầu Cam' : 'Tắt Cam (Hư cam)'}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSendNotice(student.id, student.name)}
                  className="system-primary-action inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-serif font-bold text-white shadow-2xs transition hover:bg-slate-800 cursor-pointer"
                >
                  <Send className="h-4 w-4" />
                  Gửi cảnh báo riêng
                </button>

                <button
                  type="button"
                  onClick={() => onRecordViolation(student.id)}
                  className="system-primary-action inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-serif font-bold text-white shadow-2xs transition hover:bg-slate-800 cursor-pointer"
                >
                  <AlertTriangle className="h-4 w-4" />
                  Lập biên bản vi phạm
                </button>
              </div>
            </div>
          </div>

          {/* CỘT PHẢI (4 Cột): Thông tin định danh & Phân tích gọn gàng */}
          <div className="lg:col-span-4 p-5 space-y-4 bg-slate-50 dark:bg-neutral-900">
            {/* 2 Chỉ số chính: Tiến độ Test Case & Cảnh báo */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-md border border-slate-200 bg-white dark:border-white/10 dark:bg-stone-900/60 p-3 text-center">
                <span className="text-[10px] font-serif font-bold uppercase tracking-wider text-slate-500 dark:text-stone-400">
                  Tiến độ bài làm
                </span>
                <p className="mt-1 text-base sm:text-lg font-mono font-bold text-slate-900 dark:text-stone-100">{student.passedCases}</p>
                <p className="text-[10px] text-slate-500 dark:text-stone-400 mt-0.5">Câu đạt / Lần nộp</p>
              </div>

              {sessionType === 'EXAM' ? (
                <div className="rounded-md border border-slate-200 bg-white dark:border-white/10 dark:bg-stone-900/60 p-3 text-center">
                  <span className="text-[10px] font-serif font-bold uppercase tracking-wider text-slate-500 dark:text-stone-400">
                    Cảnh báo vi phạm
                  </span>
                  <p
                    className="mt-1 text-lg font-mono font-bold text-slate-900 dark:text-stone-100"
                  >
                    {student.violationsCount} lần
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-stone-400 mt-0.5">Quy chế thi</p>
                </div>
              ) : (
                <div className="rounded-md border border-slate-200 bg-white dark:border-white/10 dark:bg-stone-900/60 p-3 text-center">
                  <span className="text-[10px] font-serif font-bold uppercase tracking-wider text-slate-500 dark:text-stone-400">
                    Phiên thực hành
                  </span>
                  <p className="mt-1 text-lg font-serif font-bold text-slate-900 dark:text-stone-100">Lab Active</p>
                  <p className="text-[10px] text-slate-500 dark:text-stone-400 mt-0.5">Tự do thực hành</p>
                </div>
              )}
            </div>

            {/* Thông tin thiết bị cá nhân & Môi trường thi */}
            <div className="rounded-md border border-slate-200 bg-white dark:border-white/10 dark:bg-stone-900/40 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-stone-400 shrink-0">Lớp sinh hoạt:</span>
                <strong className="text-slate-900 dark:text-stone-200 font-serif text-right">{student.studentClass}</strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-stone-400 shrink-0">Môi trường thi:</span>
                <strong className="text-slate-900 dark:text-stone-200 text-right">
                  {environmentLabel ||
                    (sessionType === 'EXAM' ? 'Khóa toàn màn hình (Chặn chuyển tab)' : 'Thực hành tự do')}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-stone-400 shrink-0">Thời gian vào phòng:</span>
                <strong className="font-mono text-slate-900 dark:text-stone-200 text-right">{student.entryTime}</strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-stone-400 shrink-0">Trạng thái phiên:</span>
                <strong className="font-mono text-slate-900 dark:text-stone-200 text-right">
                  {student.sessionStateText || student.statusText}
                </strong>
              </div>
              {student.latestAlertText && student.latestAlertText !== (student.sessionStateText || student.statusText) && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-stone-400 shrink-0">Cảnh báo gần nhất:</span>
                  <strong className="font-mono text-amber-700 dark:text-amber-300 text-right truncate">
                    {student.latestAlertText}
                  </strong>
                </div>
              )}
            </div>

            {/* Header Tabs: Thông tin & Timeline */}
            <div className="flex items-center gap-1 rounded-md bg-slate-200/70 p-1 border border-slate-300 dark:bg-stone-900 dark:border-white/10 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab('info')}
                className={`flex-1 rounded py-1 font-serif font-bold transition cursor-pointer ${
                  activeTab === 'info'
                    ? 'bg-brand text-white shadow-2xs'
                    : 'bg-transparent text-slate-600 hover:text-slate-900 dark:text-stone-400 dark:hover:text-white'
                }`}
              >
                Trạng thái {sessionType === 'EXAM' && '& AI'}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('timeline')}
                className={`flex-1 rounded py-1 font-serif font-bold transition cursor-pointer ${
                  activeTab === 'timeline'
                    ? 'bg-brand text-white shadow-2xs'
                    : 'bg-transparent text-slate-600 hover:text-slate-900 dark:text-stone-400 dark:hover:text-white'
                }`}
              >
                Nhật ký sự kiện ({student.timeline?.length || 0})
              </button>
            </div>

            {/* Tab 1: Trạng thái chi tiết */}
            {activeTab === 'info' && (
              <div className="space-y-2 text-xs">
                {sessionType === 'EXAM' && showWebcam ? (
                  <div className="rounded-md border border-slate-200 bg-white dark:border-white/10 dark:bg-stone-900/40 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-stone-400">Hướng nhìn mắt (Gaze):</span>
                      <span className="font-semibold text-slate-900 dark:text-stone-200">
                        {student.gazeStatus}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-stone-400">Khuôn mặt trong webcam:</span>
                      <span className="font-semibold text-slate-900 dark:text-stone-200">
                        {student.faceDetected} khuôn mặt
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-stone-400">Ứng dụng hoạt động:</span>
                      <span className="font-mono text-slate-900 dark:text-stone-200 font-bold">{student.activeApp}</span>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-md border border-slate-200 bg-white dark:border-white/10 dark:bg-stone-900/40 p-3 space-y-1.5 text-slate-700 dark:text-stone-300">
                    <p className="font-serif font-bold text-slate-900 dark:text-stone-200">Buổi thực hành Lab tự do</p>
                    <p className="text-[11px] text-slate-500 dark:text-stone-400 leading-relaxed">
                      Sinh viên đang thao tác giải bài tập trên Oculide IDE. Giảng viên có thể xem trực
                      tiếp code và kết quả chạy thử test cases.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Timeline sự kiện */}
            {activeTab === 'timeline' && (
              <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
                {(student.timeline || []).length === 0 ? (
                  <p className="text-center text-xs text-slate-500 dark:text-stone-500 py-6">
                    Chưa ghi nhận sự kiện vi phạm hoặc cảnh báo nào.
                  </p>
                ) : (
                  (student.timeline || []).map((evt, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 rounded-md border border-slate-200 bg-white dark:border-white/10 dark:bg-stone-900/40 p-2.5 text-[11px]"
                    >
                      <span
                        className={`mt-1 h-1.5 w-1.5 rounded-full shrink-0 ${
                          evt.type === 'critical'
                            ? 'bg-rose-500'
                            : evt.type === 'warning'
                            ? 'bg-amber-400'
                            : evt.type === 'code'
                            ? 'bg-emerald-400'
                            : 'bg-sky-400'
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-800 dark:text-stone-200">{evt.text}</p>
                        <span className="font-mono text-[10px] text-slate-500 dark:text-stone-500">{evt.time}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
