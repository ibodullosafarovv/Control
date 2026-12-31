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
- [ ] Starting a task opens the timer over the whole window. Its arrow slides it into a bar below the other pages, and the bar opens it again.
- [ ] Pause, Finished it and Stop respond. The ··· menu has skipping, ±5 minutes, sound, full screen, and the session's tasks and blocking.
- [ ] Guarded holds Finish, Stop and skipping back for 15 seconds; Locked does not allow them.
- [ ] During a session the logo in the Dock fills up (on Windows, the taskbar button shows progress). It is normal again after stopping and after quitting.
- [ ] A completed session appears in history. One under a minute is not saved, and Control says so.
- [ ] Deleting a task, note, mode, folder, planned item or session offers Undo.
- [ ] ⌘Z takes back the last changes one by one and ⇧⌘Z repeats them; in a field with text they only affect the text.
- [ ] A two-finger swipe moves the page and its neighbour with the fingers the whole way, can be caught while it settles, and springs back when it stops short.
- [ ] Search opens or adds a task without starting a timer.

## Integrations and recovery

- [ ] Optional integrations can be left disconnected without preventing core work.
- [ ] Google sync is exercised only with a dedicated test account and test data.
- [ ] Obsidian templates are previewed before application.
- [ ] A test backup is created and inspected without touching real user data.

Report unsuccessful or skipped checks explicitly. For system-level restriction behavior and release verification, follow the existing [blocking](blocking.md) and [macOS release](macos-release.md) guides. This checklist does not replace those procedures.
