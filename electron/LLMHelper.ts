import { GoogleGenerativeAI, GenerativeModel } from "@google/generative-ai"
import fs from "node:fs"
import path from "node:path"
import sharp from "sharp"

interface OllamaResponse {
  response: string
  done: boolean
}

interface OllamaTagsResponse {
  models?: Array<{ name: string }>
}

interface OpenAIChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>
    }
  }>
  error?: {
    message?: string
  }
}

type ChatHistoryEntry = {
  role: "user" | "assistant"
  content: string
}

type ProactiveSuggestion = {
  id: string
  title: string
  prompt: string
  rationale: string
}

type ProactiveSuggestionsPayload = {
  contextSummary: string
  suggestions: ProactiveSuggestion[]
}

type SolutionPayload = {
  solution: {
    code: string
    thoughts: string[]
    time_complexity: string
    space_complexity: string
  }
}

type DebugPayload = {
  solution: {
    old_code: string
    new_code: string
    thoughts: string[]
    time_complexity: string
    space_complexity: string
  }
}

export class LLMHelper {
  private model: GenerativeModel | null = null
  private readonly systemPrompt =
    "You are Wingman AI, a practical assistant that returns concise, high-signal answers."
  private useOllama = false
  private useOpenAI = false
  private ollamaModel = "llama3.2"
  private ollamaUrl = "http://localhost:11434"
  private openaiApiKey: string | null = null
  private openaiModel = "gpt-5-mini"

  constructor(
    apiKey?: string,
    useOllama: boolean = false,
    ollamaModel?: string,
    ollamaUrl?: string,
    useOpenAI: boolean = false,
    openaiApiKey?: string,
    openaiModel?: string
  ) {
    this.useOllama = useOllama
    this.useOpenAI = useOpenAI

    if (useOllama) {
      this.ollamaUrl = ollamaUrl || "http://localhost:11434"
      this.ollamaModel = ollamaModel || "gemma:latest"
      this.useOpenAI = false
      void this.initializeOllamaModel()
      console.log(`[LLMHelper] Using Ollama with model: ${this.ollamaModel}`)
      return
    }

    if (useOpenAI) {
      this.setOpenAIConfig(openaiApiKey, openaiModel)
      console.log(`[LLMHelper] Using OpenAI with model: ${this.openaiModel}`)
      return
    }

    if (!apiKey) {
      throw new Error("Provide Gemini key, OpenAI key, or enable Ollama mode")
    }

    this.initializeGemini(apiKey)
    console.log("[LLMHelper] Using Google Gemini")
  }

  private initializeGemini(apiKey: string): void {
    const genAI = new GoogleGenerativeAI(apiKey)
    this.model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" })
  }

  private setOpenAIConfig(apiKey?: string, model?: string): void {
    if (!apiKey) {
      throw new Error("OPENAI_API_KEY is required when using OpenAI")
    }
    this.openaiApiKey = apiKey
    this.openaiModel = model || this.openaiModel
  }

  private cleanJsonResponse(text: string): string {
    return text
      .replace(/^```(?:json)?\n/, "")
      .replace(/\n```$/, "")
      .trim()
  }

  private extractFirstJsonObject(text: string): string | null {
    const first = text.indexOf("{")
    const last = text.lastIndexOf("}")
    if (first === -1 || last === -1 || first >= last) {
      return null
    }
    return text.slice(first, last + 1)
  }

  private parseJson<T>(text: string): T {
    const cleaned = this.cleanJsonResponse(text)

    try {
      return JSON.parse(cleaned) as T
    } catch {
      const candidate = this.extractFirstJsonObject(cleaned)
      if (!candidate) {
        throw new Error("Model response did not contain valid JSON")
      }
      return JSON.parse(candidate) as T
    }
  }

  private async encodeImageForModel(imagePath: string): Promise<{
    base64: string
    geminiPart: {
      inlineData: {
        data: string
        mimeType: string
      }
    }
  }> {
    const imageBuffer = await sharp(imagePath)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer()

    const base64 = imageBuffer.toString("base64")

    return {
      base64,
      geminiPart: {
        inlineData: {
          data: base64,
          mimeType: "image/jpeg"
        }
      }
    }
  }

