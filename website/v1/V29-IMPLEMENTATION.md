# V29 — Restrained product-demo cursor

Local interaction and section transportation now use separate motion profiles. Within Tasks, Planner, Focus and Stats, the arrow keeps its standard orientation, even when moving to a lower UI control. Local movement uses a small single arc (at most 24 CSS px), a gently front-loaded quintic ease, and distance-based 620–1550 ms travel. The exaggerated anticipation, diving acceleration, oscillating corrections and direction-facing local rotation are removed. Existing press/release timing and click alignment are preserved.

Only between-section flights may rotate downward. Flight rotation follows the descending component of travel and settles back toward neutral on approach; horizontal/upward segments do not spin. The camera and cursor still share the V28 animation-frame loop, and the 15-minute guided session and optional walkthrough are unchanged. The Claude product-video reference was interpreted as a restrained screen-recording aesthetic, rather than matching a particular film frame by frame.

## Verification
- Node syntax and all 50 TypeScript/TSX parsing checks passed, as did guided-duration and source invariants.
- Isolated Chromium manual-flow fixture passed: neutral local orientation (0° throughout Tasks), downward-facing between-section flight (sampled rotation as low as -160.45°), reverse-scroll position continuity, all priority and Start Focus click coordinates within one CSS pixel, 7.6-second playback and exactly 15 minutes recorded, and fast navigation.
- Updated the autoplay regression to check neutral settled local angles separately from section dives. The full autoplay camera test did not finish within the available execution window. Full-site visual testing, production build, Safari, and real-device FPS measurements remain unverified. No FPS guarantee.

No change to existing layout, theme, product components, legal pages or release settings.
