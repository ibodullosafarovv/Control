---
name: verify-control
description: Verify Control Electron task entry, local persistence and Stats keyboard behavior on disposable profiles after renderer or store changes.
---

## Launch

From the repo root run `npm run build` after installing locked dependencies. Use an existing Playwright installation with Electron support via NODE_PATH or install it outside the checkout. Run `node scripts/performance/desktop.cjs 0 100 > /tmp/control-proof.jsonl`. The script launches the built main and renderer with a fresh seeded data directory and Chromium profile per size. It waits for Tasks navigation and a usable composer. Keep CONTROL_UI_TEST_MODE and CONTROL_DATA_DIR together. No accounts or live blocking. Run trials serially.

## Doctor

Run `node -p "require.resolve('playwright')"` and `test -s dist-electron/services/electron/main.js && test -s dist/index.html`. Use a fresh build. Never attach to an existing Control window.

## Drive

Read [the map](features/README.md). The script drives Tasks, submits a title, checks storage, then exercises Stats for sizes up to 100. Add 5000 for a typing stress run. Use the same sequence on each revision.

## Evidence

Require exit 0 and one JSON line per profile with persisted true and changed false. The latter compares data.json inode before and after typing. Read stderr for failing actions. Record commit, platform and Playwright version. Timing excludes the Enter save. No external delivery or integration checks.

## Cleanup

The script closes each launched app and removes its temporary profile in finally. Check `wc -l /tmp/control-proof.jsonl` after exit. Keep the evidence. Never terminate unrelated instances. Update the map and repeat affected journeys when selectors or data contracts change.