  private async encodeDataUrlForModel(dataUrl: string): Promise<{
    base64: string
    geminiPart: {
      inlineData: {
        data: string
        mimeType: string
      }
    }
  }> {
    const match = dataUrl.match(/^data:(.+?);base64,(.+)$/)
    if (!match) {
      throw new Error("Invalid image data URL")
    }

    const rawBuffer = Buffer.from(match[2], "base64")
    const imageBuffer = await sharp(rawBuffer)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer()

    const base64 = imageBuffer.toString("base64")
    return {
      base64,
      geminiPart: {
        inlineData: {
          data: base64,
          mimeType: "image/jpeg"
        }
      }
    }
  }

  private async callGemini(prompt: string, parts: Array<any> = []): Promise<string> {
    if (!this.model) {
      throw new Error("No Gemini model configured")
    }

    const payload = parts.length > 0 ? [prompt, ...parts] : prompt
    const result = await this.model.generateContent(payload)
    const response = await result.response
    return response.text()
  }

  private async callOllama(prompt: string, images: string[] = []): Promise<string> {
    try {
      const response = await fetch(`${this.ollamaUrl}/api/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: this.ollamaModel,
          prompt,
          images,
          stream: false,
          options: {
            temperature: 0.2,
            top_p: 0.9
          }
        })
      })

      if (!response.ok) {
        throw new Error(`Ollama API error: ${response.status} ${response.statusText}`)
      }

      const data: OllamaResponse = await response.json()
      return data.response
    } catch (error: any) {
      throw new Error(
        `Failed to connect to Ollama: ${error.message}. Make sure Ollama is running on ${this.ollamaUrl}`
      )
    }
  }

  private async callOpenAI(prompt: string, images: string[] = []): Promise<string> {
    if (!this.openaiApiKey) {
      throw new Error("No OpenAI API key configured")
    }

    const userContent: Array<Record<string, any>> = [{ type: "text", text: prompt }]
    for (const image of images) {
      userContent.push({
        type: "image_url",
        image_url: {
          url: `data:image/jpeg;base64,${image}`
        }
      })
    }

    const requestCompletion = async (
      includeTemperature: boolean
    ): Promise<{
      response: Response
      data: OpenAIChatCompletionResponse
    }> => {
      const payload: Record<string, any> = {
        model: this.openaiModel,
        messages: [
          { role: "system", content: this.systemPrompt },
          { role: "user", content: userContent }
        ]
      }

      if (includeTemperature) {
        payload.temperature = 0.2
      }

      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.openaiApiKey}`
        },
        body: JSON.stringify(payload)
      })

      const data = (await response.json()) as OpenAIChatCompletionResponse
      return { response, data }
    }

    const isGpt5Family = /^gpt-5([.-]|$)/.test(this.openaiModel)
    let includeTemperature = !isGpt5Family
    let { response, data } = await requestCompletion(includeTemperature)

    if (!response.ok && includeTemperature) {
      const message = (data?.error?.message || "").toLowerCase()
      const temperatureRejected =
        message.includes("unsupported value") &&
        message.includes("temperature")
      if (temperatureRejected) {
        includeTemperature = false
        ;({ response, data } = await requestCompletion(false))
      }
    }

    if (!response.ok) {
      const message = data?.error?.message || `OpenAI API error: ${response.status}`
      throw new Error(message)
    }

    const content = data?.choices?.[0]?.message?.content
    if (typeof content === "string") {
      return content
    }
    if (Array.isArray(content)) {
      return content
        .map((part) => (part && part.type === "text" && typeof part.text === "string" ? part.text : ""))
        .join("")
        .trim()
    }

    throw new Error("OpenAI returned an empty response")
  }

  private async transcribeWithOpenAI(
    audioBuffer: Buffer,
    mimeType: string,
    fileName: string
  ): Promise<string> {
    if (!this.openaiApiKey) {
      throw new Error("No OpenAI API key configured")
    }

    const form = new FormData()
    const blob = new Blob([new Uint8Array(audioBuffer)], {
      type: mimeType || "audio/mpeg"
    })
    form.append("file", blob, fileName)
    form.append("model", "gpt-4o-mini-transcribe")

    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.openaiApiKey}`
      },
      body: form
    })

    const data = await response.json()
    if (!response.ok) {
      throw new Error(data?.error?.message || `OpenAI transcription failed: ${response.status}`)
    }

    const text = typeof data?.text === "string" ? data.text.trim() : ""
    if (!text) {
      throw new Error("OpenAI transcription returned empty text")
    }
    return text
  }

  private async generateText(
    prompt: string,
    options: {
      geminiParts?: Array<any>
      ollamaImages?: string[]
      openaiImages?: string[]
    } = {}
  ): Promise<string> {
    if (this.useOllama) {
      return this.callOllama(prompt, options.ollamaImages || [])
    }

    if (this.useOpenAI) {
      return this.callOpenAI(prompt, options.openaiImages || options.ollamaImages || [])
    }

    return this.callGemini(prompt, options.geminiParts || [])
  }

  private buildChatPrompt(
    message: string,
    history: ChatHistoryEntry[] = []
  ): string {
    const truncatedHistory = history
      .slice(-12)
      .map((entry) => `${entry.role === "assistant" ? "Assistant" : "User"}: ${entry.content}`)
      .join("\n")

    return `${this.systemPrompt}

