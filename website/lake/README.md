# Control for Mac

This directory serves control-app.ibodullo.dev independently of the original site. Only `public/` ships. Preview with `python3 -m http.server 4271 --bind 127.0.0.1 --directory public` and publish from this directory with `wrangler deploy`.

The timer runs in one tab. It uses a deadline so throttled background intervals do not extend the session. No session data is sent or saved. The tour uses sample workspace captures from the repository's screenshots directory. Guide, support and policy links go to control.ibodullo.dev.

For a release, verify the public GitHub asset and platform requirements, then update all download links and the release note in index.html together. Never point them at a local ad-hoc build.

Before publishing, check the duration limits, pause, resume, reset, completion, and reduced motion. Open each tour view and enlarge its screenshot. Verify Escape restores focus, check phone and desktop layouts, and confirm the HTTPS download and support links still work. After deployment check the live console and the 404 response.
