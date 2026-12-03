# V24 — Cursor polish

Based on V23. No page-layout, typography, navigation, section or component redesign; the four-scene story and Easter egg remain intact.

- Replaced the sharp arrow with a 20px translucent rounded pointer with a centered hotspot, subtle depth and softer press feedback. The ripple is independently positioned at the release location rather than attached to the moving cursor.
- Replaced fixed straight-line motion with distance-sensitive durations, minimum-jerk acceleration/deceleration and restrained curved reaches. Added short, varied pauses; the cursor moves to its idle position rather than teleporting. The completed Focus session is picked up from the rendered timer, not a guessed coordinate.
- Unified target approach, dwell, press, release and state commit. Selectors use actual element bounds; priority-menu placement is updated before targeting options, including flipping/clamping near viewport edges. Task selection targets titles, not completion checkboxes. If a target is offscreen the story can resolve without inventing an on-screen click. Cancellation clears pressed marks and click effects.
- The Focus task docks visually before it is loaded. Stats receives the session through a drop; neither drop produces a fake click. Focus timing starts on the same state commit as Start Focus. The React demo bridge remains intentional: these are guided scripted actions, not native pointer events dispatched into live app controls.

## Verification

- `NODE_PATH=$(npm root -g) npm run test:static`: passed (50 TS/TSX syntax checks, JavaScript syntax and existing invariants).
- `CHROMIUM_PATH=/usr/bin/chromium python scripts/test-cursor.py`: passed using Chromium and Python Playwright. The isolated fixture exercises the actual production choreography script/CSS with representative shadow-DOM controls and a simulated synchronous state bridge. It asserts that each priority choice and Start Focus commit occur with the cursor and ripple centered within one CSS pixel of the target; the recorded session does not emit a click; and a rapid skip resolves to Stats. This fixture does not test the full production React/Vite site or visually establish real-world motion quality.
- Original dependency installation and full Vite/Safari verification remain unverified. No deployment was made. Existing release/legal guards are preserved.
