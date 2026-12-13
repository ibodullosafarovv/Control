# Troubleshooting

Start with the exact app version, operating system, architecture, and installation source. Keep a backup of important local data before reinstalling or resetting anything.

| Symptom | First check |
| --- | --- |
| App does not launch on macOS | Confirm Apple Silicon compatibility and obtain a verified build from the official distribution channel. Do not override a Gatekeeper warning. |
| Windows installer raises a security warning | Verify the download source and publisher information. Unsigned packages have additional trust limitations. |
| Planner entry does not start a timer | Check whether the entry is a task, event, or reminder; only a task represents executable work. |
| Google changes are missing | Check the connection, selected calendars or task lists, and the independent sync switches. |
| Template cannot be applied | Check its title, time range, entry kind, and required Control mode. |
| Data seems missing | Check the configured data directory and existing backups before changing settings. |

## Related guides

- [Installation and first session](getting-started.md)
- [Backup and recovery](backup-and-recovery.md)
- [Planner interactions](day-planner-calendar.md)
- [Google integration setup](google-calendar-setup.md)
- [Template syntax](creating-templates.md)
- [Blocking implementation](blocking.md)

For a bug report, include steps to reproduce, the expected behavior, and the actual behavior. Redact account identifiers, notes, task names and private calendar entries from screenshots or logs.
