# Google Calendar Two-Way Sync — Setup & Reference

Control mirrors Day Planner events with Google Calendar in both directions.
All Google communication runs in the Electron **main process**. Status and
diagnostics omit OAuth tokens and stored client secrets.

## 1. Connect your account

In Control, open **Settings → Google Calendar** and click **Connect Google
Calendar**. Choose your account and approve access in your default browser,
then return to Control. **Reconnect** opens the same browser flow when your
authorization expires.

To supply your own credentials, choose **Enter Client ID**, enter the ID
and the matching secret if Google supplied one, and click **Save**. Use
**Edit Client ID → Remove custom credentials** to return to the bundled
client when one is available.

## 2. Configure Google Calendar for a desktop build

1. Enable the **Google Calendar API** in the [Google Cloud Console](https://console.cloud.google.com/).
2. Configure the OAuth consent screen for Control. Register
   `calendar.events`, `calendar.calendarlist.readonly`, `openid`, and `email`.
   Add the accounts that will connect as test users while the project is in
   testing mode.
3. Create an OAuth client of type **Desktop app**. Set
   `CONTROL_GOOGLE_DESKTOP_CLIENT_ID` to its client ID and
   `CONTROL_GOOGLE_DESKTOP_CLIENT_SECRET` to its desktop client secret if provided.
   Set these variables in the build environment before running the normal
   desktop packaging command. Desktop OAuth credentials are distributed
   with the app. Keep confidential web client credentials on the server.
4. Launch the packaged app and connect a test account. Google redirects to
   a loopback listener on `127.0.0.1`, and Control uses PKCE (S256) and state
   to complete sign-in.

For development, runtime environment variables and an existing
`google-oauth.json` in the app data folder take precedence over the bundled
client. For troubleshooting, **Copy diagnostics** includes status and error
codes.

## 3. How sync behaves

- **Sync window** covers the current Monday through Sunday in the computer's
  local time. On Saturday and Sunday it also includes the following week.
  The same window applies to imports and outgoing changes. Existing planner
  blocks outside the window stay in the planner.
- **First connect** and changes to the date window fetch a fresh listing.
  Within the same window, Control uses per-calendar sync tokens for updates.
  Sync reads Day Planner blocks. Tasks, templates and session history are local.
- **Conflict policy**: concurrent edits → **local wins** (ETag `412` is
  retried without the precondition); a remote **deletion** beats a pending
  local edit and removes the planner block.
- **Sync tokens advance only after the app confirms** the imported changes
  were saved to `data.json` in the app data folder. A crash can repeat work but never
  loses acknowledged imports or creates duplicates (every push searches by the
  `controlBlockId` extended property before inserting).
- **Triggers**: after connect, ~4 s after launch, window control (debounced),
  every 5 minutes, ~1.5 s after local saves, on reconnect, and **Sync Now**.
- **Deleting a Planner event during sync** takes effect immediately in the
  Planner. Control sends the linked deletion in a follow-up sync.
- **Sync** in the Planner runs a sync immediately when connected. Otherwise,
  it opens Settings → Integrations → Google Calendar.
- **Full Resync** fetches a fresh listing for the same window and verifies
  missing links before removing planner copies of confirmed deletions.

## 4. Where state lives

All state is local, inside the app data folder: `~/.control-app/` on macOS and
`%APPDATA%\Control\` on Windows (override with `CONTROL_DATA_DIR`).

| File | Contents |
|---|---|
| `google-tokens.json` | OAuth tokens, encrypted with the OS keychain when available (`insecureStorage` is reported in Settings otherwise) |
| `google-oauth.json` | Local OAuth client override from earlier versions or developer setup |
| `google-sync/state.json` | Mappings, sync tokens, pending ops, counters (atomic writes) |
| `data.json` | Your planner data (sole writer: the renderer) |

**Disconnect** clears tokens and sync state. It keeps your planner data and
Google Calendar events.

## 5. Limitations

- Recurring Google events arrive as individual instances within the sync
  window (no series mastering in the planner).
- Overnight timed events are shown single-day (`23:59` end); the true end is
  preserved and round-trips losslessly.
- Only calendars writable by your account can be selected as the push target
  (read-only/hidden calendars are filtered out).
- Pull covers the selected target calendar plus any calendar holding mapped
  events; other calendars are never imported.
- Offline edits queue durably in `google-sync/state.json` and flush on
  reconnect with exponential backoff.
- Events created from Markdown templates (Schedule/Apply flows) sync as
  ordinary Day Planner events — no separate path, no special setup. Completing
  a block after an auto-executed session syncs as a normal local edit.
- The automatic execution scheduler never touches Google: reminders and
  session starts are local-only; only the underlying planner edits sync.
