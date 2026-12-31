# Google sync in Control

Control uses one Google connection for Calendar events and Google Tasks. **Settings → Google Calendar & Tasks** has independent **Sync calendar events** and **Sync tasks** switches. Existing Calendar connections keep their event sync preferences and can grant Tasks access separately.

## Connect and choose what to sync

1. Select **Connect Google** and approve Calendar and Tasks access in one browser prompt.
2. If you have a Calendar-only connection, select **Authorize Google Tasks** to grant Tasks access for the same account.
3. Select the Google task lists to sync. If there is only one list and you have yet to choose a list, Control selects it automatically. Control imports their tasks into **Tasks** and uses the list name to show where each task belongs. Choose a destination when adding or editing tasks in Tasks or Planner. When one list is selected, new tasks in those forms default to that list. Choose **Control only** to keep a new task on this device. Existing local tasks can be linked by editing them.
4. Use **Sync Now** to check for changes immediately. Background sync runs on local edits, window focus and a five-minute interval. The **Background Calendar sync** preference controls automatic event sync. Tasks run in the background when **Sync tasks** is enabled. Turning off a sync switch or deselecting a list pauses that data stream. Disconnecting retains your local data and the account's sync mappings.

You can review scheduled dates and start focus sessions from **Tasks**. A task with a date and no time shows **Date only**. Use the task's Planner action to give it a time by placing a focus block on the calendar grid. Focus blocks stay in Control. Google Calendar events, including appointments returned as Calendar events, appear as events in the Planner. Use the Tasks list picker to sync a Control Planner task. Calendar sync skips task blocks, including Google time blocks explicitly linked to a task. [Google Tasks resource](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks) · [Google Calendar event types](https://developers.google.com/workspace/calendar/api/guides/event-types)

## Google Cloud Console setup

