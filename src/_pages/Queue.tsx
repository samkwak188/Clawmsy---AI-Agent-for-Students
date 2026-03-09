import React, { useState, useEffect, useRef, useCallback } from "react"
import { useQuery } from "react-query"
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter"
import { dracula } from "react-syntax-highlighter/dist/esm/styles/prism"
import ScreenshotQueue from "../components/Queue/ScreenshotQueue"
import {
  Toast,
  ToastTitle,
  ToastDescription,
  ToastVariant,
  ToastMessage
} from "../components/ui/toast"
import QueueCommands from "../components/Queue/QueueCommands"
import ModelSelector from "../components/ui/ModelSelector"

interface QueueProps {
  setView: React.Dispatch<React.SetStateAction<"queue" | "solutions" | "debug">>
}

type LiveVisionStatus = {
  enabled: boolean
  intervalMs: number
  hasFrame: boolean
  error?: string
}

type LiveVisionFrame = {
  path: string
  preview: string
  timestamp: number
}

type CaptureProtectionStatus = {
  enabled: boolean
  platform: string
  bestEffort: boolean
  caveat?: string
}

type ChatMessage = {
  role: "user" | "gemini"
  text: string
}

type ChatHistoryEntry = {
  role: "user" | "assistant"
  content: string
}

type ParsedMessagePart =
  | { type: "text"; content: string }
  | { type: "code"; language: string; content: string }

const buildChatHistory = (messages: ChatMessage[]): ChatHistoryEntry[] =>
  messages
    .slice(-12)
    .map((message) => ({
      role: message.role === "user" ? "user" : "assistant",
      content: message.text
    }))

const parseMessageParts = (text: string): ParsedMessagePart[] => {
  const parts: ParsedMessagePart[] = []
  const codeBlockRegex = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = codeBlockRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: "text", content: text.slice(lastIndex, match.index) })
    }
    parts.push({
      type: "code",
      language: (match[1] || "text").trim(),
      content: (match[2] || "").replace(/\n$/, "")
    })
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    parts.push({ type: "text", content: text.slice(lastIndex) })
  }

  if (parts.length === 0) {
    parts.push({ type: "text", content: text })
  }
  return parts
}

const normalizeFormulaText = (text: string): string => {
  return text
    .replace(/\\\(/g, "")
    .replace(/\\\)/g, "")
    .replace(/\\\[/g, "")
    .replace(/\\\]/g, "")
    .replace(/\\times/g, "×")
    .replace(/\\cdot/g, "·")
    .replace(/\\div/g, "÷")
    .replace(/\\pi/g, "π")
    .replace(/\\theta/g, "θ")
    .replace(/\\sum/g, "Σ")
    .replace(/\\int/g, "∫")
    .replace(/\\infty/g, "∞")
    .replace(/\\le/g, "≤")
    .replace(/\\ge/g, "≥")
    .replace(/\\neq/g, "≠")
    .replace(/\\rightarrow/g, "→")
    .replace(/\^2/g, "²")
    .replace(/\^3/g, "³")
    .replace(/\\left/g, "")
    .replace(/\\right/g, "")
}

const QUICK_ACTION_PROMPTS = {
  solve:
    "Solve what is currently visible on my screen. If it is a coding/problem task, provide a correct final solution with clean code blocks, key reasoning, and complexity. If it is non-coding, provide the direct answer and short justification.",
  explain:
    "Explain what I am currently seeing on my screen in a clear way. If you already answered in this chat, also explain why your previous answer was structured that way and the reasoning behind your approach."
} as const

type QuickActionKey = keyof typeof QUICK_ACTION_PROMPTS

