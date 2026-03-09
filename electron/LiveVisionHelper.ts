import path from "node:path"
import fs from "node:fs"
import { app, systemPreferences } from "electron"
import screenshot from "screenshot-desktop"
import type { AppState } from "./main"

type LiveVisionStatus = {
  enabled: boolean
  intervalMs: number
  hasFrame: boolean
}

type LiveFramePayload = {
  path: string
  preview: string
  timestamp: number
}

export class LiveVisionHelper {
  private readonly appState: AppState
  private readonly frameDir: string
  private frameHistory: string[] = []
  private latestFramePath: string | null = null
  private latestFramePreview: string | null = null
  private latestFrameTimestamp: number | null = null
  private enabled = false
  private intervalMs = 2500
  private timer: NodeJS.Timeout | null = null
  private captureInFlight = false
  private consecutiveErrorCount = 0
  private lastErrorAt = 0
  private readonly MAX_FRAMES = 60
  private readonly MAX_CONSECUTIVE_ERRORS = 3
  private readonly ERROR_THROTTLE_MS = 5000

  constructor(appState: AppState) {
    this.appState = appState
    this.frameDir = path.join(app.getPath("userData"), "live_vision_frames")
    this.ensureFrameDirSync()
  }

  public getStatus(): LiveVisionStatus {
    return {
      enabled: this.enabled,
      intervalMs: this.intervalMs,
      hasFrame: !!this.latestFramePath
    }
  }

  public getLatestFramePath(): string | null {
    if (!this.latestFramePath) {
      return null
    }
    return fs.existsSync(this.latestFramePath) ? this.latestFramePath : null
  }

  public async getLatestFrame(): Promise<LiveFramePayload | null> {
    if (!this.latestFramePath) {
      return null
    }

    try {
      const pathExists = await fs.promises
        .access(this.latestFramePath, fs.constants.R_OK)
        .then(() => true)
        .catch(() => false)

      if (!pathExists) {
        return null
      }

      const preview =
        this.latestFramePreview || (await this.getImagePreview(this.latestFramePath))
      return {
        path: this.latestFramePath,
        preview,
        timestamp: this.latestFrameTimestamp || Date.now()
      }
    } catch {
      return null
    }
  }

  public async start(intervalMs?: number): Promise<LiveVisionStatus> {
    const permissionError = this.getScreenCapturePermissionError()
    if (permissionError) {
      throw new Error(permissionError)
    }

    const requestedInterval = intervalMs ?? this.intervalMs
    this.intervalMs = Math.max(1500, Math.min(requestedInterval, 10_000))

    if (this.enabled) {
      if (this.timer) {
        clearInterval(this.timer)
      }
      this.timer = setInterval(() => {
        void this.captureFrame()
      }, this.intervalMs)
      this.broadcastStatus()
      return this.getStatus()
    }

    this.enabled = true
    this.broadcastStatus()
    await this.captureFrame()
    this.timer = setInterval(() => {
      void this.captureFrame()
    }, this.intervalMs)

    return this.getStatus()
  }

  public stop(): LiveVisionStatus {
    this.enabled = false
    this.consecutiveErrorCount = 0
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.broadcastStatus()
    return this.getStatus()
  }

  private async getImagePreview(filepath: string): Promise<string> {
    const data = await fs.promises.readFile(filepath)
    return `data:image/png;base64,${data.toString("base64")}`
  }

  private async captureFrame(): Promise<void> {
    if (!this.enabled || this.captureInFlight) {
      return
    }

    this.captureInFlight = true
    try {
      const permissionError = this.getScreenCapturePermissionError()
      if (permissionError) {
        this.emitCaptureError(permissionError)
        this.stop()
        return
      }

      await this.ensureFrameDir()

      const timestamp = Date.now()
      const framePath = path.join(this.frameDir, `live-frame-${timestamp}.png`)
      const tempPath = `${framePath}.tmp`
      const captureResult = await screenshot({ format: "png" })
      const imageBuffer = Buffer.isBuffer(captureResult)
        ? captureResult
        : await fs.promises.readFile(String(captureResult))
      const mimeType = this.detectMimeType(imageBuffer)
      const preview = `data:${mimeType};base64,${imageBuffer.toString("base64")}`
      await fs.promises.writeFile(tempPath, imageBuffer)
      await fs.promises.rename(tempPath, framePath)

      this.latestFramePath = framePath
      this.latestFramePreview = preview
      this.latestFrameTimestamp = timestamp
      this.consecutiveErrorCount = 0
      this.frameHistory.push(framePath)
      await this.pruneOldFrames()

      this.sendToRenderer("live-vision-frame", {
        path: framePath,
        preview,
        timestamp: this.latestFrameTimestamp
      })
      this.broadcastStatus()
    } catch (error: any) {
      this.consecutiveErrorCount += 1
      this.emitCaptureError(
        this.normalizeCaptureError(error?.message || "Failed to capture live vision frame")
      )

      if (this.consecutiveErrorCount >= this.MAX_CONSECUTIVE_ERRORS) {
        this.stop()
      }
    } finally {
      this.captureInFlight = false
    }
  }

  private async pruneOldFrames(): Promise<void> {
    while (this.frameHistory.length > this.MAX_FRAMES) {
      const oldPath = this.frameHistory.shift()
      if (!oldPath) {
        continue
      }
      if (oldPath === this.latestFramePath) {
        this.frameHistory.push(oldPath)
        continue
      }
      try {
        await fs.promises.unlink(oldPath)
      } catch {
        // Best-effort cleanup only.
      }
    }
  }

  private broadcastStatus(): void {
    this.sendToRenderer("live-vision-status", this.getStatus())
  }

  private sendToRenderer(channel: string, payload: any): void {
    const mainWindow = this.appState.getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(channel, payload)
    }
  }

  private ensureFrameDirSync(): void {
    if (!fs.existsSync(this.frameDir)) {
      fs.mkdirSync(this.frameDir, { recursive: true })
    }
  }

  private async ensureFrameDir(): Promise<void> {
    await fs.promises.mkdir(this.frameDir, { recursive: true })
  }

  private emitCaptureError(message: string): void {
    const now = Date.now()
    if (now - this.lastErrorAt < this.ERROR_THROTTLE_MS) {
      return
    }
    this.lastErrorAt = now
    this.sendToRenderer("live-vision-error", message)
  }

  private normalizeCaptureError(message: string): string {
    const lower = message.toLowerCase()
    if (lower.includes("operation not permitted") || lower.includes("permission")) {
      return "Screen capture permission is missing. Enable Screen Recording for this app/terminal in system settings."
    }
    if (lower.includes("enoent")) {
      return "Live Vision frame storage was unavailable. The app will retry automatically."
    }
    return message
  }

  private detectMimeType(buffer: Buffer): string {
    // PNG header: 89 50 4E 47 0D 0A 1A 0A
    if (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    ) {
      return "image/png"
    }
    return "image/jpeg"
  }

  private getScreenCapturePermissionError(): string | null {
    if (process.platform !== "darwin") {
      return null
    }

    const getMediaAccessStatus = (systemPreferences as any).getMediaAccessStatus
    if (typeof getMediaAccessStatus !== "function") {
      return null
    }

    try {
      const status = String(getMediaAccessStatus.call(systemPreferences, "screen"))
      if (status !== "granted") {
        return "Screen Recording permission is required. On macOS: System Settings > Privacy & Security > Screen Recording."
      }
    } catch {
      // Ignore and let capture attempt proceed.
    }

    return null
  }
}
