import { contextBridge, ipcRenderer } from "electron"

// Types for the exposed Electron API
interface ElectronAPI {
  updateContentDimensions: (dimensions: {
    width: number
    height: number
  }) => Promise<void>
  getScreenshots: () => Promise<Array<{ path: string; preview: string }>>
  deleteScreenshot: (
    path: string
  ) => Promise<{ success: boolean; error?: string }>
  onScreenshotTaken: (
    callback: (data: { path: string; preview: string }) => void
  ) => () => void
  onSolutionsReady: (callback: (solutions: string) => void) => () => void
  onResetView: (callback: () => void) => () => void
  onSolutionStart: (callback: () => void) => () => void
  onDebugStart: (callback: () => void) => () => void
  onDebugSuccess: (callback: (data: any) => void) => () => void
  onSolutionError: (callback: (error: string) => void) => () => void
  onProcessingNoScreenshots: (callback: () => void) => () => void
  onProblemExtracted: (callback: (data: any) => void) => () => void
  onSolutionSuccess: (callback: (data: any) => void) => () => void

  onUnauthorized: (callback: () => void) => () => void
  onDebugError: (callback: (error: string) => void) => () => void
  takeScreenshot: () => Promise<void>
  startLiveVision: (intervalMs?: number) => Promise<{ enabled: boolean; intervalMs: number; hasFrame: boolean; error?: string }>
  stopLiveVision: () => Promise<{ enabled: boolean; intervalMs: number; hasFrame: boolean }>
  getLiveVisionStatus: () => Promise<{ enabled: boolean; intervalMs: number; hasFrame: boolean }>
  getLatestLiveFrame: () => Promise<{ path: string; preview: string; timestamp: number } | null>
  getProactiveSuggestions: (
    contextImagePath?: string | null,
    contextImagePreview?: string | null,
    useLiveVision?: boolean,
    chatHistory?: Array<{ role: "user" | "assistant"; content: string }>
  ) => Promise<{
    contextSummary: string
    suggestions: Array<{ id: string; title: string; prompt: string; rationale: string }>
  }>
  onLiveVisionFrame: (
    callback: (data: { path: string; preview: string; timestamp: number }) => void
  ) => () => void
  onLiveVisionStatus: (
    callback: (data: { enabled: boolean; intervalMs: number; hasFrame: boolean }) => void
  ) => () => void
  onLiveVisionError: (callback: (error: string) => void) => () => void
  onQuickActionShortcut: (
    callback: (action: "solve" | "explain") => void
  ) => () => void
  setCaptureProtection: (enabled: boolean) => Promise<{
    enabled: boolean
    platform: string
    bestEffort: boolean
    caveat?: string
  }>
  getCaptureProtectionStatus: () => Promise<{
    enabled: boolean
    platform: string
    bestEffort: boolean
    caveat?: string
  }>
  openScreenRecordingSettings: () => Promise<{ success: boolean; error?: string }>
  moveWindowLeft: () => Promise<void>
  moveWindowRight: () => Promise<void>
  moveWindowUp: () => Promise<void>
  moveWindowDown: () => Promise<void>
  analyzeAudioFromBase64: (data: string, mimeType: string) => Promise<{ text: string; timestamp: number }>
  analyzeAudioFile: (path: string) => Promise<{ text: string; timestamp: number }>
  analyzeImageFile: (path: string) => Promise<void>
  quitApp: () => Promise<void>
  
  // LLM Model Management
  getCurrentLlmConfig: () => Promise<{ provider: "ollama" | "gemini" | "openai"; model: string; isOllama: boolean; isOpenAI: boolean }>
  getAvailableOllamaModels: () => Promise<string[]>
  switchToOllama: (model?: string, url?: string) => Promise<{ success: boolean; error?: string }>
  switchToGemini: (apiKey?: string) => Promise<{ success: boolean; error?: string }>
  switchToOpenAI: (apiKey?: string, model?: string) => Promise<{ success: boolean; error?: string }>
  testLlmConnection: () => Promise<{ success: boolean; error?: string }>
  
