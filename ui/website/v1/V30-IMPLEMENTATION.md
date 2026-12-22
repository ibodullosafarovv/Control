# V30 — Optional walkthrough
- Primary Watch button explicitly starts the existing automatic tour. Ordinary scrolling never starts the animated cursor.
- Secondary Skip goes to the download page until a real installer URL is configured. Set `downloadUrl` in `public/assets/release.json` to an HTTPS installer URL to make both download buttons direct links.
- During playback, ordinary page controls are inert and scroll, touch, click and keyboard navigation are suppressed. The fixed Stop button remains available and keyboard-operable. Natural completion and internal errors still end playback.
- Stop cancels pending animation work and hides the animated cursor; scrolling and page interaction are restored.
- JavaScript syntax checked; full browser regression run did not finish within the execution window.
