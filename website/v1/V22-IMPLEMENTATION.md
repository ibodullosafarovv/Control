# V22 implementation report

Applied to the exact supplied V21 source and audit. The visual direction, React Shadow DOM previews, guided tour and independent workspace are retained. The 3D closing sculpture and its runtime dependency are removed; the closing CTA is centered. No live deployment was changed.

## Changes

- Explicit responsive timer input width and root-aware focus checks; click-outside logic uses the composed event path; All Day uses the local root's focused element.
- Six editor/task/planner/note overlays use native top-layer dialogs with a dimmed backdrop, viewport-constrained scrollable content, Escape handling and focus restoration. Notification portal CSS is explicitly imported into the document, so body-mounted notifications receive their styles.
- Sticky sections can scroll their oversized content before holding. Flight endpoints are bounded; inactive copies are cleared and the focus dock is only mounted near the Focus scene, with a fixed-height summary instead of a tall calendar clone. Flight layers scale their captured contents instead of hard clipping nested widths.
- Mobile navigation, mode rail, task action wrapping, strictness labels, hero card overlap, heatmap labels, window backgrounds, theme colors and early theme initialization were adjusted. Site-wide dark brand asset and document theme replace the old late toggle behavior. The closing header changes color only when the logo is over the closing surface.
- Anchor re-alignment after React and font layout; one-minute minimum; initial scheduled blocks have cycle indices. Removing a task removes its planner blocks; new planner task blocks mirror into Tasks; edits, completion state and schedule metadata are synchronized. Completed/review disclosures and planner controls are no longer globally hidden. Mode cards use stable IDs, update their labels and colors, and show the correct allowed/blocked lists. Obsidian sync is explicitly desktop-only. Recorded session bounds are included in planner grid sizing.
- The two TypeScript narrowing cases are rewritten; canvas-confetti declarations are added as a dev dependency. Shadow CSS overrides are maintained in the source and checked-in snapshot. Tailwind CLI rebuild command and explicit theme variant added. Removed unused depth code, scene data and empty toast elements. Updated 404, support link, disabled download nav state, sitemap, font loading and frame protection headers.

## Verification performed

- `NODE_PATH="$(npm root -g)" npm run test:static` passed using the locally installed TypeScript. This parses all 50 TS/TSX files, checks JavaScript syntax, exercises duration bounds and checks selected source invariants. It is not an end-to-end or semantic TypeScript test.
- `npm install` failed because registry.npmjs.org could not resolve (`EAI_AGAIN`); no project dependencies could be installed. Therefore the actual `npm run typecheck`, CSS regeneration, Vite build, Chromium, Firefox and Safari/mobile tests remain unverified. The existing CSS snapshot was updated manually in parallel with its source; regeneration must be checked after installation.
- `node check-legal.mjs` correctly rejects the supplied legal placeholders. No approved legal originals were supplied. The guard is intentionally preserved. `node import-legal.mjs /path/to/privacy.html /path/to/terms.html` imports them verbatim and restores their canonical sitemap URLs. The approved legal pages and their assets must be reviewed before production. A local-only `build:preview` command is available for QA, not deployment.

## Local release checklist

1. `npm install`
2. `npm run test:static && npm run typecheck`
3. `npm run build:preview` and `npm run preview` (local QA only)
4. Test 320/390px mobile, 1280×720 and 1366×768 laptop, desktop; Safari, Firefox, Chromium; both themes and reduced motion. Check all dialogs, notification placement, task creation/deletion/completion, mode rename/allowlist, 1–4 minute focus, anchor links and reverse scrolling through the flight transitions.
5. Import approved legal originals and verify assets and sitemap.
6. `npm run build` and verify the production output before deployment.
