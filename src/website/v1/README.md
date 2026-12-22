# Control website — V28

## Development
Node 22+; `npm install`, then `npm run dev`. The landing tour uses the original Control React view components, shared demo state, and the continuous-cursor choreography. See `V23-IMPLEMENTATION.md` for changes and verification limits. V22 retains the colored, overlapping chapter sheets and fixes sticky stage positioning, cross-browser interactions and responsive layouts. The standalone `/workspace/` uses the same four components and shared state in a tabbed UI, independently of the guided tour.

## Routes
`/`, `/workspace/`, `/features/`, `/integrations/`, `/guide/`, `/support/`, `/about/`, `/download/`, `/changelog/`, `/privacy/`, `/terms/`. Privacy and terms are served through directory routes with extensionless aliases. The existing live site's visible navigation was inspected; no sitemap was accessible, so unlinked routes could not be inventoried. Changelog and support content are adapted from the published pages. The portfolio remains an external link.

## Terminal installer

`https://control.ibodullo.dev/install.sh` is served from `public/install.sh` (Vite copies `public/` to the `dist/` root; `_headers` sets `text/x-shellscript` and `must-revalidate`). It fetches the latest stable release from `ibodullosafarovv/Control`, verifies the `Control-arm64.dmg` SHA-256 digest from the release asset metadata, mounts the image read-only, verifies the bundle ID, signature and Gatekeeper assessment, asks for explicit consent, installs into `/Applications` or `~/Applications` without sudo, cleans up on success and failure, and offers to launch Control. The download page's Terminal Install tile (with its Copy button) carries the one-command install.

Tests: from the repository root run `bash scripts/installer/test-install.sh` (also `npm run test:installer`); website invariants run through `npm run test:static`. Deploy with `npm run build` then `wrangler pages deploy dist --project-name control-site --branch control-site` (the production branch of the `control-site` Pages project).

Deployment note (Dec 2026): production was updated from commit `9973b73` (the then-live build) plus this installer and Terminal Install tile, so the live homepage did not change. This tree contains the identical `install.sh`, headers, styles and copy script, so deploying this tree later keeps `/install.sh` intact.

## Required before production
Privacy and terms contain explicit migration placeholders, not new legal policies. The privacy page was retrievable as indexed text, but original HTML was not accessible from the build container. The indexed terms page shows MIT, potentially stale and inconsistent with the intended proprietary license. Obtain the currently approved HTML documents from your original website source. `node import-legal.mjs /path/to/privacy.html /path/to/terms.html` copies them verbatim; check their relative styles, scripts, image links, and navigation and copy any necessary assets. A prebuild guard prevents publishing the placeholders with `npm run build`. Confirm the approved license and policy rather than generating replacements. Keep the existing live legal routes functional throughout deployment.

Edit `public/assets/release.json`: set `downloadUrl` to the verified HTTPS installer URL and `version` to its version string. While `downloadUrl` is `null` (or invalid, non-HTTPS, or the file can't be loaded) the site honestly shows "Coming soon". Confirm the support mailbox. `npm run build` then `npm run preview`; deploy `dist/` to Cloudflare Pages. No changes to the current live deployment were made. The website demo uses in-memory sample data, with no account connections or actual blocking. Theme preference is stored locally.

## Assembled preview
Extract the preview ZIP and run `python3 -m http.server 8080` in its root. Open http://localhost:8080/. This uses the existing React 18 compatibility bundle; the source uses the original npm dependencies. The V22 source removes the Three.js sculpture. A successful preview is not a production build certification.

V17: Scroll-driven chapters live in assets/scene.css and assets/scene.js (public/assets in source). Native sticky stages have a bounded runway, chapter-specific vector backgrounds, scroll progress and reduced-motion/mobile fallback. See TEST-REPORT.md.


## V22 CSS and validation
`npm run css:build` regenerates the checked-in Shadow DOM CSS from `src/demo.css`. `npm run build:preview` builds a local preview without the production legal guard; do not deploy it. `npm run build` requires approved legal pages. `npm run test:static` checks source invariants and syntax. See `V22-IMPLEMENTATION.md` for limitations.

### V25 cursor regression test

See `V25-IMPLEMENTATION.md`. With Python Playwright installed and Chromium available, run `CHROMIUM_PATH=/path/to/chromium python scripts/test-cursor.py` to check target coordinates and action timing in the isolated browser fixture.

### V26 downward dive and 15-minute guided session

See `V26-IMPLEMENTATION.md`. The original manual workspace defaults are unchanged.

### V27 optional walkthrough
The hero and closing section offer Watch walkthrough / Replay walkthrough. Playback uses the existing demo engine, automatically advances after each scene, and stops on visitor input. Replaying deliberately resets only the in-memory landing-page demo. Run `CHROMIUM_PATH=/path/to/chromium python scripts/test-walkthrough.py` for isolated Chromium regression coverage. See `V27-IMPLEMENTATION.md`.

### V28 continuous camera and directional cursor
The walkthrough camera and cursor share an animation-frame loop, with direction-facing cursor rotation and cached geometry. See `V28-IMPLEMENTATION.md` for verification limits.

### V29 restrained local cursor
Local actions use a fixed neutral arrow and small arcs. Downward rotation is reserved for inter-section flights. See `V29-IMPLEMENTATION.md` for test results.
