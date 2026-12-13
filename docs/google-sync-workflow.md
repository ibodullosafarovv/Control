# Google sync workflow

This guide is for using the integration; see [Google sync setup](google-calendar-setup.md) for developer configuration and verification.

Control uses one Google connection with independent event and task sync switches. Select only the calendars and task lists you intend to use.

## Choose the right destination

- Use Google Calendar for events.
- Use a selected Google Tasks list for tasks that should synchronize.
- Choose Control only for a new task that should remain local.
- Use Planner for focus blocks. Google Calendar sync skips task blocks rather than exporting them as events.

Google Tasks dates may be date-only. A time stored in Control is a local scheduling detail.

## When changes are not visible

Check the account, selected list, and sync switch, then use Sync Now. Avoid repeatedly creating a duplicate task while an upload remains pending. The detailed setup guide describes conflict handling and pending inserts.

Turning off a sync switch pauses that stream; disconnecting retains local copies and sync mappings. Review those copies before reconnecting or restoring backups.