You are in chat mode. Follow these formatting rules:
- Use concise Markdown.
- For code, always use fenced code blocks with language tags.
- Keep code properly indented and runnable when possible.
- For formulas, prefer readable symbols (e.g., × ÷ √ π Σ ≤ ≥) and use clear math notation.
- Use short headings or bullet points when helpful.

Conversation history:
${truncatedHistory || "(no previous history)"}

Current user question:
${message}`
  }

  private buildProactiveSuggestionsPrompt(history: ChatHistoryEntry[] = []): string {
    const truncatedHistory = history
      .slice(-8)
      .map((entry) => `${entry.role === "assistant" ? "Assistant" : "User"}: ${entry.content}`)
      .join("\n")

    return `${this.systemPrompt}

You are generating proactive next-step suggestions from the attached live screen capture.
Return JSON only in this exact shape:
{
  "context_summary": "One short sentence describing what the user appears to be doing.",
  "suggestions": [
    {
      "title": "Short action label (max 6 words)",
      "prompt": "Exact user message to send when this action is clicked",
      "rationale": "One short reason this helps now"
    }
  ]
}

Rules:
- Return 3 or 4 suggestions.
- Keep suggestions distinct and immediately actionable.
- If this appears to be coding/problem-solving (e.g., LeetCode), include options like solve, hint, complexity review, and test-case walkthrough.
- Prompts must be first-person and specific.
- Avoid generic filler.

