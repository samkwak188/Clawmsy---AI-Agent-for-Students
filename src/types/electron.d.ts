export interface ElectronAPI {
  updateContentDimensions: (dimensions: {
    width: number
    height: number
  }) => Promise<void>
  getScreenshots: () => Promise<Array<{ path: string; preview: string }>>
  deleteScreenshot: (path: string) => Promise<{ success: boolean; error?: string }>
  onScreenshotTaken: (callback: (data: { path: string; preview: string }) => void) => () => void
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
  quitApp: () => Promise<void>
  getCurrentLlmConfig: () => Promise<{
    provider: "ollama" | "gemini" | "openai"
    model: string
    isOllama: boolean
    isOpenAI: boolean
  }>
  getAvailableOllamaModels: () => Promise<string[]>
  switchToOllama: (model?: string, url?: string) => Promise<{ success: boolean; error?: string }>
  switchToGemini: (apiKey?: string) => Promise<{ success: boolean; error?: string }>
  switchToOpenAI: (apiKey?: string, model?: string) => Promise<{ success: boolean; error?: string }>
  testLlmConnection: () => Promise<{ success: boolean; error?: string }>
  invoke: (channel: string, ...args: any[]) => Promise<any>
}

declare global {
  interface Window {
    electronAPI: ElectronAPI
  }
} 
