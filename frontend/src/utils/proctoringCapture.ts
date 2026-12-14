export interface ProctoringPolicyConfig {
  autoLock?: boolean;
  allowTabSwitch?: boolean;
  blockTabSwitch?: boolean;
  maxTabSwitches?: number | string | null;
  maxViolationsAllowed?: number | string | null;
}

export interface AutoLockPolicy {
  isTabSwitchBlocked: boolean;
  isAutoLockEnabled: boolean;
  maxViolationsAllowed: number;
}

export interface ViolationRecordLike {
  violation_type?: string | null;
  severity?: string | null;
  review_status?: string | null;
}

export interface ViolationStorageKeys {
  locked: string;
  paste: string;
  tab: string;
  ai: string;
  baseline: string;
  pasteWarned: string;
  tabWarned: string;
}

/**
 * Returns session-scoped localStorage keys so violation counters never leak across attempts or rooms.
 */
export function getViolationStorageKeys(sessionId: number): ViolationStorageKeys {
  return {
    locked: `exam_locked_s${sessionId}`,
    paste: `exam_paste_s${sessionId}`,
    tab: `exam_tab_switch_s${sessionId}`,
    ai: `exam_ai_violation_s${sessionId}`,
    baseline: `exam_unlock_baseline_s${sessionId}`,
    pasteWarned: `exam_paste_warned_s${sessionId}`,
    tabWarned: `exam_tab_warned_s${sessionId}`,
  };
}

/**
 * Normalizes backend room_type/session_type variants ('EXAM', 'midterm', 'final', etc.) into 'exam' | 'lab'.
 */
export function normalizeExamRoomType(
  roomType?: unknown,
  sessionType?: unknown,
): "lab" | "exam" {
  const rt = String(roomType || "").trim().toLowerCase();
  const st = String(sessionType || "").trim().toLowerCase();
  if (
    rt === "exam" ||
    rt === "midterm" ||
    rt === "final" ||
    rt === "final_exam" ||
    st === "midterm" ||
    st === "final" ||
    st === "exam"
  ) {
    return "exam";
  }
  return "lab";
}

/**
 * Computes auto-lock enablement and effective threshold without locking practice lab rooms.
 */
export function resolveAutoLockPolicy(
  roomType: "lab" | "exam",
  config?: ProctoringPolicyConfig | null,
): AutoLockPolicy {
  const isTabSwitchBlocked = Boolean(
    config?.blockTabSwitch === true ||
      config?.allowTabSwitch === false ||
      (roomType === "exam" && config?.allowTabSwitch !== true),
  );
  const rawMax =
    config?.maxViolationsAllowed !== undefined && config?.maxViolationsAllowed !== null
      ? config.maxViolationsAllowed
      : config?.maxTabSwitches;
  const parsedMax = Number(rawMax);
  const hasFiniteMax = Number.isFinite(parsedMax) && parsedMax > 0 && parsedMax < 999;
  const maxViolationsAllowed = hasFiniteMax ? parsedMax : 3;
  const isDisabledByUnlimitedMax = Number.isFinite(parsedMax) && parsedMax >= 999;
  const isAutoLockEnabled =
    roomType !== "lab" &&
    config?.autoLock !== false &&
    (config?.allowTabSwitch !== true || config?.autoLock === true) &&
    !isDisabledByUnlimitedMax;

  return {
    isTabSwitchBlocked,
    isAutoLockEnabled,
    maxViolationsAllowed,
  };
}

/**
 * Tallies confirmed/pending medium+ violations while ignoring rejected or low-severity informational events.
 */
export function summarizeCountedViolations(rows: ViolationRecordLike[]): {
  tabSwitchCount: number;
  pasteCount: number;
  aiViolationCount: number;
} {
  let tabSwitchCount = 0;
  let pasteCount = 0;
  let aiViolationCount = 0;

  for (const row of rows) {
    if (row.review_status === "rejected") continue;
    if (String(row.severity || "").toLowerCase() === "low") continue;

    if (row.violation_type === "tab_switch") {
      tabSwitchCount++;
    } else if (row.violation_type === "copy_paste") {
      pasteCount++;
    } else if (row.violation_type && row.violation_type !== "fullscreen_exit") {
      aiViolationCount++;
    }
  }

  return { tabSwitchCount, pasteCount, aiViolationCount };
}

/**
 * Counts non-rejected medium+ fullscreen_exit violations for auto-lock synchronization.
 */
export function countFullscreenExitViolations(rows: ViolationRecordLike[]): number {
  let count = 0;
  for (const row of rows) {
    if (row.review_status === "rejected") continue;
    if (String(row.severity || "").toLowerCase() === "low") continue;
    if (row.violation_type === "fullscreen_exit") {
      count++;
    }
  }
  return count;
}

function drawFrameToJpegDataUrl(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxWidth: number,
  quality: number,
): string | null {
  if (!srcWidth || !srcHeight || typeof document === "undefined") return null;
  const scale = srcWidth > maxWidth ? maxWidth / srcWidth : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(srcWidth * scale));
  canvas.height = Math.max(1, Math.round(srcHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

/**
 * Captures a JPEG snapshot from an active HTMLVideoElement.
 */
export function captureVideoSnapshot(
  videoEl?: HTMLVideoElement | null,
  maxWidth = 640,
  quality = 0.65,
): string | null {
  try {
    if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) {
      return null;
    }
    return drawFrameToJpegDataUrl(videoEl, videoEl.videoWidth, videoEl.videoHeight, maxWidth, quality);
  } catch {
    return null;
  }
}

/**
 * Captures a shared-screen JPEG snapshot from the attached video element or ImageCapture API.
 */
export async function captureScreenSnapshotFromSources(options: {
  videoEl?: HTMLVideoElement | null;
  mediaStreamTrack?: MediaStreamTrack | null;
  stream?: MediaStream | null;
  maxWidth?: number;
  quality?: number;
}): Promise<string | null> {
  const maxWidth = options.maxWidth ?? 1280;
  const quality = options.quality ?? 0.7;

  const fromVideo = captureVideoSnapshot(options.videoEl, maxWidth, quality);
  if (fromVideo) return fromVideo;

  const track = options.mediaStreamTrack ?? options.stream?.getVideoTracks?.()[0] ?? null;
  if (!track || track.readyState !== "live") {
    return null;
  }

  const ImageCaptureCtor = (globalThis as unknown as {
    ImageCapture?: new (t: MediaStreamTrack) => { grabFrame: () => Promise<ImageBitmap> };
  }).ImageCapture;
  if (typeof ImageCaptureCtor !== "function") {
    return null;
  }

  let bitmap: ImageBitmap | null = null;
  try {
    const capturer = new ImageCaptureCtor(track);
    bitmap = await capturer.grabFrame();
    return drawFrameToJpegDataUrl(bitmap, bitmap.width, bitmap.height, maxWidth, quality);
  } catch {
    return null;
  } finally {
    bitmap?.close?.();
  }
}
