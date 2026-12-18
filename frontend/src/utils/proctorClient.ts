/**
 * Proctoring Client Engine (Oculide-v1)
 * Bộ điều khiển giám sát thi phía Client (Trình duyệt):
 * 1. Nén & Giảm kích thước ảnh webcam (Canvas 480p, JPEG 70%) giúp giảm 85% băng thông.
 * 2. Chu kỳ chụp ảnh thích ứng (Adaptive Interval: Bình thường 4s, Nghi vấn 1.5s).
 * 3. Bắt sự kiện chuyển tab / rời cửa sổ (Alt+Tab, window blur).
 * 4. Theo dõi tương quan gõ phím (is_typing) để không phạt khi sinh viên nhìn bàn phím.
 */

export interface SnapshotPayload {
  session_id: number;
  snapshot_data: string;
  is_typing: boolean;
  client_event?: "tab_switch" | "fullscreen_exit" | "blur" | "periodic" | "camera_off" | "camera_disabled" | "extended_screen";
}

/**
 * Nén và resize khung hình webcam từ thẻ video thành chuỗi Base64 JPEG nhẹ (~30-40KB)
 */
export function captureAndCompressFrame(
  videoElement: HTMLVideoElement,
  targetWidth: number = 640,
  quality: number = 0.7
): string | null {
  if (!videoElement || videoElement.videoWidth === 0 || videoElement.videoHeight === 0) {
    return null;
  }

  const canvas = document.createElement("canvas");
  const scale = targetWidth / videoElement.videoWidth;
  const targetHeight = Math.round(videoElement.videoHeight * scale);

  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Lật ngược ảnh dạng gương soi (mirror) nếu cần, hoặc vẽ trực tiếp
  ctx.drawImage(videoElement, 0, 0, targetWidth, targetHeight);

  // Xuất ra định dạng JPEG với độ nén 70%
  return canvas.toDataURL("image/jpeg", quality);
}

export class ProctoringClient {
  private sessionId: number;
  private apiUrl: string;
  private authToken: string;
  private videoElement: HTMLVideoElement | null = null;
  private timerId: any = null;
  private isRunning: boolean = false;
  private isCameraActive: boolean = true;
  private lastTypingTimestamp: number = 0;
  private lastExtendedScreenTimestamp: number = 0;
  private keystrokeWindowCount: number = 0;
  private lastCodeLength: number = 0;
  private lastCodeSampleTimestamp: number = Date.now();
  private lastBurstAlertTimestamp: number = 0;
  private currentIntervalMs: number = 2000; // Chu kỳ 2 giây giúp ghi nhận vi phạm nhanh hơn

  constructor(sessionId: number, apiUrl: string, authToken: string) {
    this.sessionId = sessionId;
    this.apiUrl = apiUrl.replace(/\/$/, "");
    this.authToken = authToken;
  }

  /**
   * Cập nhật trạng thái bật/tắt camera từ UI/LiveKit
   */
  public setCameraActive(active: boolean, isCameraRequired: boolean = true) {
    const wasActive = this.isCameraActive;
    this.isCameraActive = active;
    if (wasActive && !active && isCameraRequired) {
      // Chỉ khi giảng viên yêu cầu camera mà thí sinh tắt camera, mới gửi sự kiện camera_off về server
      this.sendCameraOffEvent();
    }
  }

