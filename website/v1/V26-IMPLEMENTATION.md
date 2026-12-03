# V26 — Cinematic dive and 15-minute Focus

- Retains V25's rounded arrow and target-anchored click rays. Downward local reaches have a small anticipatory lift, earlier acceleration, a curved descent, and a soft landing. Strong downward gestures are up to 18% shorter than V25; horizontal/upward timing is unchanged. Directional lean is more pronounced, with a damped return to neutral.
- Scroll-driven flights hold their departure after takeoff, bow down through the viewport, and ease onto the next interface. Progress is still entirely determined by scrolling. Reverse scrolling retraces the path and reverses the lean; a stationary cursor relaxes. No new dependencies or required wait times.
- The guided programming task, Planner block (09:00–09:15), hero examples, mode card, Focus launcher, accelerated 15:00-to-00:00 timer, carried session card and recorded 15 minutes agree. The autonomous playback remains 7.6 seconds. Other task durations and the independent manual workspace's original defaults are unchanged.

## Verification

- Static suite: 50 TypeScript/TSX syntax checks, JS syntax, source invariants, guided duration consistency, timer endpoints and monotonicity.
- Chromium fixture: exact click/target alignment, directional lean, first scroll flight's downward path and viewport bounds, reversible path, 15-minute payloads, 7.6-second timer start-to-finish event, Stats deposit and rapid skip.
- The isolated fixture is not the full React/Vite site. Full production build, visual review of the whole landing page and Safari remain unverified. Existing legal/release placeholders and production build guard are unchanged. No deployment.
