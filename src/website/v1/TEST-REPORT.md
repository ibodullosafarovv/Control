# V16 verification
- Static audit: 295 local link and asset references in each edition, zero missing.
- Chromium DOM harness: all eleven pages rendered at desktop width. Landing rendered at 1440, 390, and 320px. Standalone workspace: all five tabs switched at those widths; a 320px nav overflow was found, fixed, and retested. All tested landing and workspace screens fit horizontally.
- The download script's base URL requires an external script URL; inlining it into about:blank for the DOM harness caused a URL exception. Real HTTP download configuration behavior is unverified; no actual release URLs supplied.
- Browser policy blocks file and HTTP navigation here. DOM harness inlined local scripts and styles; normal routing, external font assets, Lenis, Three.js modules and full transfer choreography regression remain unverified.
- Production Vite build not run. Legal content import is intentionally required first. Do not deploy preview legal placeholders.

## V17 — pinned, scroll-driven scenes

- Five native sticky scroll stages, each with a viewport-relative scroll runway, custom SVG backdrop, progressive spotlight and per-chapter scroll progress. Desktop pinning activates at 1000px width and 640px height; smaller screens and reduced motion use natural flow. Taller views scroll normally after their hold.
- Chapter anchors and actual DOM task/calendar/dock transfers use the new track geometry. Original React components, standalone workspace, pages, and legal migration guard retained.
- Chromium tests using an inline local-file harness: all five sections held at the same viewport position while progress changed; active navigation tracked chapters; Tasks→Planner, Planner→Focus and Focus departure flight layers appeared; heatmap recorded and marked arrival; adding an unscheduled task did not break the transfer. Mobile 390px and 320px fit the page, reduced motion disabled pinning. No page errors observed in completed tests.
- Browser network and file navigation were blocked in this environment. The harness inlined local CSS and classic JS; it did not run the remote Lenis CDN, native Three.js module, external fonts, or verify actual page-to-page HTTP navigation. No npm production build was run. Existing legal placeholders and release configuration still require attention before deployment.

## V26
Static source checks and isolated Chromium cursor regression passed; see `V26-IMPLEMENTATION.md` for scope and limitations.

## V27
Static checks and isolated Chromium manual cursor and automatic walkthrough regression tests passed on the initial V27 implementation. Final camera framing and HUD positioning refinements were syntax-checked only; see V27-IMPLEMENTATION.md for precise scope. Production build and full-site browser testing remain unverified.

## V28
Changed JavaScript syntax checks passed. Final camera regression and sustained 60+ FPS measurement are outstanding; see V28-IMPLEMENTATION.md. This source archive is not a production build.

## V29
Static checks and isolated Chromium manual cursor/flight regression passed. Full autoplay camera regression timed out; production and measured FPS remain unverified. See V29-IMPLEMENTATION.md.
