# V25 — Rounded arrow and cinematic pacing

Based on V24. Website layout, typography, components, task identities, timer length and Easter egg are unchanged. No new dependencies.

- Original rounded black SVG arrow with a white outline for contrast in both themes. The tip is the cursor hotspot. The three short click rays are inspired by the supplied reference and appear only at a committed visible click; no stock image is embedded.
- Local cursor reaches now take 650–1700 ms (formerly 180–620 ms), depending on distance and gesture. Minimum-jerk timing, a broad arc and a secondary corrective curve vary the motion. The pointer leans in the direction of travel and gently settles upright around the fixed tip; the target coordinate is independent of rotation. Pauses and presses are longer. The cursor does not shake randomly or spin.
- Scroll-driven carriage retains its direct response to scrolling, with broader curving paths and direction-sensitive lean. Planner spreading and Focus/Stats docking have been slowed. The existing accelerated 7.6-second timer remains unchanged.
- Clicks still commit on release, with feedback anchored to the exact target; drops do not emit click effects. Fast scroll retains the existing settle-to-next-scene behavior, so no new waiting requirement is introduced.

## Verification

- `NODE_PATH=$(npm root -g) npm run test:static`: passed, 50 TS/TSX syntax checks and JavaScript syntax/source invariants.
- `CHROMIUM_PATH=/usr/bin/chromium python scripts/test-cursor.py`: passed. The isolated Chromium fixture sampled directional lean (approximately -11.7 to +13 degrees), verified one cursor, click coordinates within one CSS pixel for all priority changes and Start Focus, no false heatmap click, full workflow and rapid skip.
- Inspected a screenshot of the rounded arrow and click rays in the browser fixture. The production React/Vite site and Safari were not visually tested in this revision. Subjective motion quality on the full site still needs local review. No deployment made.