  invoke: (channel: string, ...args: any[]) => Promise<any>
}

export const PROCESSING_EVENTS = {
  //global states
  UNAUTHORIZED: "procesing-unauthorized",
  NO_SCREENSHOTS: "processing-no-screenshots",

  //states for generating the initial solution
  INITIAL_START: "initial-start",
  PROBLEM_EXTRACTED: "problem-extracted",
  SOLUTION_SUCCESS: "solution-success",
  INITIAL_SOLUTION_ERROR: "solution-error",

  //states for processing the debugging
  DEBUG_START: "debug-start",
  DEBUG_SUCCESS: "debug-success",
  DEBUG_ERROR: "debug-error"
} as const

// Expose the Electron API to the renderer process
contextBridge.exposeInMainWorld("electronAPI", {
  updateContentDimensions: (dimensions: { width: number; height: number }) =>
    ipcRenderer.invoke("update-content-dimensions", dimensions),
  takeScreenshot: () => ipcRenderer.invoke("take-screenshot"),
  startLiveVision: (intervalMs?: number) => ipcRenderer.invoke("start-live-vision", intervalMs),
  stopLiveVision: () => ipcRenderer.invoke("stop-live-vision"),
  getLiveVisionStatus: () => ipcRenderer.invoke("get-live-vision-status"),
  getLatestLiveFrame: () => ipcRenderer.invoke("get-latest-live-frame"),
  getProactiveSuggestions: (
    contextImagePath?: string | null,
    contextImagePreview?: string | null,
    useLiveVision: boolean = true,
    chatHistory: Array<{ role: "user" | "assistant"; content: string }> = []
  ) =>
    ipcRenderer.invoke(
      "get-proactive-suggestions",
      contextImagePath,
      contextImagePreview,
      useLiveVision,
      chatHistory
    ),
  setCaptureProtection: (enabled: boolean) =>
    ipcRenderer.invoke("set-capture-protection", enabled),
  getCaptureProtectionStatus: () => ipcRenderer.invoke("get-capture-protection-status"),
  openScreenRecordingSettings: () => ipcRenderer.invoke("open-screen-recording-settings"),
  getScreenshots: () => ipcRenderer.invoke("get-screenshots"),
  deleteScreenshot: (path: string) =>
    ipcRenderer.invoke("delete-screenshot", path),

  // Event listeners
  onScreenshotTaken: (
    callback: (data: { path: string; preview: string }) => void
  ) => {
    const subscription = (_: any, data: { path: string; preview: string }) =>
      callback(data)
    ipcRenderer.on("screenshot-taken", subscription)
    return () => {
      ipcRenderer.removeListener("screenshot-taken", subscription)
    }
  },
  onSolutionsReady: (callback: (solutions: string) => void) => {
    const subscription = (_: any, solutions: string) => callback(solutions)
    ipcRenderer.on("solutions-ready", subscription)
    return () => {
      ipcRenderer.removeListener("solutions-ready", subscription)
    }
  },
  onResetView: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on("reset-view", subscription)
    return () => {
      ipcRenderer.removeListener("reset-view", subscription)
    }
  },
  onLiveVisionFrame: (
    callback: (data: { path: string; preview: string; timestamp: number }) => void
  ) => {
    const subscription = (_: any, data: { path: string; preview: string; timestamp: number }) =>
      callback(data)
    ipcRenderer.on("live-vision-frame", subscription)
    return () => {
      ipcRenderer.removeListener("live-vision-frame", subscription)
    }
  },
  onLiveVisionStatus: (
    callback: (data: { enabled: boolean; intervalMs: number; hasFrame: boolean }) => void
  ) => {
    const subscription = (
      _: any,
      data: { enabled: boolean; intervalMs: number; hasFrame: boolean }
    ) => callback(data)
    ipcRenderer.on("live-vision-status", subscription)
    return () => {
      ipcRenderer.removeListener("live-vision-status", subscription)
    }
  },
  onLiveVisionError: (callback: (error: string) => void) => {
    const subscription = (_: any, error: string) => callback(error)
    ipcRenderer.on("live-vision-error", subscription)
    return () => {
      ipcRenderer.removeListener("live-vision-error", subscription)
    }
  },
  onQuickActionShortcut: (
    callback: (action: "solve" | "explain") => void
  ) => {
    const subscription = (_: any, action: string) => {
      if (action === "solve" || action === "explain") {
        callback(action)
      }
    }
    ipcRenderer.on("shortcut-quick-action", subscription)
    return () => {
      ipcRenderer.removeListener("shortcut-quick-action", subscription)
    }
  },
  onSolutionStart: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.INITIAL_START, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.INITIAL_START, subscription)
    }
  },
  onDebugStart: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.DEBUG_START, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.DEBUG_START, subscription)
    }
  },

  onDebugSuccess: (callback: (data: any) => void) => {
    ipcRenderer.on("debug-success", (_event, data) => callback(data))
    return () => {
      ipcRenderer.removeListener("debug-success", (_event, data) =>
        callback(data)
      )
    }
  },
  onDebugError: (callback: (error: string) => void) => {
    const subscription = (_: any, error: string) => callback(error)
    ipcRenderer.on(PROCESSING_EVENTS.DEBUG_ERROR, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.DEBUG_ERROR, subscription)
    }
  },
  onSolutionError: (callback: (error: string) => void) => {
    const subscription = (_: any, error: string) => callback(error)
    ipcRenderer.on(PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, subscription)
    return () => {
      ipcRenderer.removeListener(
        PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR,
        subscription
      )
    }
  },
  onProcessingNoScreenshots: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.NO_SCREENSHOTS, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.NO_SCREENSHOTS, subscription)
    }
  },

  onProblemExtracted: (callback: (data: any) => void) => {
    const subscription = (_: any, data: any) => callback(data)
    ipcRenderer.on(PROCESSING_EVENTS.PROBLEM_EXTRACTED, subscription)
    return () => {
      ipcRenderer.removeListener(
        PROCESSING_EVENTS.PROBLEM_EXTRACTED,
        subscription
      )
    }
  },
  onSolutionSuccess: (callback: (data: any) => void) => {
    const subscription = (_: any, data: any) => callback(data)
    ipcRenderer.on(PROCESSING_EVENTS.SOLUTION_SUCCESS, subscription)
    return () => {
      ipcRenderer.removeListener(
        PROCESSING_EVENTS.SOLUTION_SUCCESS,
        subscription
      )
    }
  },
  onUnauthorized: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.UNAUTHORIZED, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.UNAUTHORIZED, subscription)
    }
  },
  moveWindowLeft: () => ipcRenderer.invoke("move-window-left"),
  moveWindowRight: () => ipcRenderer.invoke("move-window-right"),
  moveWindowUp: () => ipcRenderer.invoke("move-window-up"),
  moveWindowDown: () => ipcRenderer.invoke("move-window-down"),
  analyzeAudioFromBase64: (data: string, mimeType: string) => ipcRenderer.invoke("analyze-audio-base64", data, mimeType),
  analyzeAudioFile: (path: string) => ipcRenderer.invoke("analyze-audio-file", path),
  analyzeImageFile: (path: string) => ipcRenderer.invoke("analyze-image-file", path),
  quitApp: () => ipcRenderer.invoke("quit-app"),
  
  // LLM Model Management
  getCurrentLlmConfig: () => ipcRenderer.invoke("get-current-llm-config"),
  getAvailableOllamaModels: () => ipcRenderer.invoke("get-available-ollama-models"),
  switchToOllama: (model?: string, url?: string) => ipcRenderer.invoke("switch-to-ollama", model, url),
  switchToGemini: (apiKey?: string) => ipcRenderer.invoke("switch-to-gemini", apiKey),
  switchToOpenAI: (apiKey?: string, model?: string) => ipcRenderer.invoke("switch-to-openai", apiKey, model),
  testLlmConnection: () => ipcRenderer.invoke("test-llm-connection"),
  
  invoke: (channel: string, ...args: any[]) => ipcRenderer.invoke(channel, ...args)
} as ElectronAPI)
