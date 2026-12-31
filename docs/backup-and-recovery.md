# Backup and recovery

Control stores core workspace data locally. The documented default locations are:

| Platform | Main data file |
| --- | --- |
| macOS | `~/.control-app/data.json` |
| Windows | `%APPDATA%\\Control\\data.json` |

A configured `CONTROL_DATA_DIR` overrides the default directory.

## Restore from Settings

**Settings → Backup and restore → Restore backup** checks the file, lists what it will replace and asks before changing anything. It is unavailable during a focus session. Control first writes the current workspace to `backups/before-restore-*.json` in the data directory and keeps the ten newest copies. If any step fails, the current workspace stays in place.

- Safety copies are plain JSON. They leave out items synced from Google, because Control never writes those unencrypted. Reconnecting or syncing brings them back.
- The Google connection on this device is kept. Google Calendar items missing from the backup are imported again by the next sync, not deleted from Google.
- A backup from a newer version may contain fields an older version rejects. Versions up to 1.1.0 rename such a file to `data.json.recovery-*` instead of opening it, so keep a copy before downgrading.

## Automatic copies

Control keeps these in `backups/` in the data directory. **Settings → Backup and restore → Automatic copies** lists and restores them.

| File | Made | Kept |
| --- | --- | --- |
| `auto-YYYY-MM-DD.json` | Once a day | 7 |
| `before-update-<version>.json` | At the first launch of a version | 3 |
| `before-restore-*.json` | Before restoring a backup file | 10 |
| `set-aside-*.json` | Before Control repairs or replaces the current files; an exact copy | 10 |
| `unsaved.json` | While a record is refused; removed when it is fixed | 1 |
| `../data.previous.json` | At every launch that opened normally | 1 |

An empty workspace is never copied. Google items are kept only in encrypted `*.google.json` files next to a copy, which only this user account on this device can open. **Disconnect and remove local data** deletes them.

## When saving fails

A message stays on screen until the changes are saved, with **Try again** and **Save a copy**. Control also keeps retrying. If one record can't be saved, everything else is saved, that record keeps its last saved version, and the message names it. Quitting asks first while something is unsaved.

## When data can't be opened

- **Some records are damaged:** Control sets the original file aside, opens the rest, and says how many records it left out.
- **The whole file is damaged, unreadable, missing, or from a newer version:** Control changes nothing and shows a recovery screen with **Try again**, the available copies and **Start empty**. It never opens an empty workspace by itself, unless nothing was ever saved there.

After a repair, a restored copy or an empty start, Google sync, Obsidian sync and automatic sessions stay paused until **Looks right, continue** is chosen. Items missing after the recovery are imported from Google again, not deleted there.

Separately, if at least five linked Planner items, and more than half of them, disappear at once, Google Calendar sync stops and asks whether to delete them in Google or bring them back.

## Before an update or reinstall

1. Quit Control completely so the app is not writing its data during the copy.
2. Locate the active data directory.
3. Copy the main data file to a separate, private backup location.
4. Keep the original file until the replacement has been verified.

This is a backup of the main workspace file, not a complete export of all integrations. Obsidian vault files and separate Google sync state are outside that file. Never share credential files or private workspace backups publicly.

## Recovery

If data seems missing, first check the active directory and previous backups. Preserve both the current and previous files before attempting recovery. Keep Control closed when replacing a data file; verify the restored data after reopening.

A restored local workspace is not proof that external synchronization has been restored. Review connected accounts and sync preferences separately before resuming synchronization. Consult [Google sync](google-calendar-setup.md).