const Queue: React.FC<QueueProps> = ({ setView }) => {
  const LIVE_VISION_INTERVAL_MS = 2500
  const [toastOpen, setToastOpen] = useState(false)
  const [toastMessage, setToastMessage] = useState<ToastMessage>({
    title: "",
    description: "",
    variant: "neutral"
  })

  const [isTooltipVisible, setIsTooltipVisible] = useState(false)
  const [tooltipHeight, setTooltipHeight] = useState(0)
  const contentRef = useRef<HTMLDivElement>(null)

  const [chatInput, setChatInput] = useState("")
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [chatLoading, setChatLoading] = useState(false)
  const [copiedCodeKey, setCopiedCodeKey] = useState<string | null>(null)
  const [isChatOpen, setIsChatOpen] = useState(true)
  const chatInputRef = useRef<HTMLInputElement>(null)
  
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [currentModel, setCurrentModel] = useState<{ provider: string; model: string }>({ provider: "gemini", model: "gemini-2.0-flash" })
  const [liveVisionEnabled, setLiveVisionEnabled] = useState(false)
  const [latestLiveFrame, setLatestLiveFrame] = useState<LiveVisionFrame | null>(null)
  const [captureProtectionEnabled, setCaptureProtectionEnabled] = useState(true)

  const barRef = useRef<HTMLDivElement>(null)
  const liveVisionErrorCacheRef = useRef("")
  const captureCaveatShownRef = useRef(false)
  const screenPermissionPromptedRef = useRef(false)

  const { data: screenshots = [], refetch } = useQuery<Array<{ path: string; preview: string }>, Error>(
    ["screenshots"],
    async () => {
      try {
        const existing = await window.electronAPI.getScreenshots()
        return existing
      } catch (error) {
        console.error("Error loading screenshots:", error)
        showToast("Error", "Failed to load existing screenshots", "error")
        return []
      }
    },
    {
      staleTime: Infinity,
      cacheTime: Infinity,
      refetchOnWindowFocus: true,
      refetchOnMount: true
    }
  )

  const showToast = (
    title: string,
    description: string,
    variant: ToastVariant
  ) => {
    setToastMessage({ title, description, variant })
    setToastOpen(true)
  }

  const handleDeleteScreenshot = async (index: number) => {
    const screenshotToDelete = screenshots[index]

    try {
      const response = await window.electronAPI.deleteScreenshot(
        screenshotToDelete.path
      )

      if (response.success) {
        refetch()
      } else {
        console.error("Failed to delete screenshot:", response.error)
        showToast("Error", "Failed to delete the screenshot file", "error")
      }
    } catch (error) {
      console.error("Error deleting screenshot:", error)
    }
  }

  const sendChatMessage = useCallback(
    async (rawMessage: string) => {
      const userMessage = rawMessage.trim()
      if (!userMessage) return

      const nextHistory = buildChatHistory([
        ...chatMessages,
        { role: "user", text: userMessage }
      ])

      setChatMessages((msgs) => [...msgs, { role: "user", text: userMessage }])
      setChatLoading(true)
      setChatInput("")

      try {
        let contextImagePath = liveVisionEnabled ? latestLiveFrame?.path || null : null
        let contextImagePreview = liveVisionEnabled
          ? latestLiveFrame?.preview || null
          : null

        if (liveVisionEnabled && !contextImagePath && !contextImagePreview) {
          const fetchedLatestFrame = await window.electronAPI.getLatestLiveFrame()
          if (fetchedLatestFrame) {
            setLatestLiveFrame(fetchedLatestFrame)
            contextImagePath = fetchedLatestFrame.path
            contextImagePreview = fetchedLatestFrame.preview
          }
        }

        const response = await window.electronAPI.invoke(
          "gemini-chat",
          userMessage,
          contextImagePath,
          contextImagePreview,
          liveVisionEnabled,
          nextHistory
        )
        setChatMessages((msgs) => [...msgs, { role: "gemini", text: response }])
      } catch (err) {
        setChatMessages((msgs) => [
          ...msgs,
          { role: "gemini", text: "Error: " + String(err) }
        ])
      } finally {
        setChatLoading(false)
        chatInputRef.current?.focus()
      }
    },
    [chatMessages, latestLiveFrame, liveVisionEnabled]
  )

  const handleChatSend = async () => {
    await sendChatMessage(chatInput)
  }

  const handleQuickAction = useCallback(
    async (action: QuickActionKey) => {
      if (chatLoading) {
        return
      }
      if (!liveVisionEnabled) {
        showToast(
          "Live Vision Required",
          "Turn on Live Vision to use Solve/Explain shortcuts.",
          "neutral"
        )
        return
      }
      await sendChatMessage(QUICK_ACTION_PROMPTS[action])
    },
    [chatLoading, liveVisionEnabled, sendChatMessage]
  )

  const copyToClipboard = async (value: string): Promise<void> => {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return
    }

    const textArea = document.createElement("textarea")
    textArea.value = value
    textArea.style.position = "fixed"
    textArea.style.opacity = "0"
    document.body.appendChild(textArea)
    textArea.focus()
    textArea.select()
    const success = document.execCommand("copy")
    document.body.removeChild(textArea)
    if (!success) {
      throw new Error("Clipboard copy command failed")
    }
  }

  const handleCopyCode = async (content: string, key: string) => {
    try {
      await copyToClipboard(content)
      setCopiedCodeKey(key)
      showToast("Copied", "Code copied to clipboard.", "success")
      setTimeout(() => {
        setCopiedCodeKey((current) => (current === key ? null : current))
      }, 1200)
    } catch (error) {
      console.error("Failed to copy code:", error)
      showToast("Copy Failed", "Could not copy code to clipboard.", "error")
    }
  }

  const handleLiveVisionToggle = async (enabled: boolean) => {
    try {
      if (enabled) {
        liveVisionErrorCacheRef.current = ""
        const status: LiveVisionStatus = await window.electronAPI.startLiveVision(
          LIVE_VISION_INTERVAL_MS
        )
        setLiveVisionEnabled(status.enabled)
        if (status.error) {
          showToast("Live Vision Error", status.error, "error")
          void maybePromptScreenRecordingPermission(status.error)
        } else {
          const latestFrame = await window.electronAPI.getLatestLiveFrame()
          setLatestLiveFrame(latestFrame)
          showToast(
            "Live Vision Enabled",
            "Screen context is now being captured in real time.",
            "success"
          )
        }
        return
      }

      const status = await window.electronAPI.stopLiveVision()
      setLiveVisionEnabled(status.enabled)
      showToast(
        "Live Vision Disabled",
        "Real-time screen capture has been paused.",
        "neutral"
      )
    } catch (error) {
      console.error("Error toggling live vision:", error)
      showToast("Live Vision Error", String(error), "error")
    }
  }

  const maybePromptScreenRecordingPermission = async (message: string) => {
    if (screenPermissionPromptedRef.current) {
      return
    }
    const lower = message.toLowerCase()
    if (
      !lower.includes("screen recording") &&
      !lower.includes("screen capture permission")
    ) {
      return
    }

    screenPermissionPromptedRef.current = true
    const result = await window.electronAPI.openScreenRecordingSettings()
    if (result.success) {
      showToast(
        "Permission Required",
        "Enable Screen Recording for this app/terminal, then restart the app.",
        "neutral"
      )
    }
  }

  const handleCaptureProtectionToggle = async (enabled: boolean) => {
    try {
      const status: CaptureProtectionStatus =
        await window.electronAPI.setCaptureProtection(enabled)
      setCaptureProtectionEnabled(status.enabled)

      if (status.enabled) {
        showToast(
          "Meeting Safe Mode Enabled",
          status.caveat || "Best-effort capture protection enabled.",
          "neutral"
        )
      } else {
        showToast(
          "Meeting Safe Mode Disabled",
          "Capture protection is now off for this app window.",
          "neutral"
        )
      }
    } catch (error) {
      console.error("Failed to update capture protection:", error)
      showToast("Meeting Safe Mode Error", String(error), "error")
    }
  }

  // Load current model configuration on mount
  useEffect(() => {
    const loadCurrentModel = async () => {
      try {
        const config = await window.electronAPI.getCurrentLlmConfig();
        setCurrentModel({ provider: config.provider, model: config.model });
      } catch (error) {
        console.error('Error loading current model config:', error);
      }
    };
    loadCurrentModel();
  }, []);

  useEffect(() => {
    let mounted = true

    const initializeLiveVision = async () => {
      try {
        const captureStatus: CaptureProtectionStatus =
          await window.electronAPI.getCaptureProtectionStatus()
        if (!mounted) return
        setCaptureProtectionEnabled(captureStatus.enabled)
        if (captureStatus.caveat && !captureCaveatShownRef.current) {
          captureCaveatShownRef.current = true
          showToast("Meeting Safe Mode", captureStatus.caveat, "neutral")
        }

        const status = await window.electronAPI.getLiveVisionStatus()
        if (!mounted) return
        setLiveVisionEnabled(status.enabled)

        // Auto-start so chat always has fresh screen context.
        if (!status.enabled) {
          const started = await window.electronAPI.startLiveVision(
            LIVE_VISION_INTERVAL_MS
          )
          if (!mounted) return
          setLiveVisionEnabled(started.enabled)
          if (started.error) {
            showToast("Live Vision Error", started.error, "error")
          }
        }

        const frame = await window.electronAPI.getLatestLiveFrame()
        if (!mounted) return
        setLatestLiveFrame(frame)
      } catch (error) {
        console.error("Failed to initialize live vision:", error)
        if (mounted) {
          showToast(
            "Live Vision Error",
            "Failed to initialize real-time screen capture.",
            "error"
          )
        }
      }
    }

    const cleanupFunctions = [
      window.electronAPI.onLiveVisionFrame((frame) => {
        liveVisionErrorCacheRef.current = ""
        setLatestLiveFrame(frame)
      }),
      window.electronAPI.onLiveVisionStatus((status) => {
        setLiveVisionEnabled(status.enabled)
      }),
      window.electronAPI.onLiveVisionError((error) => {
        if (liveVisionErrorCacheRef.current === error) {
          return
        }
        liveVisionErrorCacheRef.current = error
        console.error("Live vision capture error:", error)
        showToast("Live Vision Error", error, "error")
        void maybePromptScreenRecordingPermission(error)
      })
    ]

    void initializeLiveVision()

    return () => {
      mounted = false
      cleanupFunctions.forEach((cleanup) => cleanup())
    }
  }, [])

  useEffect(() => {
    const cleanup = window.electronAPI.onQuickActionShortcut((action) => {
      setIsChatOpen(true)
      void handleQuickAction(action)
    })

    return () => {
      cleanup()
    }
  }, [handleQuickAction])

  useEffect(() => {
    const updateDimensions = () => {
      if (contentRef.current) {
        let contentHeight = contentRef.current.scrollHeight
        const contentWidth = contentRef.current.scrollWidth
        if (isTooltipVisible) {
          contentHeight += tooltipHeight
        }
        window.electronAPI.updateContentDimensions({
          width: contentWidth,
          height: contentHeight
        })
      }
    }

    const resizeObserver = new ResizeObserver(updateDimensions)
    if (contentRef.current) {
      resizeObserver.observe(contentRef.current)
    }
    updateDimensions()

    const cleanupFunctions = [
      window.electronAPI.onScreenshotTaken(() => refetch()),
      window.electronAPI.onResetView(() => refetch()),
      window.electronAPI.onSolutionError((error: string) => {
        showToast(
          "Processing Failed",
          "There was an error processing your screenshots.",
          "error"
        )
        setView("queue")
        console.error("Processing error:", error)
      }),
      window.electronAPI.onProcessingNoScreenshots(() => {
        showToast(
          "No Screenshots",
          "There are no screenshots to process.",
          "neutral"
        )
      })
    ]

    return () => {
      resizeObserver.disconnect()
      cleanupFunctions.forEach((cleanup) => cleanup())
    }
  }, [isTooltipVisible, tooltipHeight])

  // Seamless screenshot-to-LLM flow
  useEffect(() => {
    // Listen for screenshot taken event
    const unsubscribe = window.electronAPI.onScreenshotTaken(async (data) => {
      // Refetch screenshots to update the queue
      await refetch();
      // Show loading in chat
      setChatLoading(true);
      try {
        // Get the latest screenshot path
        const latest = data?.path || (Array.isArray(data) && data.length > 0 && data[data.length - 1]?.path);
        if (latest) {
          // Call the LLM to process the screenshot
          const response = await window.electronAPI.invoke("analyze-image-file", latest);
          setChatMessages((msgs) => [...msgs, { role: "gemini", text: response.text }]);
        }
      } catch (err) {
        setChatMessages((msgs) => [...msgs, { role: "gemini", text: "Error: " + String(err) }]);
      } finally {
        setChatLoading(false);
      }
    });
    return () => {
      unsubscribe && unsubscribe();
    };
  }, [refetch]);

  const handleTooltipVisibilityChange = (visible: boolean, height: number) => {
    setIsTooltipVisible(visible)
    setTooltipHeight(height)
  }

  const handleChatToggle = () => {
    setIsChatOpen(!isChatOpen)
  }

  const handleSettingsToggle = () => {
    setIsSettingsOpen(!isSettingsOpen)
  }

  const handleModelChange = (provider: "ollama" | "gemini" | "openai", model: string) => {
    setCurrentModel({ provider, model })
    // Update chat messages to reflect the model change
    const modelName =
      provider === "ollama" ? model : provider === "openai" ? model : "gemini-2.0-flash"
    setChatMessages((msgs) => [...msgs, { 
      role: "gemini", 
      text: `🔄 Switched to ${provider === "ollama" ? "🏠" : provider === "openai" ? "🧠" : "☁️"} ${modelName}. Ready for your questions!` 
    }])
  }


  return (
    <div
      ref={barRef}
      style={{
        position: "relative",
        width: "100%",
        pointerEvents: "auto"
      }}
      className="select-none"
    >
      <div className="bg-transparent w-full">
        <div className="px-2 py-1">
          <Toast
            open={toastOpen}
            onOpenChange={setToastOpen}
            variant={toastMessage.variant}
            duration={3000}
          >
            <ToastTitle>{toastMessage.title}</ToastTitle>
            <ToastDescription>{toastMessage.description}</ToastDescription>
          </Toast>
          <div className="w-fit">
            <QueueCommands
              screenshots={screenshots}
              onTooltipVisibilityChange={handleTooltipVisibilityChange}
              onChatToggle={handleChatToggle}
              onSettingsToggle={handleSettingsToggle}
              liveVisionEnabled={liveVisionEnabled}
              onLiveVisionToggle={handleLiveVisionToggle}
              captureProtectionEnabled={captureProtectionEnabled}
              onCaptureProtectionToggle={handleCaptureProtectionToggle}
            />
          </div>
          {/* Conditional Settings Interface */}
          {isSettingsOpen && (
            <div className="mt-4 w-full mx-auto">
              <ModelSelector onModelChange={handleModelChange} onChatOpen={() => setIsChatOpen(true)} />
            </div>
          )}
          
          {/* Conditional Chat Interface */}
          {isChatOpen && (
            <div className="mt-4 w-full mx-auto liquid-glass chat-container p-4 flex flex-col">
            <div className="mb-2 text-[11px] text-gray-300">
              {liveVisionEnabled
                ? "Live Vision is ON. Replies include your current screen context."
                : "Live Vision is OFF. Turn it on for screen-aware responses."}
            </div>
            <div className="mb-3 rounded-lg bg-black/40 border border-white/10 p-2 glass-content">
              <div className="text-[11px] text-gray-200 mb-2">Quick actions</div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void handleQuickAction("solve")
                  }}
                  disabled={chatLoading || !liveVisionEnabled}
                  title="Shortcut: Cmd/Ctrl + Alt + Shift + 1"
                  className="px-3 py-1.5 rounded-md border border-zinc-600/50 bg-zinc-800/70 text-zinc-100 text-[11px] disabled:opacity-50"
                >
                  Solve ⌘⌥⇧1
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleQuickAction("explain")
                  }}
                  disabled={chatLoading || !liveVisionEnabled}
                  title="Shortcut: Cmd/Ctrl + Alt + Shift + 2"
                  className="px-3 py-1.5 rounded-md border border-zinc-600/50 bg-zinc-800/70 text-zinc-100 text-[11px] disabled:opacity-50"
                >
                  Explain ⌘⌥⇧2
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto mb-3 p-3 rounded-lg bg-black/35 backdrop-blur-md max-h-[30rem] min-h-[220px] glass-content border border-white/10 shadow-lg">
              {chatMessages.length === 0 ? (
                <div className="text-sm text-gray-300 text-center mt-8">
                  💬 Chat with {currentModel.provider === "ollama" ? "🏠" : "☁️"} {currentModel.model}
                  <br />
                  <span className="text-xs text-gray-400">Take a screenshot (Cmd+H) for automatic analysis</span>
                  <br />
                  <span className="text-xs text-gray-400">Click ⚙️ Models to switch AI providers</span>
                </div>
              ) : (
                chatMessages.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`w-full flex ${msg.role === "user" ? "justify-end" : "justify-start"} mb-3`}
                  >
                    <div
                      className={`max-w-[88%] px-3 py-2 rounded-xl text-xs shadow-md backdrop-blur-sm border ${
                        msg.role === "user" 
                          ? "bg-zinc-700/80 text-zinc-100 ml-12 border-zinc-500/40" 
                          : "bg-zinc-900/70 text-zinc-100 mr-12 border-zinc-700/50"
                      }`}
                      style={{ wordBreak: "break-word", lineHeight: "1.4" }}
                    >
                      {msg.role === "user" ? (
                        <span className="whitespace-pre-wrap">{msg.text}</span>
                      ) : (
                        <div className="space-y-2">
                          {parseMessageParts(msg.text).map((part, partIndex) =>
                            part.type === "code" ? (
                              <div key={`code-${partIndex}`} className="space-y-1">
                                <div className="flex justify-end">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void handleCopyCode(part.content, `${idx}-${partIndex}`)
                                    }}
                                    className="px-2 py-0.5 rounded-md text-[10px] bg-zinc-700/70 border border-zinc-500/50 text-zinc-100"
                                  >
                                    {copiedCodeKey === `${idx}-${partIndex}` ? "Copied" : "Copy"}
                                  </button>
                                </div>
                                <SyntaxHighlighter
                                  language={part.language || "text"}
                                  style={dracula}
                                  customStyle={{
                                    margin: 0,
                                    borderRadius: "0.55rem",
                                    padding: "0.7rem",
                                    fontSize: "11px",
                                    background: "rgba(10, 10, 14, 0.9)"
                                  }}
                                  wrapLongLines
                                >
                                  {part.content}
                                </SyntaxHighlighter>
                              </div>
                            ) : (
                              <p
                                key={`text-${partIndex}`}
                                className="whitespace-pre-wrap leading-relaxed text-zinc-100"
                              >
                                {normalizeFormulaText(part.content)}
                              </p>
                            )
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
              {chatLoading && (
                <div className="flex justify-start mb-3">
                  <div className="bg-zinc-900/70 text-zinc-300 px-3 py-1.5 rounded-xl text-xs backdrop-blur-sm border border-zinc-700/60 shadow-md mr-12">
                    <span className="inline-flex items-center">
                      <span className="animate-pulse text-gray-500">●</span>
                      <span className="animate-pulse animation-delay-200 text-gray-500">●</span>
                      <span className="animate-pulse animation-delay-400 text-gray-500">●</span>
                      <span className="ml-2">{currentModel.model} is replying...</span>
                    </span>
                  </div>
                </div>
              )}
            </div>
            <form
              className="flex gap-2 items-center glass-content"
              onSubmit={e => {
                e.preventDefault();
                handleChatSend();
              }}
            >
              <input
                ref={chatInputRef}
                className="flex-1 rounded-lg px-3 py-2 bg-zinc-900/60 backdrop-blur-md text-gray-100 placeholder-gray-400 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400/40 border border-zinc-700/60 shadow-lg transition-all duration-200"
                placeholder="Type your message..."
                value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                disabled={chatLoading}
              />
              <button
                type="submit"
                className="p-2 rounded-lg bg-gray-600/80 border border-gray-500/60 flex items-center justify-center backdrop-blur-sm shadow-lg disabled:opacity-50"
                disabled={chatLoading || !chatInput.trim()}
                tabIndex={-1}
                aria-label="Send"
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="white" className="w-4 h-4">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 19.5l15-7.5-15-7.5v6l10 1.5-10 1.5v6z" />
                </svg>
              </button>
            </form>
          </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default Queue