1. Enable the **Google Calendar API** and **Google Tasks API** in the same [Google Cloud project](https://console.cloud.google.com/).
2. Configure Google Auth Platform **Branding**, **Audience** and **Data Access**. Declare `openid`, `email`, `https://www.googleapis.com/auth/calendar.events`, `https://www.googleapis.com/auth/calendar.calendarlist.readonly` and `https://www.googleapis.com/auth/tasks`. Add dedicated test accounts under **Audience → Test users** while the app is in Testing.
3. Use an OAuth client with application type **Desktop app**. Control uses the system browser, a loopback callback on `127.0.0.1`, OAuth state and PKCE. For packaged builds, set `CONTROL_GOOGLE_DESKTOP_CLIENT_ID` and the corresponding `CONTROL_GOOGLE_DESKTOP_CLIENT_SECRET` if Google provided one. For local builds, an ignored `.env.google.local` JSON file containing `clientId` and `clientSecret` can provide the same values. Bundled credentials take precedence over legacy local settings and runtime environment variables.
4. Verify the authorized domain and publish the app homepage and privacy policy on it. Link them from Branding. Submit the added scope in the Verification Center according to its classification in Data Access. Test Calendar-only consent and Tasks consent with the actual desktop client before releasing. [OAuth for desktop apps](https://developers.google.com/identity/protocols/oauth2/native-app) · [Google verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)

### OAuth scope justification for verification

| Scope | Purpose |
| --- | --- |
| `openid`, `email` | Identify the connected Google account to keep sync data separate across accounts, and display the connected address in Settings. |
| `calendar.calendarlist.readonly` | Show calendar choices so the user can select the calendar for event sync. |
| `calendar.events` | Read Google events into the Planner and propagate eligible Control event creation, changes and deletions. Calendar read-only access cannot support those writes. |
| `tasks` | List Google task lists and sync the lists the user selects. Create tasks the user assigns to a selected list, and update titles, notes, scheduled dates, completion status and supported parent links. Propagate explicit user deletions for linked tasks. `tasks.readonly` cannot provide those writes. Control requests the write scope when the user selects **Connect Google** or upgrades a Calendar-only connection with **Authorize Google Tasks**. |

## Reliability and limits

- The Google Tasks REST API exposes the date without the time. Control stores the date as a calendar day and keeps its separate local time when a Google edit changes or clears the date.
- An event moved to another day in Google moves in Control too, also to another week. When a Control event starts repeating in Google, its block follows the repeat on its own day, and the other repeats appear as separate events; changing one in Control changes only that one. An event that runs past midnight is shown until 23:59 and keeps its real end, unless you choose another end in Control. If Google refuses a change to one event, such as someone else’s meeting, the rest still syncs.
- Task lists and their names are read from Google. Create, rename or delete lists in Google Tasks, then sync to refresh the selection. If Google moves a task between two selected lists and exposes the same task ID, Control keeps the native task and its focus history. Control can set a task's list on first upload and can reparent subtasks within a list. Google restricts reparenting for some tasks. Tasks assigned from Google Docs or Chat, recurring-task rules and sibling ordering are outside this sync. [Tasks listing](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/list) · [Task placement restrictions](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/move)
- Control uploads an explicit task deletion only for the linked account and list. Deleting a parent is paused while Google still lists children under it. Missing rows or unavailable lists leave local tasks intact. Explicit Google deletion records remove the linked local task. Deleting a Control task individually also removes its linked Planner blocks. To remove a Calendar event left by an older Control build after the task itself was already deleted, delete its remaining task block in the Planner. Control verifies the old event’s ownership before deleting it.
- Independent field changes merge. Control's edit wins if the same field was changed on both sides. An explicit Google deletion wins over a local edit. When Google rejects a conditional write because the version changed, Control reads the latest resource on the next run.
- Edits, chosen lists and queued deletions survive restarts. Google assigns new task IDs. Control writes a temporary marker into the Google task's notes during upload and removes it after the ID is saved locally. If a response is lost, Control checks the marker on later reads. If Google never confirms the insert, Control keeps the local task and surfaces a pending upload rather than replaying an ambiguous insert.
- Calendar event sync covers the current Monday–Sunday in local time. On Saturday and Sunday it also includes the following week. Recurring Calendar events appear as individual instances. Appointment booking availability and scheduling pages are managed in Google Calendar. [Calendar API overview](https://developers.google.com/workspace/calendar/api/guides/overview)

## Privacy policy requirements

Before publishing the updated integration, update the public privacy policy and consent disclosures to cover these points. [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)

- List the Google data accessed and the purpose. Include Google account ID and email, calendar and list identifiers and names, Calendar event fields, and task titles, notes, dates, completion state and parent links. Mention the temporary retry marker sent to Google when uploading a Control task.
- Explain where data is stored. The desktop app keeps native tasks, task links and queued changes in `data.json`; account preferences, list metadata and Calendar mappings and cursors are stored under `google-sync/`. OAuth tokens stay on the device in `google-tokens.json`, encrypted with the OS credential service. If the OS cannot encrypt, Control does not store Google credentials and the connection is not completed; versions up to 1.0.1 stored them unencrypted with a warning.
- Disclose which data is sent to Google as part of two-way sync. Describe the product's actual retention, disconnect, backup and deletion behavior. Disconnect clears local credentials and attempts to revoke them at Google. Device copies and sync mappings persist until removed locally. Users can revoke access in their Google account.
- State how the app complies with Google's Limited Use requirements. Keep Google task content out of analytics and diagnostics and explain user-controlled exports, including native Control backups. State whether anyone else can receive or read that data, under what conditions and with whose consent, and how users can contact the developer about access or deletion.
- Update the visible disclosure before asking for the new scope. Publish the policy at the verified homepage domain and link it from Google Auth Platform Branding.

## Verification demo checklist

- Record the packaged desktop app with a dedicated test account and fake task data. Show Control's name, the consent screen in the system browser, and the user approving each requested permission. Use English in the consent screen and demo. Show the first-time flow granting both scopes in one browser prompt. Keep credentials, tokens and private data out of the recording.
- Show a Calendar-only connection and event creation and editing on both sides. Show an event entered through a booking in the Calendar view if a test booking is available.
- In the existing connection select **Authorize Google Tasks**, show the new consent, turn on **Sync tasks**, and choose one list while leaving another unchecked.
- Show a Google task arriving as a native task, including notes, date-only Planner display, starting a focus session, and completion. Show a Control task assigned to a selected list and edited, completed, reopened and deleted in both directions. Demonstrate a subtask where supported.
- Show a local time remaining intact after a Google date change. Toggle event sync off while task sync is on, then show that declining Tasks access leaves Calendar sync working. Show disconnect and the retained local copy.
- Upload an unlisted demo and submit the URL and scope justification in Google Auth Platform's Verification Center. [Google demo and verification guidance](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)
