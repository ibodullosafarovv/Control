# V28 — Directional cursor and continuous camera

- Cursor rotation follows its direction of travel, including downward dives, using shortest-arc elapsed-time damping and tip-anchored transforms.
- Walkthrough camera advancement and cursor painting share a requestAnimationFrame loop. Section framing accounts for sticky tracks, and autoplay uses a continuous camera path.
- Per-frame rectangle caching and conditional DOM style updates reduce redundant work. Frame rates depend on browser, hardware and refresh rate; sustained 60+ FPS has not been measured or verified.
- The optional walkthrough, manual scrolling, rounded pointer and 15-minute guided session are retained.

Verification: changed JavaScript files pass Node syntax checks. Earlier Chromium checks covered click alignment and the complete 15-minute workflow, but final camera regression verification did not complete. The included scripts/test-camera-motion.py is an isolated fixture test, not a production-site benchmark. Production Vite build and Safari testing remain unverified. Existing legal-page migration guard and release configuration remain unchanged.
