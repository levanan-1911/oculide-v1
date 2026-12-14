import { afterEach, describe, expect, it, vi } from "vitest";
import {
  captureScreenSnapshotFromSources,
  countFullscreenExitViolations,
  getViolationStorageKeys,
  normalizeExamRoomType,
  resolveAutoLockPolicy,
  summarizeCountedViolations,
} from "@/utils/proctoringCapture";

describe("Proctoring Violation Policy & Screen Snapshot Capture", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>).ImageCapture;
  });

  it("scopes violation storage keys by session_id so rooms and attempts do not collide", () => {
    const keysA = getViolationStorageKeys(101);
    const keysB = getViolationStorageKeys(102);

    expect(keysA.locked).toBe("exam_locked_s101");
    expect(keysA.paste).toBe("exam_paste_s101");
    expect(keysA.tab).toBe("exam_tab_switch_s101");
    expect(keysA.ai).toBe("exam_ai_violation_s101");
    expect(keysA.baseline).toBe("exam_unlock_baseline_s101");
    expect(keysA.locked).not.toBe(keysB.locked);
    expect(keysA.tab).not.toBe(keysB.tab);
  });

  it("never auto-locks lab rooms and respects exam auto-lock threshold defaults", () => {
    const labPolicy = resolveAutoLockPolicy("lab", {
      autoLock: true,
      allowTabSwitch: false,
      maxTabSwitches: 3,
    });
    expect(labPolicy.isAutoLockEnabled).toBe(false);

    const examDefaultPolicy = resolveAutoLockPolicy("exam", {
      maxTabSwitches: 0,
    });
    expect(examDefaultPolicy.isTabSwitchBlocked).toBe(true);
    expect(examDefaultPolicy.isAutoLockEnabled).toBe(true);
    expect(examDefaultPolicy.maxViolationsAllowed).toBe(3);

    const examCustomPolicy = resolveAutoLockPolicy("exam", {
      maxViolationsAllowed: 5,
    });
    expect(examCustomPolicy.maxViolationsAllowed).toBe(5);

    const examUnlimitedPolicy = resolveAutoLockPolicy("exam", {
      autoLock: true,
      maxTabSwitches: 999,
    });
    expect(examUnlimitedPolicy.isAutoLockEnabled).toBe(false);

    const examDisabledPolicy = resolveAutoLockPolicy("exam", {
      autoLock: false,
      maxTabSwitches: 4,
    });
    expect(examDisabledPolicy.isAutoLockEnabled).toBe(false);
    expect(examDisabledPolicy.maxViolationsAllowed).toBe(4);

    const examOpenTabAutoLockPolicy = resolveAutoLockPolicy("exam", {
      allowTabSwitch: true,
      autoLock: true,
      maxTabSwitches: 3,
    });
    expect(examOpenTabAutoLockPolicy.isAutoLockEnabled).toBe(true);
    expect(examOpenTabAutoLockPolicy.maxViolationsAllowed).toBe(3);

    expect(normalizeExamRoomType("MIDTERM", "MIDTERM")).toBe("exam");
    expect(normalizeExamRoomType("final", "FINAL")).toBe("exam");
    expect(normalizeExamRoomType("EXAM", undefined)).toBe("exam");
    expect(normalizeExamRoomType("lab", "LAB")).toBe("lab");
  });

  it("ignores rejected and low-severity rows when summarizing server violations", () => {
    const summary = summarizeCountedViolations([
      { violation_type: "tab_switch", severity: "low", review_status: "pending" },
      { violation_type: "tab_switch", severity: "medium", review_status: "rejected" },
      { violation_type: "tab_switch", severity: "medium", review_status: "pending" },
      { violation_type: "copy_paste", severity: "medium", review_status: "confirmed" },
      { violation_type: "fullscreen_exit", severity: "medium", review_status: "pending" },
      { violation_type: "looking_away", severity: "medium", review_status: "pending" },
      { violation_type: "no_face_detected", severity: "medium", review_status: "rejected" },
    ]);

    expect(summary).toEqual({
      tabSwitchCount: 1,
      pasteCount: 1,
      aiViolationCount: 1,
    });

    expect(
      countFullscreenExitViolations([
        { violation_type: "fullscreen_exit", severity: "low", review_status: "pending" },
        { violation_type: "fullscreen_exit", severity: "medium", review_status: "rejected" },
        { violation_type: "fullscreen_exit", severity: "medium", review_status: "pending" },
      ])
    ).toBe(1);
  });

  it("captures shared screen frame from attached video element and scales width down cleanly", async () => {
    const drawImage = vi.fn();
    const toDataURL = vi.fn().mockReturnValue("data:image/jpeg;base64,screenFrame");
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn().mockReturnValue({ drawImage }),
      toDataURL,
    } as unknown as HTMLCanvasElement;

    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      if (tagName.toLowerCase() === "canvas") return fakeCanvas;
      return origCreate(tagName);
    });

    const fakeScreenVideo = {
      videoWidth: 1920,
      videoHeight: 1080,
    } as unknown as HTMLVideoElement;

    const result = await captureScreenSnapshotFromSources({
      videoEl: fakeScreenVideo,
      maxWidth: 1280,
      quality: 0.7,
    });

    expect(result).toBe("data:image/jpeg;base64,screenFrame");
    expect(fakeCanvas.width).toBe(1280);
    expect(fakeCanvas.height).toBe(720);
    expect(drawImage).toHaveBeenCalledWith(fakeScreenVideo, 0, 0, 1280, 720);
    expect(toDataURL).toHaveBeenCalledWith("image/jpeg", 0.7);
  });

  it("falls back to ImageCapture.grabFrame when video dimensions are unavailable", async () => {
    const drawImage = vi.fn();
    const closeBitmap = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn().mockReturnValue({ drawImage }),
      toDataURL: vi.fn().mockReturnValue("data:image/jpeg;base64,grabbedFrame"),
    } as unknown as HTMLCanvasElement;

    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      if (tagName.toLowerCase() === "canvas") return fakeCanvas;
      return origCreate(tagName);
    });

    (globalThis as Record<string, unknown>).ImageCapture = class {
      async grabFrame() {
        return { width: 800, height: 600, close: closeBitmap };
      }
    };

    const fakeTrack = { readyState: "live" } as unknown as MediaStreamTrack;
    const result = await captureScreenSnapshotFromSources({
      videoEl: { videoWidth: 0, videoHeight: 0 } as HTMLVideoElement,
      mediaStreamTrack: fakeTrack,
      maxWidth: 1280,
      quality: 0.7,
    });

    expect(result).toBe("data:image/jpeg;base64,grabbedFrame");
    expect(fakeCanvas.width).toBe(800);
    expect(fakeCanvas.height).toBe(600);
    expect(closeBitmap).toHaveBeenCalledTimes(1);
  });
});
