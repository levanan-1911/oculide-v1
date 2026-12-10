import { useEffect } from 'react';
import { fetchWithAuth } from '@/services/apiClient';

interface UseAutoSaveDraftOptions {
  roomId: number | null;
  sessionId: number | null;
  questionId: number | string | null | undefined;
  code: string;
  language: string;
  enabled: boolean;
}

/**
 * Custom hook tự động lưu nháp bài làm (debounce + AbortController) để tránh mất code khi F5/rớt mạng.
 */
export function useAutoSaveDraft({
  roomId,
  sessionId,
  questionId,
  code,
  language,
  enabled,
}: UseAutoSaveDraftOptions) {
  useEffect(() => {
    const numericQuestionId = Number(questionId);
    if (!enabled || !roomId || !questionId || !code) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(`exam_draft_${roomId}_${questionId}`, code);
      } catch {}
      if (!sessionId || !Number.isFinite(numericQuestionId) || numericQuestionId <= 0) {
        return;
      }
      fetchWithAuth('/api/v1/drafts', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          session_id: sessionId,
          question_id: numericQuestionId,
          draft_code: code,
          language,
        }),
      }).catch(() => {});
    }, 1500);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [roomId, sessionId, questionId, code, language, enabled]);
}
