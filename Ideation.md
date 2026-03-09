# Market-Ready Ideation

## Objective
Define the most practical, scalable, and market-ready approach for making an assistant overlay minimally visible during meetings, while staying grounded in platform and app-level capture constraints.

## Executive Summary
The best realistic strategy is a layered approach: use OS-level capture protection where available, enforce a workflow that prefers sharing a single window instead of an entire screen, and ship clear compatibility guardrails with fallbacks. This is implementable and productizable today. A universal guarantee of invisibility under all share modes and all platforms is not currently reliable on modern macOS/Electron stacks.

## Technical Reality
Modern screen-sharing pipelines differ by app, OS version, and capture method. On macOS, Electron’s `setContentProtection(true)` is best-effort and can be bypassed by some ScreenCaptureKit paths. On Windows, `WDA_EXCLUDEFROMCAPTURE` improves outcomes substantially but is not defined by Microsoft as absolute content security. Practically, visibility behavior changes depending on whether the user shares a specific window or the full desktop.

## Best Market-Ready Method
Use a three-part strategy. First, apply native/electron capture-protection APIs and keep them enabled by default. Second, build UX that strongly steers users into “share one window” instead of “share entire screen.” Third, include a live compatibility/safety indicator that detects risky share modes and warns users immediately. This is the highest-confidence path for production quality and reduced support burden.

## Product Architecture Recommendation
Implement a dedicated “Meeting Safety” subsystem. It should track runtime environment (OS, meeting app context when detectable, and share mode confidence), surface a clear safety status, and suggest corrective actions before calls. Pair this with a Presenter Window model: users share a specific clean window while the assistant overlay remains outside that shared surface. Add a fallback high-privacy mode (for example, secondary device workflow) for strict scenarios.

## Implementation Guidance
Keep current core features unchanged and add only protective layers around sharing behavior. Introduce hard warnings when full-screen sharing is detected or likely. Provide onboarding that explains when invisibility is reliable, when it is best-effort, and how to switch to safer sharing modes. This reduces false expectations and improves trust.

## Go-to-Market Considerations
Market the feature as “privacy-optimized” or “best-effort undetectability,” not as guaranteed invisibility. Include a compatibility matrix by OS and conferencing app, and continuously update it from field telemetry and QA runs. This framing is both defensible and less likely to cause product-risk from overpromising.

## Conclusion
The most optimistic and workable solution is not a single technical trick, but a robust system: capture protection + guided share-mode UX + runtime guardrails + fallback privacy path. This combination is implementable now and closest to market-ready reliability.

## Sources
- Electron BrowserWindow docs: https://www.electronjs.org/docs/latest/api/browser-window
- Electron issue on macOS capture behavior: https://github.com/electron/electron/issues/48258
- Microsoft `SetWindowDisplayAffinity`: https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity
- Zoom screen sharing docs: https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0060596
- Zoom “show Zoom windows” docs: https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0059848
- Microsoft Teams screen sharing docs: https://support.microsoft.com/en-gb/office/show-your-screen-during-a-meeting-90c84e5a-b6fe-4ed4-9687-5923d230d3a7
- Cluely Live Insights docs: https://docs.cluely.com/feature/liveinsights
- Cluely Undetectability docs: https://docs.cluely.com/feature/undectability
- Stack Overflow (`WDA_EXCLUDEFROMCAPTURE` behavior): https://stackoverflow.com/questions/70336544/setwindowdisplayaffinity-backcolor-image-transparent
