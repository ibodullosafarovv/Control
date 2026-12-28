# Desktop smoke-test checklist

Use a test workspace and non-sensitive example tasks. Record the exact commit, operating system, architecture, and whether the app was installed or run from source.

## Startup and data

- [ ] Application launches and workspace navigation works.
- [ ] A test task can be created, edited and completed.
- [ ] Local state remains consistent after closing and reopening the app.

## Planner and focus

- [ ] A task can be placed on the Planner and started in Focus.
- [ ] A calendar event remains an event, not an executable task.
- [ ] Moving a block preserves its duration; events can be resized and task blocks cannot.
- [ ] Changing a task's time resizes its upcoming Planner blocks, and Focus shows the same time.
- [ ] Timer controls respond, including after switching workspaces.
- [ ] A completed session appears in history.

## Integrations and recovery

- [ ] Optional integrations can be left disconnected without preventing core work.
- [ ] Google sync is exercised only with a dedicated test account and test data.
- [ ] Obsidian templates are previewed before application.
- [ ] A test backup is created and inspected without touching real user data.

Report unsuccessful or skipped checks explicitly. For system-level restriction behavior and release verification, follow the existing [blocking](blocking.md) and [macOS release](macos-release.md) guides. This checklist does not replace those procedures.
