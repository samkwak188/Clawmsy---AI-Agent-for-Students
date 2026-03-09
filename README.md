# Clawmsy

Real-time desktop assistant overlay with live screen context, multimodal AI chat, screenshot analysis, and best-effort meeting capture protection.

## How It Works

### 1) Overlay Window Runtime
The app runs as a frameless, transparent, always-on-top Electron window.  
It stays interactive, draggable, and resizable while remaining lightweight for quick toggling during active workflows.

### 2) Live Vision Pipeline (Real-Time Screen Context)
Live Vision continuously captures screen frames in the main process and emits updates to the renderer via IPC.

Flow:
1. Capture frame buffer on interval (default ~2.5s).
2. Store frame atomically in app data (`live_vision_frames`).
3. Publish both:
   - file path (for file-based model ingestion),
   - base64 preview data URL (fallback when path is unavailable).
4. Renderer keeps latest frame state and passes it into chat requests.

Reliability logic:
- frame directory auto-create,
- atomic temp-write then rename,
- bounded frame retention/pruning,
- in-flight capture lock (no overlap),
- normalized + throttled error reporting,
- macOS screen-recording permission preflight and settings deep-link.

### 3) Chat with Context Memory + Visual Grounding
Chat requests include both textual and visual context:
- latest user message,
- last conversation turns (history window),
- latest live-vision image (path and/or preview fallback).

This gives better continuity for follow-up questions and more precise screen-aware answers.

### 4) Quick Action Buttons (Solve + Explain)
When chat is open, the app exposes two fixed action buttons:
- `Solve`: asks the model to solve whatever is currently visible on screen using live visual context.
- `Explain`: asks the model to explain what is on screen and, when relevant, explain the reasoning behind its previous answer structure.

Both buttons route through the same live-context chat pipeline and preserve conversation history.

### 5) Response Formatting Layer (Readable Output)
Assistant output is rendered with readability-first formatting:
- fenced code blocks parsed and syntax highlighted,
- formula tokens normalized to readable symbols (e.g., `\times -> ×`, `\pi -> π`),
- preserved line breaks and clean message grouping for long responses.

### 6) Screenshot Queue + Instant Analysis
Manual capture can be triggered from the app hotflow.  
Captured images are queued, previewed, removable, and can be analyzed immediately by the active model provider.

### 7) Provider Abstraction (Gemini / OpenAI / Ollama)
A single LLM helper routes calls to the currently selected provider:
- Gemini for cloud multimodal generation,
- OpenAI for multimodal chat + audio transcription,
- Ollama for local/private inference.

Provider switching is runtime-driven through IPC and surfaced in UI settings.

### 8) Meeting Safe Mode (Best-Effort Capture Protection)
Safe Mode toggles capture protection on the overlay window (`setContentProtection`).  
On macOS, this is best-effort due to modern capture stacks (ScreenCaptureKit behavior varies by app/share mode).  
The app exposes status/caveats so users can choose safer sharing workflows (for example, sharing a specific window instead of full desktop).

### 9) UI Direction
Interface styling uses transparent dark glass surfaces (black/gray), preserving screen visibility while keeping chat and controls legible.

## Tech Stack

### Desktop Runtime
- Electron 33
- Node.js (main process services + IPC)
- BrowserWindow APIs (transparent overlay, always-on-top, content protection)

### Frontend
- React 18
- TypeScript 5
- Vite 5
- Tailwind CSS 3
- Radix UI primitives (dialog/toast)
- `react-syntax-highlighter` (code rendering)

### AI + Inference
- Google Gemini SDK (`@google/generative-ai`, `@google/genai`)
- OpenAI Chat Completions + Audio Transcriptions (HTTP API)
- Ollama local API (`/api/generate`, `/api/tags`)

### Vision / Media Processing
- `screenshot-desktop` (capture)
- `sharp` (image normalization/compression)
- `tesseract.js` (OCR capability in stack)

### App Packaging / Build Tooling
- `electron-builder` (macOS/Windows/Linux targets)
- `concurrently`, `wait-on` (dev orchestration)
- `cross-env`, `rimraf`, `tsc`

### Project Structure (High-Level)
- `electron/` main process, window management, IPC, provider + live vision helpers
- `src/` renderer UI, chat, queue, model selector, glass UI styles
- `scripts/` Electron startup helpers for dev/prod modes