Recent conversation context:
${truncatedHistory || "(no previous history)"}`
  }

  private slugifySuggestionId(input: string, index: number): string {
    const slug = input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
    return slug || `suggestion-${index + 1}`
  }

  private buildFallbackProactiveSuggestions(): ProactiveSuggestionsPayload {
    const fallback = [
      {
        title: "Summarize Screen",
        prompt: "Summarize what is on my screen and highlight the most important details.",
        rationale: "Quickly orients you to the key context."
      },
      {
        title: "Give Me a Plan",
        prompt: "Based on my screen, give me a short step-by-step plan for what I should do next.",
        rationale: "Turns context into immediate execution steps."
      },
      {
        title: "Explain Key Concepts",
        prompt: "Explain the core concepts shown on my screen in a concise, practical way.",
        rationale: "Helps clarify unfamiliar terms or ideas."
      },
      {
        title: "Draft a Response",
        prompt: "Draft the best response I should give right now based on what is shown on my screen.",
        rationale: "Provides ready-to-use output for real-time situations."
      }
    ]

    return {
      contextSummary: "Live context detected. Choose a next action.",
      suggestions: fallback.map((item, index) => ({
        id: this.slugifySuggestionId(item.title, index),
        ...item
      }))
    }
  }

  private normalizeProactiveSuggestions(parsed: any): ProactiveSuggestionsPayload {
    const fallback = this.buildFallbackProactiveSuggestions()
    if (!parsed || typeof parsed !== "object") {
      return fallback
    }

    const rawSummary =
      typeof parsed.context_summary === "string"
        ? parsed.context_summary.trim()
        : typeof parsed.contextSummary === "string"
          ? parsed.contextSummary.trim()
          : ""

    const candidateSuggestions = Array.isArray(parsed.suggestions)
      ? parsed.suggestions
      : []

    const normalized = candidateSuggestions
      .map((item: any) => {
        if (!item || typeof item !== "object") {
          return null
        }
        const title =
          typeof item.title === "string" ? item.title.trim() : ""
        const prompt =
          typeof item.prompt === "string" ? item.prompt.trim() : ""
        const rationale =
          typeof item.rationale === "string"
            ? item.rationale.trim()
            : ""

        if (!title || !prompt || !rationale) {
          return null
        }

        return { title, prompt, rationale }
      })
      .filter((item: { title: string; prompt: string; rationale: string } | null): item is {
        title: string
        prompt: string
        rationale: string
      } => item !== null)
      .slice(0, 4)

    const padded = [...normalized]
    for (const fallbackItem of fallback.suggestions) {
      if (padded.length >= 4) {
        break
      }
      const duplicate = padded.some(
        (item) =>
          item.title.toLowerCase() === fallbackItem.title.toLowerCase() ||
          item.prompt.toLowerCase() === fallbackItem.prompt.toLowerCase()
      )
      if (!duplicate) {
        padded.push({
          title: fallbackItem.title,
          prompt: fallbackItem.prompt,
          rationale: fallbackItem.rationale
        })
      }
    }

    const withIds = padded.slice(0, 4).map((item, index) => ({
      id: this.slugifySuggestionId(item.title, index),
      title: item.title,
      prompt: item.prompt,
      rationale: item.rationale
    }))

    if (withIds.length < 3) {
      return fallback
    }

    return {
      contextSummary: rawSummary || fallback.contextSummary,
      suggestions: withIds
    }
  }

  private buildFallbackSolution(rawText: string): SolutionPayload {
    return {
      solution: {
        code: rawText,
        thoughts: [
          "Returned a direct response because structured JSON parsing failed.",
          "You can still use this result as the final answer or iterate with debug screenshots."
        ],
        time_complexity: "N/A",
        space_complexity: "N/A"
      }
    }
  }

  private buildFallbackDebug(currentCode: string, rawText: string): DebugPayload {
    return {
      solution: {
        old_code: currentCode,
        new_code: rawText,
        thoughts: ["Generated a revised answer from debug screenshots."],
        time_complexity: "N/A",
        space_complexity: "N/A"
      }
    }
  }

  private normalizeSolutionPayload(parsed: any, rawText: string): SolutionPayload {
    if (!parsed || typeof parsed !== "object") {
      return this.buildFallbackSolution(rawText)
    }

    const solution = parsed.solution && typeof parsed.solution === "object" ? parsed.solution : null
    if (!solution) {
      return this.buildFallbackSolution(rawText)
    }

    const thoughts = Array.isArray(solution.thoughts)
      ? solution.thoughts.filter((item: unknown) => typeof item === "string")
      : []

    return {
      solution: {
        code: typeof solution.code === "string" ? solution.code : rawText,
        thoughts:
          thoughts.length > 0
            ? thoughts
            : ["Generated a response from the current screenshot context."],
        time_complexity:
          typeof solution.time_complexity === "string"
            ? solution.time_complexity
            : "N/A",
        space_complexity:
          typeof solution.space_complexity === "string"
            ? solution.space_complexity
            : "N/A"
      }
    }
  }

  private normalizeDebugPayload(
    parsed: any,
    currentCode: string,
    rawText: string
  ): DebugPayload {
    if (!parsed || typeof parsed !== "object") {
      return this.buildFallbackDebug(currentCode, rawText)
    }

    const solution = parsed.solution && typeof parsed.solution === "object" ? parsed.solution : null
    if (!solution) {
      return this.buildFallbackDebug(currentCode, rawText)
    }

    const thoughts = Array.isArray(solution.thoughts)
      ? solution.thoughts.filter((item: unknown) => typeof item === "string")
      : []

    return {
      solution: {
        old_code: typeof solution.old_code === "string" ? solution.old_code : currentCode,
        new_code: typeof solution.new_code === "string" ? solution.new_code : rawText,
        thoughts:
          thoughts.length > 0 ? thoughts : ["Applied fixes based on debug evidence."],
        time_complexity:
          typeof solution.time_complexity === "string"
            ? solution.time_complexity
            : "N/A",
        space_complexity:
          typeof solution.space_complexity === "string"
            ? solution.space_complexity
            : "N/A"
      }
    }
  }

  private async checkOllamaAvailable(): Promise<boolean> {
    try {
      const response = await fetch(`${this.ollamaUrl}/api/tags`)
      return response.ok
    } catch {
      return false
    }
  }

  private async initializeOllamaModel(): Promise<void> {
    try {
      const availableModels = await this.getOllamaModels()
      if (availableModels.length === 0) {
        console.warn("[LLMHelper] No Ollama models found")
        return
      }

      if (!availableModels.includes(this.ollamaModel)) {
        this.ollamaModel = availableModels[0]
      }

      await this.callOllama("Hello")
      console.log(`[LLMHelper] Initialized with model: ${this.ollamaModel}`)
    } catch (error: any) {
      console.error(`[LLMHelper] Failed to initialize Ollama model: ${error.message}`)
    }
  }

  public async extractProblemFromImages(imagePaths: string[]) {
    const encodedImages = await Promise.all(imagePaths.map((img) => this.encodeImageForModel(img)))

    const prompt = `${this.systemPrompt}\n\nAnalyze these screenshots and return JSON only:\n{
  "problem_statement": "Summarize what the user needs.",
  "context": "Important context from the screenshots.",
  "suggested_responses": ["Action 1", "Action 2"],
  "reasoning": "Why those responses are appropriate."
}`

    const raw = await this.generateText(prompt, {
      geminiParts: encodedImages.map((image) => image.geminiPart),
      ollamaImages: encodedImages.map((image) => image.base64)
    })

    return this.parseJson<any>(raw)
  }

  public async generateSolution(problemInfo: any): Promise<SolutionPayload> {
    const prompt = `${this.systemPrompt}\n\nGiven this context:\n${JSON.stringify(
      problemInfo,
      null,
      2
    )}\n\nReturn JSON only in this exact shape:\n{
  "solution": {
    "code": "Final answer text.",
    "thoughts": ["Reasoning step 1", "Reasoning step 2"],
    "time_complexity": "If coding, otherwise N/A",
    "space_complexity": "If coding, otherwise N/A"
  }
}`

    const raw = await this.generateText(prompt)

    try {
      const parsed = this.parseJson<any>(raw)
      return this.normalizeSolutionPayload(parsed, raw)
    } catch {
      return this.buildFallbackSolution(raw)
    }
  }

  public async debugSolutionWithImages(
    problemInfo: any,
    currentCode: string,
    debugImagePaths: string[]
  ): Promise<DebugPayload> {
    const encodedImages = await Promise.all(
      debugImagePaths.map((img) => this.encodeImageForModel(img))
    )

    const prompt = `${this.systemPrompt}\n\nYou are revising an answer using debug screenshots.\nProblem context:\n${JSON.stringify(
      problemInfo,
      null,
      2
    )}\n\nCurrent answer:\n${currentCode}\n\nReturn JSON only in this exact shape:\n{
  "solution": {
    "old_code": "Previous answer",
    "new_code": "Improved answer",
    "thoughts": ["What changed and why"],
    "time_complexity": "If coding, otherwise N/A",
    "space_complexity": "If coding, otherwise N/A"
  }
}`

    const raw = await this.generateText(prompt, {
      geminiParts: encodedImages.map((image) => image.geminiPart),
      ollamaImages: encodedImages.map((image) => image.base64)
    })

    try {
      const parsed = this.parseJson<any>(raw)
      return this.normalizeDebugPayload(parsed, currentCode, raw)
    } catch {
      return this.buildFallbackDebug(currentCode, raw)
    }
  }

  public async analyzeAudioFile(audioPath: string) {
    if (this.useOllama) {
      throw new Error(
        "Audio analysis is only available with Gemini in this build. Switch provider in settings."
      )
    }

    const audioData = await fs.promises.readFile(audioPath)
    const ext = path.extname(audioPath).toLowerCase()
    const mimeType = ext === ".wav" ? "audio/wav" : "audio/mpeg"

    if (this.useOpenAI) {
      const transcript = await this.transcribeWithOpenAI(
        audioData,
        mimeType,
        path.basename(audioPath) || "audio-input.mp3"
      )
      const text = await this.generateText(
        `${this.systemPrompt}\n\nSummarize this transcript concisely and suggest next actions:\n${transcript}`
      )
      return { text, timestamp: Date.now() }
    }

    const audioPart = {
      inlineData: {
        data: audioData.toString("base64"),
        mimeType
      }
    }

    const prompt = `${this.systemPrompt}\n\nSummarize this audio in a concise way and suggest next actions.`
    const text = await this.callGemini(prompt, [audioPart])
    return { text, timestamp: Date.now() }
  }

  public async analyzeAudioFromBase64(data: string, mimeType: string) {
    if (this.useOllama) {
      throw new Error(
        "Audio analysis is only available with Gemini in this build. Switch provider in settings."
      )
    }

    if (this.useOpenAI) {
      const audioBuffer = Buffer.from(data, "base64")
      const normalizedMime = mimeType || "audio/mpeg"
      const ext =
        normalizedMime.includes("wav") ? "wav" : normalizedMime.includes("webm") ? "webm" : "mp3"
      const transcript = await this.transcribeWithOpenAI(
        audioBuffer,
        normalizedMime,
        `audio-input.${ext}`
      )
      const text = await this.generateText(
        `${this.systemPrompt}\n\nSummarize this transcript concisely and suggest next actions:\n${transcript}`
      )
      return { text, timestamp: Date.now() }
    }

    const audioPart = {
      inlineData: {
        data,
        mimeType
      }
    }

    const prompt = `${this.systemPrompt}\n\nSummarize this audio in a concise way and suggest next actions.`
    const text = await this.callGemini(prompt, [audioPart])
    return { text, timestamp: Date.now() }
  }

  public async analyzeImageFile(imagePath: string) {
    const encoded = await this.encodeImageForModel(imagePath)

    const prompt = `${this.systemPrompt}\n\nDescribe this image briefly and suggest immediate next actions.`

    const text = await this.generateText(prompt, {
      geminiParts: [encoded.geminiPart],
      ollamaImages: [encoded.base64]
    })

    return { text, timestamp: Date.now() }
  }

  public async chatWithGemini(
    message: string,
    imagePaths: string[] = [],
    history: ChatHistoryEntry[] = [],
    imageDataUrls: string[] = []
  ): Promise<string> {
    const prompt = this.buildChatPrompt(message, history)

    if (imagePaths.length === 0 && imageDataUrls.length === 0) {
      return this.generateText(prompt)
    }

    try {
      const encodedFromPaths = await Promise.all(
        imagePaths.map((imagePath) => this.encodeImageForModel(imagePath))
      )
      const encodedFromDataUrls = await Promise.all(
        imageDataUrls.map((dataUrl) => this.encodeDataUrlForModel(dataUrl))
      )
      const encodedImages = [...encodedFromPaths, ...encodedFromDataUrls]
      const visionPrompt = `${prompt}\n\nUse the attached live screen context while answering.`

      return this.generateText(visionPrompt, {
        geminiParts: encodedImages.map((image) => image.geminiPart),
        ollamaImages: encodedImages.map((image) => image.base64),
        openaiImages: encodedImages.map((image) => image.base64)
      })
    } catch (error) {
      // Fallback to text-only answer if image context fails to load.
      return this.generateText(prompt)
    }
  }

  public async chat(message: string): Promise<string> {
    return this.chatWithGemini(message)
  }

  public async suggestActionsFromScreen(
    imagePaths: string[] = [],
    history: ChatHistoryEntry[] = [],
    imageDataUrls: string[] = []
  ): Promise<ProactiveSuggestionsPayload> {
    if (imagePaths.length === 0 && imageDataUrls.length === 0) {
      return this.buildFallbackProactiveSuggestions()
    }

    const prompt = this.buildProactiveSuggestionsPrompt(history)

    try {
      const encodedFromPaths = await Promise.all(
        imagePaths.map((imagePath) => this.encodeImageForModel(imagePath))
      )
      const encodedFromDataUrls = await Promise.all(
        imageDataUrls.map((dataUrl) => this.encodeDataUrlForModel(dataUrl))
      )
      const encodedImages = [...encodedFromPaths, ...encodedFromDataUrls]

      const raw = await this.generateText(prompt, {
        geminiParts: encodedImages.map((image) => image.geminiPart),
        ollamaImages: encodedImages.map((image) => image.base64),
        openaiImages: encodedImages.map((image) => image.base64)
      })

      try {
        const parsed = this.parseJson<any>(raw)
        return this.normalizeProactiveSuggestions(parsed)
      } catch {
        return this.buildFallbackProactiveSuggestions()
      }
    } catch {
      return this.buildFallbackProactiveSuggestions()
    }
  }

  public isUsingOllama(): boolean {
    return this.useOllama
  }

  public isUsingOpenAI(): boolean {
    return this.useOpenAI
  }

  public async getOllamaModels(): Promise<string[]> {
    try {
      const response = await fetch(`${this.ollamaUrl}/api/tags`)
      if (!response.ok) {
        throw new Error(`Failed to fetch models (${response.status})`)
      }

      const data: OllamaTagsResponse = await response.json()
      return data.models?.map((model) => model.name) || []
    } catch (error) {
      console.error("[LLMHelper] Error fetching Ollama models:", error)
      return []
    }
  }

  public getCurrentProvider(): "ollama" | "gemini" | "openai" {
    if (this.useOllama) {
      return "ollama"
    }
    if (this.useOpenAI) {
      return "openai"
    }
    return "gemini"
  }

  public getCurrentModel(): string {
    if (this.useOllama) {
      return this.ollamaModel
    }
    if (this.useOpenAI) {
      return this.openaiModel
    }
    return "gemini-2.0-flash"
  }

  public async switchToOllama(model?: string, url?: string): Promise<void> {
    this.useOllama = true
    this.useOpenAI = false

    if (url) {
      this.ollamaUrl = url
    }

    if (model) {
      this.ollamaModel = model
    } else {
      await this.initializeOllamaModel()
    }

    await this.callOllama("Hello")
  }

  public async switchToGemini(apiKey?: string): Promise<void> {
    if (apiKey) {
      this.initializeGemini(apiKey)
    }

    if (!this.model) {
      throw new Error("No Gemini API key provided and no existing model instance")
    }

    this.useOllama = false
    this.useOpenAI = false
  }

  public async switchToOpenAI(apiKey?: string, model?: string): Promise<void> {
    if (apiKey) {
      this.setOpenAIConfig(apiKey, model)
    } else if (model) {
      this.openaiModel = model
    }

    if (!this.openaiApiKey) {
      throw new Error("No OpenAI API key provided and no existing OpenAI key in memory")
    }

    this.useOllama = false
    this.useOpenAI = true
    await this.callOpenAI("Hello")
  }

  public async testConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      if (this.useOllama) {
        const available = await this.checkOllamaAvailable()
        if (!available) {
          return { success: false, error: `Ollama not available at ${this.ollamaUrl}` }
        }

        await this.callOllama("Hello")
        return { success: true }
      }

      if (this.useOpenAI) {
        await this.callOpenAI("Hello")
        return { success: true }
      }

      if (!this.model) {
        return { success: false, error: "No Gemini model configured" }
      }

      const text = await this.callGemini("Hello")
      if (!text) {
        return { success: false, error: "Empty response from Gemini" }
      }

      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  }
}
