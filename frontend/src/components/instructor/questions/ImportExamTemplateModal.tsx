'use client';

import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { fetchWithAuth } from '@/services/apiClient';
import {
  ExamTemplateParseResult,
  downloadExamTemplateCsv,
  downloadExamTemplateDocx,
  downloadExamTemplateJson,
  downloadExamTemplateXlsx,
  parseExamTemplateFile,
} from '@/utils/examTemplateImport';

interface ImportExamTemplateModalProps {
  isOpen: boolean;
  onClose: () => void;
  isAdminView?: boolean;
  onImported: () => Promise<void> | void;
}

export default function ImportExamTemplateModal({
  isOpen,
  onClose,
  isAdminView = false,
  onImported,
}: ImportExamTemplateModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [parseResult, setParseResult] = useState<ExamTemplateParseResult | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  if (!isOpen) return null;

  const resetState = () => {
    setParseResult(null);
    setSubmitError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (isUploading) return;
    resetState();
    onClose();
  };

  const handleProcessFile = async (file: File) => {
    setIsParsing(true);
    setSubmitError(null);
    try {
      const res = await parseExamTemplateFile(file);
      if (!isAdminView && res.template?.type === 'final') {
        res.warnings.push('Giảng viên không được tạo đề cuối kỳ niêm phong; hệ thống sẽ tự chuyển sang loại đề thi giữa kỳ (midterm).');
        res.template.type = 'midterm';
      }
      setParseResult(res);
    } finally {
      setIsParsing(false);
    }
  };

  const handleConfirmUpload = async () => {
    if (!parseResult?.template) return;
    setIsUploading(true);
    setSubmitError(null);
    try {
      const tpl = parseResult.template;
      const endpoint = isAdminView ? '/api/v1/admin/templates' : '/api/v1/templates';
      await fetchWithAuth(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          code: tpl.code || undefined,
          title: tpl.title,
          type: tpl.type,
          category: tpl.category,
          language: tpl.language,
          duration_minutes: tpl.duration_minutes,
          description: tpl.description,
          questions: tpl.questions.map((q) => ({
            title: q.title,
            difficulty: q.difficulty,
            description: q.description,
            sample_input: q.sample_input,
            sample_output: q.sample_output,
            programming_language: q.programming_language,
            max_points: q.max_points,
            test_cases: q.test_cases.map((tc) => ({
              input_data: tc.input_data,
              expected_output: tc.expected_output,
              is_hidden: tc.is_hidden,
              points: tc.points,
            })),
          })),
        }),
      });
      await onImported();
      resetState();
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Không thể lưu bộ đề lên máy chủ.');
    } finally {
      setIsUploading(false);
    }
  };

  const totalPoints = parseResult?.template
    ? parseResult.template.questions.reduce((s, q) => s + Number(q.max_points || 0), 0)
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isUploading) handleClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl dark:border-white/10 dark:bg-neutral-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-5 py-4 dark:border-white/10 dark:bg-white/5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-slate-900 text-white dark:bg-white dark:text-slate-900">
              <Upload className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-serif text-base font-bold text-slate-900 dark:text-white">
                Tải Đề Thi Lên Theo Khung Mẫu Chuẩn
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Hỗ trợ các định dạng Excel (.xlsx), CSV (.csv), Word (.docx) và JSON (.json)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={isUploading}
            aria-label="Đóng hộp thoại tải đề thi"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 dark:border-white/10 dark:bg-neutral-800 dark:text-slate-300 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {/* Bước 1: Tải khung mẫu hệ thống */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-white/10 dark:bg-white/[0.03] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-serif text-sm font-bold text-slate-900 dark:text-white">
                  1. Tải xuống khung mẫu chuẩn của hệ thống
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Soạn câu hỏi &amp; test case đúng cấu trúc mẫu (tổng điểm các câu tối đa 10 điểm), sau đó tải lên ở bước 2.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <button
                type="button"
                onClick={downloadExamTemplateXlsx}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-neutral-900 dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                <span>Mẫu Excel (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={downloadExamTemplateCsv}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-neutral-900 dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-sky-600" />
                <span>Mẫu CSV (.csv)</span>
              </button>
              <button
                type="button"
                onClick={downloadExamTemplateDocx}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-neutral-900 dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5 text-blue-600" />
                <span>Mẫu Word (.docx)</span>
              </button>
              <button
                type="button"
                onClick={downloadExamTemplateJson}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-neutral-900 dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
              >
                <FileJson className="h-3.5 w-3.5 text-amber-600" />
                <span>Mẫu JSON (.json)</span>
              </button>
            </div>
          </div>

          {/* Bước 2: Upload file */}
          <div className="space-y-2">
            <p className="font-serif text-sm font-bold text-slate-900 dark:text-white">
              2. Chọn hoặc kéo thả tệp đề thi cần tải lên
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.csv,.docx,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleProcessFile(file);
              }}
            />
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void handleProcessFile(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`rounded-lg border-2 border-dashed p-6 text-center transition cursor-pointer ${
                isDragging
                  ? 'border-brand bg-brand-50/60 dark:bg-brand-500/10'
                  : 'border-slate-300 bg-white hover:border-slate-400 dark:border-white/15 dark:bg-neutral-950'
              }`}
            >
              {isParsing ? (
                <div className="flex items-center justify-center gap-2 text-slate-600 dark:text-slate-300">
                  <Loader2 className="h-5 w-5 animate-spin" />
                  <span>Đang phân tích cấu trúc tệp đề thi...</span>
                </div>
              ) : (
                <>
                  <Upload className="mx-auto mb-2 h-7 w-7 text-slate-400" />
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    {parseResult?.file ? `Đã chọn: ${parseResult.file.name}` : 'Nhấp để chọn tệp hoặc kéo thả vào đây'}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Chấp nhận .xlsx, .csv, .docx, .json (tối đa 10MB)
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Lỗi & Cảnh báo */}
          {submitError && (
            <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          {parseResult && parseResult.errors.length > 0 && (
            <div className="rounded-md border border-rose-200 bg-rose-50 p-3.5 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertCircle className="h-4 w-4" />
                Tệp đề thi chưa hợp lệ:
              </p>
              <ul className="list-disc list-inside space-y-0.5">
                {parseResult.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {parseResult && parseResult.warnings.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 space-y-1">
              {parseResult.warnings.map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
            </div>
          )}

          {/* Xem trước đề thi hợp lệ */}
          {parseResult?.template && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 dark:border-emerald-500/30 dark:bg-emerald-500/5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Xem trước bộ đề sẵn sàng lưu: {parseResult.template.title}</span>
                </div>
                <span className="rounded bg-white px-2.5 py-0.5 font-mono text-[11px] font-bold text-slate-700 border border-slate-200 dark:bg-neutral-900 dark:text-slate-200 dark:border-white/10">
                  {parseResult.template.questions.length} câu • {totalPoints.toFixed(1)}/10 điểm • {parseResult.template.duration_minutes} phút
                </span>
              </div>

              <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                {parseResult.template.questions.map((q, idx) => (
                  <div
                    key={idx}
                    className="rounded-md border border-slate-200 bg-white p-3 dark:border-white/10 dark:bg-neutral-900"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <FileCode2 className="h-3.5 w-3.5 text-slate-400" />
                        Câu {idx + 1}: {q.title}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {q.difficulty} • {q.max_points}đ • {q.test_cases.length} test cases
                      </span>
                    </div>
                    {q.description && (
                      <p className="mt-1 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {q.description}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 dark:border-white/10 dark:bg-white/5">
          <button
            type="button"
            onClick={handleClose}
            disabled={isUploading}
            className="h-9 rounded-md border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-neutral-800 dark:text-slate-200 cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={!parseResult?.template || isUploading}
            onClick={() => void handleConfirmUpload()}
            className="system-primary-action inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-900 px-4 text-xs font-bold text-white hover:bg-black disabled:opacity-50 cursor-pointer"
          >
            {isUploading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Đang tải đề lên...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Xác nhận tải đề lên hệ thống</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
