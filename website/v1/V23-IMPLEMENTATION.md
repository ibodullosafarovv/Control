# V23 — Continuous cursor choreography

## Changes

- Kept V22's chapter sheets, original React interface components, theme, typography, hero, mode roller, navigation and closing section. Removed the Notes tour chapter, hero card, quick-note form, tab, standalone workspace panel and feature/guide entries. No three-dimensional scene or new animation dependency was added.
- The guided tour starts with no task rows and no Planner blocks. The standalone workspace remains independently interactive with its original sample data (minus Notes).
- The three sample tasks use stable IDs (`t1`, `t2`, `t3`) across Tasks, Planner, Focus and Stats. The same persistent overlay objects represent them in transit. The actual application-like data is updated through a synchronous React bridge rather than duplicated in a separate fake UI.
- Tasks type in the existing composer, receive individual priorities through a cursor-operated visual selector, and are selected. Scroll progress gathers and transports them; the calendar arrival spreads the same payload nodes into actual block rectangles. The selected high-priority task is then carried to Focus.
- The 50-minute session is compressed into about 7.6 seconds of autonomous playback, starting gradually and accelerating. It is recorded into today's real demo heatmap only after the session payload reaches Stats. The session has a stable record ID and cannot be inserted twice by revisiting the section.
- Today's populated heatmap cell opens the hidden full-screen in-document page. The browser history entry, return button and Escape handle the transition; existing React state and scroll position are preserved. No secret content beyond the specified placeholder has been invented.
- Forward skips resolve missed stages immediately, reverse scrolling retains committed data, and in-progress flights are derived from viewport position. Reduced-motion visitors get instant coherent scene states. Real interaction with the demo takes precedence over scripted choreography so automation cannot overwrite manual edits. No autoplay audio was added. The mode roller releases wheel scrolling at its boundaries.

## Verification performed

`NODE_PATH=$(npm root -g) npm run test:static` passed with 50 TypeScript/TSX syntax checks, JavaScript syntax checks and release/source invariants. Added checks for the removed Notes route references and new story wiring.

The environment could not resolve registry.npmjs.org (`EAI_AGAIN`), so installing the original dependencies, the full Vite build, and full TypeScript typechecking were not possible. To test the interface rather than stop at static analysis, the source was transpiled into a temporary offline Chromium harness using React 18.2 already installed in the environment, the checked-in compiled CSS, the actual React source components, and compatibility substitutes for Lenis, icons, date-fns and confetti. External font loading was omitted. The harness is not included or used in production.

Browser checks in the compatibility harness:

- 1440×900 desktop: empty initial Tasks and Planner, three real tasks with high/medium/low priorities, three scheduled cards, live and completed Focus timer, 50-minute Stats record, hidden page opens, return restores progress; no uncaught page errors.
- Fast direct jump to Stats and reverse/return navigation: completed states resolved, one populated secret cell, no duplicate record or page errors.
- 390×844 mobile: direct jump to the heatmap, secret discovery and return, reverse navigation and no horizontal document overflow; no page errors.
- Reduced motion: skipped local animations, coherent final state and secret page; no page errors.

Desktop scene screenshots and mobile Stats screenshot were inspected. Based on them, carried cards were widened and their gathering/placement refined; the mobile cursor is kept below the header. Safari/Vivaldi and the exact npm dependency versions remain unverified. The existing legal prebuild guard and unavailable-download state are deliberately unchanged. No live deployment was made.

## Run locally

```sh
npm install
npm run dev
```

For a local production-style preview, `npm run build:preview` then `npm run preview`. `npm run build` intentionally retains the original legal-document guard; do not deploy the placeholder privacy/terms pages or the offline preview harness. The source archive includes the existing release configuration and legal migration notices.
