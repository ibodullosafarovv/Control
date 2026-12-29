# Verification guide

A green unit-test result is not proof that a signed desktop application works. Record verification at the level actually tested.

## Automated checks

From the repository root:

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run check
```

The full check includes the application build, backend typecheck and analytics build. It does not replace the repository's native package requirement.

## Desktop performance

Run `npm run build` first. Use an external Playwright installation with Electron support, setting `NODE_PATH` to its `node_modules` directory if needed. Each run uses disposable data and a separate browser profile.

```sh
node scripts/performance/desktop.cjs 0 100
node scripts/performance/desktop.cjs --busy 5000 5000 5000
node scripts/performance/desktop.cjs --queued=1000 5000 5000 5000
node scripts/performance/domain.cjs
```

The second command repeats the same workload three times with 200 queued tasks, 500 tasks completed this week and 5,000 sessions. Compare medians on the same machine and build type. The key timings include Playwright input dispatch and exclude saving. Every run checks that typing leaves the store untouched and submitting saves exactly one task. The busy run also checks mode selection, search, reviews, completed tasks, the weekly count and the session archive.

Use `--queued=N` to vary the number of open tasks while keeping 500 completed tasks. The third command exercises a 1,000-task queue. Check that only the opened row mounts its options menu. Compare the same queue sizes across builds.

| Metric | Measurement in milliseconds |
| --- | --- |
| `tasksReadyMs` | Tasks click through clicking the composer input |
| `submitMs` | Enter to visible task |
| `persistedMs` | Enter to observing the saved task on disk, sampled after the task appears and then every 50 ms |
| `statsMs` | Stats click to heatmap creation |
| `plannerMs` | Planner click to the view switcher appearing |
| `zoomCpuMs` | Renderer CPU time across ten zoom steps, with a recorded session visible |

The domain script measures individual calculations in milliseconds per call. Compare `digest-completed-20`, `digest-completed-100` and `digest-completed-500` to check how weekly review time scales with task count.

## Documentation-only verification

Run `npm run docs:test` and `npm run docs:check`. These verify the checker and its maintained link scope, not application runtime behavior. See [documentation checks](documentation-checks.md). The native package gate still applies before merging.

## Native macOS package

On a trusted Apple Silicon Mac with the required build tools, follow the [development guide](development.md) and [macOS release runbook](macos-release.md). Verify the resulting application signature and executable architecture.

Do not publish from verification alone. Release approval and distribution signing are separate gates.

## Record evidence

For each check, record the commit, environment, command, exit status and relevant output. Mark unavailable tests as not run. Use the [desktop smoke-test checklist](desktop-smoke-test.md) for user-facing verification.