  private sendCameraOffEvent() {
    if (!this.isRunning) return;
    // Khung hình giả định tối đen để báo tắt camera
    const blankCanvas = document.createElement("canvas");
    blankCanvas.width = 320;
    blankCanvas.height = 240;
    const ctx = blankCanvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, 320, 240);
      const b64 = blankCanvas.toDataURL("image/jpeg", 0.5);
      this.postAnalyze({
        session_id: this.sessionId,
        snapshot_data: b64,
        is_typing: this.isTyping(),
        client_event: "camera_off"
      });
    }
  }

  /**
   * Bắt đầu giám sát và lắng nghe các sự kiện gian lận trình duyệt
   */
  public start(videoElement: HTMLVideoElement) {
    if (this.isRunning) return;
    this.videoElement = videoElement;
    this.isRunning = true;

    // 1. Lắng nghe hành vi gõ phím (is_typing trong 3s gần nhất)
    window.addEventListener("keydown", this.handleKeyDown);

    // 2. Lưu ý: Sự kiện chuyển tab (visibilitychange) đã được exam-room/page.tsx ghi nhận trực tiếp
    // qua POST /api/v1/violations để tránh đếm trùng 2 lần cho cùng 1 lần chuyển tab.

    // 3. Khởi chạy chu kỳ chụp thích ứng
    this.scheduleNextCapture(2000); // Frame đầu chụp sau 2s
  }

  /**
   * Dừng giám sát và hủy các bộ lắng nghe sự kiện
   */
  public stop() {
    this.isRunning = false;
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    window.removeEventListener("keydown", this.handleKeyDown);
  }

  private handleKeyDown = () => {
    this.lastTypingTimestamp = Date.now();
    this.keystrokeWindowCount += 1;
  };

  /**
   * Theo dõi biến động độ dài mã nguồn để phát hiện code xuất hiện đột ngột (bỏ qua gõ phím)
   */
  public reportCodeChange(currLen: number) {
    if (!this.isRunning) return;
    const now = Date.now();
    const delta = currLen - this.lastCodeLength;
    const elapsedSec = Math.max(0.5, (now - this.lastCodeSampleTimestamp) / 1000);

    if (
      delta >= 120 &&
      elapsedSec <= 10 &&
      this.keystrokeWindowCount < Math.floor(delta * 0.25) &&
      now - this.lastBurstAlertTimestamp >= 30000
    ) {
      this.lastBurstAlertTimestamp = now;
      const token = this.getActiveToken();
      const telemetryBody = JSON.stringify({
        session_id: this.sessionId,
        prev_len: this.lastCodeLength,
        curr_len: currLen,
        elapsed_sec: elapsedSec,
        keystroke_count: this.keystrokeWindowCount,
      });
      fetch(`${this.apiUrl}/api/v1/submissions/ide-telemetry`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: telemetryBody,
      })
        .then(async (res) => {
          if (res?.status === 401) {
            const refreshed = await this.tryRefreshToken();
            if (refreshed) {
              await fetch(`${this.apiUrl}/api/v1/submissions/ide-telemetry`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${refreshed}`,
                },
                body: telemetryBody,
              }).catch(() => {});
            }
          }
        })
        .catch(() => {});
    }

    if (elapsedSec >= 5 || delta >= 120) {
      this.lastCodeLength = currLen;
      this.lastCodeSampleTimestamp = now;
      this.keystrokeWindowCount = 0;
    }
  }

  /**
   * Kiểm tra sinh viên có đang thao tác gõ bàn phím không
   */
  public isTyping(): boolean {
    return Date.now() - this.lastTypingTimestamp < 3000;
  }

  /**
   * Chụp ảnh và gửi ngay lập tức khi phát sinh sự kiện nghiêm trọng
   */
  public sendSnapshotImmediately(event: "tab_switch" | "fullscreen_exit" | "blur") {
    if (!this.videoElement || !this.isRunning) return;
    const b64 = captureAndCompressFrame(this.videoElement);
    if (!b64) return;

    const resolvedEvent = event === "blur" ? (document.hidden ? "tab_switch" : undefined) : event;
    if (!resolvedEvent) return;

    this.postAnalyze({
      session_id: this.sessionId,
      snapshot_data: b64,
      is_typing: this.isTyping(),
      client_event: resolvedEvent
    });
  }

  /**
   * Vòng lặp chụp thích ứng (Adaptive Loop)
   */
  private scheduleNextCapture(delayMs: number) {
    if (!this.isRunning) return;
    this.timerId = setTimeout(async () => {
      const captured = await this.captureAndSendPeriodic();
      // Nếu camera vừa gắn chưa giải mã xong khung hình, thử lại nhanh sau 1 giây
      this.scheduleNextCapture(captured ? this.currentIntervalMs : 1000);
    }, delayMs);
  }

  private async captureAndSendPeriodic(): Promise<boolean> {
    if (!this.isRunning) return false;
    if (!this.isCameraActive) {
      this.sendCameraOffEvent();
      return true;
    }
    if (!this.videoElement) return false;
    if (this.videoElement.paused && this.videoElement.srcObject) {
      await this.videoElement.play?.().catch(() => {});
    }
    const b64 = captureAndCompressFrame(this.videoElement);
    if (!b64) return false;

    // B9: Kiểm tra màn hình mở rộng (Extended Display) tối đa 1 lần / 60 giây
    const isExtended =
      typeof window !== "undefined" &&
      Boolean((window.screen as { isExtended?: boolean } | undefined)?.isExtended);
    const shouldSendExtended =
      isExtended && Date.now() - this.lastExtendedScreenTimestamp >= 60000;
    if (shouldSendExtended) {
      this.lastExtendedScreenTimestamp = Date.now();
    }

    const res = await this.postAnalyze({
      session_id: this.sessionId,
      snapshot_data: b64,
      is_typing: this.isTyping(),
      client_event: shouldSendExtended ? "extended_screen" : "periodic"
    });

    // Điều chỉnh chu kỳ gửi snapshot động dựa trên trạng thái trả về từ server
    if (res && res.status === "queued") {
      this.currentIntervalMs = 2000;
    }
    return true;
  }

  private getActiveToken(): string {
    const storedToken =
      typeof window !== "undefined" ? localStorage.getItem("oculide_token") || "" : "";
    if (storedToken) {
      this.authToken = storedToken;
      return storedToken;
    }
    return this.authToken || "";
  }

  private async tryRefreshToken(): Promise<string | null> {
    if (typeof window === "undefined") return null;
    try {
      const { refreshAccessToken } = await import("@/services/apiClient");
      const newToken = await refreshAccessToken();
      if (newToken) {
        this.authToken = newToken;
      }
      return newToken;
    } catch {
      return null;
    }
  }

  private async postAnalyze(payload: SnapshotPayload): Promise<any> {
    try {
      const sendAnalyze = (token: string) =>
        fetch(`${this.apiUrl}/api/v1/violations/analyze`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify(payload)
        });

      let response = await sendAnalyze(this.getActiveToken());
      if (response?.status === 401) {
        const refreshed = await this.tryRefreshToken();
        if (refreshed) {
          response = await sendAnalyze(refreshed);
        }
      }
      return await response.json();
    } catch (err) {
      // Khi rớt mạng, client không crash
      return null;
    }
  }
}
