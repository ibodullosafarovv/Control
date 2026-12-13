# Backup and recovery

Control stores core workspace data locally. The documented default locations are:

| Platform | Main data file |
| --- | --- |
| macOS | `~/.control-app/data.json` |
| Windows | `%APPDATA%\\Control\\data.json` |

A configured `CONTROL_DATA_DIR` overrides the default directory.

## Before an update or reinstall

1. Quit Control completely so the app is not writing its data during the copy.
2. Locate the active data directory.
3. Copy the main data file to a separate, private backup location.
4. Keep the original file until the replacement has been verified.

This is a backup of the main workspace file, not a complete export of all integrations. Obsidian vault files and separate Google sync state are outside that file. Never share credential files or private workspace backups publicly.

## Recovery

If data seems missing, first check the active directory and previous backups. Preserve both the current and previous files before attempting recovery. Keep Control closed when replacing a data file; verify the restored data after reopening.

A restored local workspace is not proof that external synchronization has been restored. Review connected accounts and sync preferences separately before resuming synchronization. Consult [Google sync](google-calendar-setup.md).
