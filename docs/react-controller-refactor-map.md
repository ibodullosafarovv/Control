# React controller refactor map

This pass extracts the first-run guide, session blocking reconciliation, and
Planner block persistence. The page files still contain substantial controller
logic. Keep subsequent changes narrow and add behavior tests for each boundary.

## Next boundaries

1. **App session lifecycle:** Move `handleStartSession`, completion, cancellation,
   and auto-execution orchestration into a session feature hook. Characterize
   start locking, failed blocking consent, restored sessions, cycle credit, and
   persistence before changing ownership. Keep native enforcement in Electron.
2. **App plan save:** Extract task mirror reconciliation from `handleSavePlan`
   into a pure planner service. Test calendar-only kinds, linked cycle blocks,
   deleted blocks, title updates, and completed state. Keep Obsidian sync in a
   coordinating hook.
3. **Planner interaction:** Move pointer drag state and listener cleanup into a
   planner drag hook. Test move, resize, cross-day copy, cancel, and timestamp
   behavior against the existing calendar-grid functions. Then separate the
   block editor and cycle scheduling dialogs into focused components with
   typed props, and move their block construction rules into planner services.
4. **Tasks:** Extract queue assignment and task editing from `TasksView.tsx`.
   Keep task timing/cycle rules in `sessionFlow` and task selectors in a
   task-owned module. Characterize keyboard submit and session-launch choices.
5. **Settings:** Split the Google Calendar, Obsidian, and auto-execution
   sections of `SettingsView.tsx` into integration-specific components/hooks.
   Test the config transitions and native API outcomes before moving handlers.

The feature folders own React coordination; pure transformations belong beside
their feature or in an existing domain service. `App.tsx` continues to own the
persisted data boundary until its save handlers have dedicated tests.
