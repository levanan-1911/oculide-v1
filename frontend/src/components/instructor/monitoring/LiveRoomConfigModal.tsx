'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Monitor, Settings2, ShieldCheck, X } from 'lucide-react';

export interface LiveProctoringConfigState {
  requireCamera: boolean;
  lockdownFullscreen: boolean;
  allowTabSwitch: boolean;
  aiFaceDetection: boolean;
  aiObjectDetection: boolean;
  requireScreenShare: boolean;
  autoLock?: boolean;
  maxTabSwitches?: number;
}

interface ExemptStudentItem {
  userId: number;
  name: string;
  id: string;
  reason?: string;
}

interface LiveRoomConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  roomCode: string;
  initialConfig: Partial<LiveProctoringConfigState>;
  exemptStudents: ExemptStudentItem[];
  isSaving?: boolean;
  onSaveConfig: (nextConfig: LiveProctoringConfigState) => Promise<void> | void;
  onRevokeExempt: (userId: number, studentName: string) => Promise<void> | void;
}

export default function LiveRoomConfigModal({
  isOpen,
  onClose,
  roomCode,
  initialConfig,
  exemptStudents,
  isSaving = false,
  onSaveConfig,
  onRevokeExempt,
}: LiveRoomConfigModalProps) {
  const resolveInitialThreshold = () =>
    initialConfig.maxTabSwitches && initialConfig.maxTabSwitches < 999
      ? initialConfig.maxTabSwitches
      : 3;

  const [thresholdInput, setThresholdInput] = useState<string>(() =>
    String(resolveInitialThreshold())
  );
  const [config, setConfig] = useState<LiveProctoringConfigState>({
    requireCamera: Boolean(initialConfig.requireCamera),
    lockdownFullscreen: Boolean(initialConfig.lockdownFullscreen),
    allowTabSwitch: initialConfig.allowTabSwitch ?? true,
    aiFaceDetection: Boolean(initialConfig.aiFaceDetection),
    aiObjectDetection: Boolean(initialConfig.aiObjectDetection),
    requireScreenShare: Boolean(initialConfig.requireScreenShare),
    autoLock: initialConfig.autoLock ?? true,
    maxTabSwitches: resolveInitialThreshold(),
  });

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const nextThreshold = resolveInitialThreshold();
      setThresholdInput(String(nextThreshold));
      setConfig({
        requireCamera: Boolean(initialConfig.requireCamera),
        lockdownFullscreen: Boolean(initialConfig.lockdownFullscreen),
        allowTabSwitch: initialConfig.allowTabSwitch ?? true,
        aiFaceDetection: Boolean(initialConfig.aiFaceDetection),
        aiObjectDetection: Boolean(initialConfig.aiObjectDetection),
        requireScreenShare: Boolean(initialConfig.requireScreenShare),
        autoLock: initialConfig.autoLock ?? true,
        maxTabSwitches: nextThreshold,
      });
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, initialConfig]);

  if (!isOpen) return null;

  const toggleItems: Array<{
    key: keyof LiveProctoringConfigState;
    label: string;
    desc: string;
  }> = [
    {
      key: 'requireCamera',
      label: 'Bắt buộc bật Camera toàn phòng',
      desc: 'Tắt tùy chọn này nếu cần cho cả lớp tắt camera khi sự cố mạng/thiết bị diện rộng.',
    },
    {
      key: 'requireScreenShare',
      label: 'Yêu cầu chia sẻ màn hình',
      desc: 'Thí sinh phải chia sẻ toàn bộ màn hình trong suốt ca làm bài.',
    },
    {
      key: 'lockdownFullscreen',
      label: 'Khóa toàn màn hình (Fullscreen)',
      desc: 'Cảnh báo nếu thí sinh thoát khỏi chế độ toàn màn hình.',
    },
    {
      key: 'allowTabSwitch',
      label: 'Cho phép chuyển tab / tra cứu',
      desc: 'Bật để cho phép sinh viên chuyển cửa sổ không bị tính lỗi rời tab.',
    },
    {
      key: 'aiFaceDetection',
      label: 'Giám sát khuôn mặt AI',
      desc: 'Tự động phát hiện rời khỏi khung hình hoặc có người lạ hỗ trợ.',
    },
    {
      key: 'aiObjectDetection',
      label: 'Nhận diện vật thể bất thường (YOLO)',
      desc: 'Phát hiện điện thoại, nhiều người trong khung hình.',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl dark:border-white/10 dark:bg-neutral-900">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-5 py-4 dark:border-white/10 dark:bg-white/5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-slate-900 text-white dark:bg-white dark:text-slate-900">
              <Settings2 className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-serif text-base font-bold text-slate-900 dark:text-white">
                Tùy Chỉnh Cấu Hình Giám Sát Trong Ca Thi
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Phòng <strong className="font-mono">{roomCode}</strong> • Thay đổi có hiệu lực ngay lập tức cho sinh viên
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Đóng cấu hình"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 dark:border-white/10 dark:bg-neutral-800 dark:text-slate-300 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          <div className="space-y-2.5">
            {toggleItems.map((item) => {
              const checked = Boolean(config[item.key]);
              return (
                <label
                  key={item.key}
                  className="flex items-start justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 cursor-pointer hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.03]"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">{item.label}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{item.desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-brand cursor-pointer"
                  />
                </label>
              );
            })}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.autoLock !== false}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, autoLock: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 accent-brand cursor-pointer"
                />
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">
                    Tạm khóa màn hình khi vượt ngưỡng vi phạm
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Mặc định khóa sau 3 lần vi phạm (và khóa ngay nếu phát hiện khuôn mặt xa lạ).
                  </p>
                </div>
              </label>
              {config.autoLock !== false && (
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Ngưỡng:</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={thresholdInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setThresholdInput(raw);
                      if (raw.trim() !== '') {
                        const parsed = Math.max(1, Math.min(20, Math.round(Number(raw) || 3)));
                        setConfig((prev) => ({ ...prev, maxTabSwitches: parsed }));
                      }
                    }}
                    onBlur={() => {
                      const parsed = Math.max(1, Math.min(20, Math.round(Number(thresholdInput) || 3)));
                      setThresholdInput(String(parsed));
                      setConfig((prev) => ({ ...prev, maxTabSwitches: parsed }));
                    }}
                    className="h-8 w-16 rounded-md border border-slate-300 bg-white px-2 text-center font-mono text-xs font-bold text-slate-900 dark:border-white/10 dark:bg-neutral-900 dark:text-white"
                  />
                  <span className="text-[11px] text-slate-500">lần</span>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3.5 dark:border-amber-500/30 dark:bg-amber-500/10 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
                <CameraOff className="h-4 w-4" />
                <span>Sinh viên đang được miễn Camera (hư cam / sự cố): {exemptStudents.length}</span>
              </div>
            </div>
            {exemptStudents.length === 0 ? (
              <p className="text-[11px] text-amber-800/80 dark:text-amber-200/80">
                Chưa có sinh viên nào được miễn camera riêng. Bạn có thể bấm nút <strong>&quot;Miễn cam&quot;</strong> trực tiếp trên thẻ sinh viên hoặc trong cửa sổ chi tiết khi có sinh viên báo hỏng webcam.
              </p>
            ) : (
              <div className="space-y-1.5">
                {exemptStudents.map((stu) => (
                  <div
                    key={stu.userId}
                    className="flex items-center justify-between rounded border border-amber-200 bg-white px-3 py-2 dark:border-amber-500/30 dark:bg-neutral-900"
                  >
                    <div>
                      <span className="font-bold text-slate-900 dark:text-white">{stu.name}</span>{' '}
                      <span className="font-mono text-[11px] text-slate-500">({stu.id})</span>
                      {stu.reason && (
                        <p className="text-[10.5px] text-slate-500">{stu.reason}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void onRevokeExempt(stu.userId, stu.name)}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-white/10 dark:text-slate-200 cursor-pointer"
                    >
                      <Camera className="h-3 w-3" />
                      Bật lại cam
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 dark:border-white/10 dark:bg-white/5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="h-9 rounded-md border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-neutral-800 dark:text-slate-200 cursor-pointer"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void onSaveConfig(config)}
            className="system-primary-action inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-900 px-4 text-xs font-bold text-white hover:bg-black disabled:opacity-50 cursor-pointer"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{isSaving ? 'Đang áp dụng...' : 'Áp dụng cho phòng thi'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
