# V21 stability patch
Baseline: V20 source archive. Locations below refer to V20 unless specified.

| Issue | Source location | Patch / limitation |
|---|---|---|
| Timer click-through | src/demo.tsx:44–45; src/demo.css:30 (also compiled.css); public/assets/choreography.js:63–69 | Inert launcher while running, opaque isolated overlay, completion guard, cancel flights on session changes, bound geometry. Exact reported click target not reproduced. |
| Wheel jitter | src/tour.js:6; public/assets/choreography.js:9–14 | Lenis lerp and nested-control exclusions; cached roller row height. |
| Planner validation | src/demo.tsx:43; src/components/PlannerView.tsx:2163–2170, 2280–2290, 2576–2580 | Typed normalization at persistence boundary, five-minute minimum free duration, reject invalid/all-day blocks, remove all-day UI and full-day toggle. |
| Transition overlap | public/assets/choreography.js:63–66 | Clip flight, hide endpoints with visibility, bound dimensions and translate. Visual overlap not browser-tested. |
| Frame drops | src/demo.tsx:32,45; public/assets/choreography.js:9,63 | Local timer state, one-second ticks, cached row height, composited translation. Width/height interpolation remains; no FPS measurement. |
| Mode shift/check | public/assets/tour.css:361–362 | Minimum panel and rule-list heights, remove mode button pseudo-element. Exact stray checkmark not reproduced; not confirmed fixed. |
| Browser differences | src/compiled.css; public/assets/tour.css | Isolation, sizing and clipping adjustments. No native browser comparison. |
| Demo/download | index.html:3 and supporting index pages; public/assets/release.js:1 | Remove demo links, disable download CTAs and release actions. Workspace route retained. |

Verification: 7 validation assertions passed; standalone validation module typechecked; modified TSX syntax transpilation and JS syntax checks passed. Full npm install failed with EAI_AGAIN (registry DNS). Full tsc fails due to missing dependencies; additional errors may remain. npm run build stops at existing approved-legal-content guard. Do not deploy as certified. No Safari/Vivaldi runtime testing performed.
