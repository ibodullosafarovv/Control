# Markdown templates for Control

Control can turn Markdown files into complete Day Planner schedules. A template can create the same three entry types available in the planner:

- **Task** — appears in the task queue and can run a Control timer and blocking mode.
- **Event** — calendar-only; it creates no task, timer, or notification.
- **Reminder** — calendar-only and sends a native notification; it creates no task or timer.

Templates are reusable blueprints. Applying one creates ordinary planner entries; completing or editing those entries never changes the template.

## Set up the template folder

Choose an Obsidian vault in **Settings → Obsidian**. Control uses these folders inside it:

```text
<vault>/Control/
├── Templates/     Markdown templates
├── Days/          Generated daily notes
└── Tasks/         Synced task notes
```

Control remembers the folder after a restart. If the folder is moved, replaced or out of reach, sync stops and Settings asks for it again. A restored backup or another computer needs the folder chosen once more.

A task note edited in Obsidian updates its task and its upcoming Planner blocks. A note nobody edited since the last sync never overwrites newer work in Control.

In a task note, Control only changes the lines it wrote: its own properties, the title, the first checkbox and the list under **Control Details**. Your headings, text, properties and other checkboxes stay as they are. In a note you made yourself, it adds an `id` and keeps the first checkbox current.

Each task keeps its own note, also when two tasks have the same name. Renaming a task renames its note, unless you gave the file another name.

Deleting a task note in Obsidian deletes its task, and Control offers **Undo**. Choosing another folder, or notes that can’t be read or are still in iCloud, never deletes tasks.

Save templates directly in `Control/Templates` with a `.md` extension. Subfolders are not scanned.

You can also create and edit templates from **Day Planner → Plan → Templates**. The in-app editor saves the Markdown exactly as written.

## Recommended format: fixed-time schedules

Use this format when the schedule already has exact clock times. Every `#` heading creates one planner entry.

```md
---
name: Study Day
description: Classes, focused work, and reminders
---

{{date}} Day Plan

# SAT Reading Practice

## Time
09:00-10:04

## Blocking
Mode: {SAT EBRW}

## Task
Create: true
Goal: Complete both modules under official timing

# Lesson — Mathematics

## Time
16:00-17:00

## Event
Create: true

# Submit practice results

## Time
17:15-17:20

## Reminder
Create: true
```

The example creates one task, one event, and one reminder.

### Entry structure

Each entry starts with exactly one H1 heading:

```md
# Entry title
```

Under it, add a time section and one kind section:

```md
## Time
09:00-10:00

## Task
```

Kind headings are case-insensitive. Use exactly one of:

```md
## Task
## Event
## Reminder
```

`Create: true` is optional because the kind heading already enables the entry. Use `Create: false` to keep an optional entry in the file without adding it when the template is applied:

```md
## Event
Create: false
```

Declaring more than one kind on the same entry is an error and prevents confirmation.

### Time

Use a single range:

```md
## Time
09:20-10:30
```

Hyphen, en dash, and em dash separators are accepted, with or without spaces:

```md
09:20-10:30
09:20 – 10:30
09:20 — 10:30
```

You can also use separate lines:

```md
## Time
Start: 09:20
End: 10:30
```

Times use the 24-hour clock. The end must be later than the start on the same date. Cross-midnight entries must be split into two entries.

### Tasks and Control modes

Template-created tasks require a real Control mode:

```md
## Blocking
Mode: {SAT Math}

## Task
```

Braces are optional. Mode matching is case-insensitive, but the name must exist in Control:

```md
Mode: SAT Math
```

Tasks:

- appear in the task queue;
- can be started in the Control timer;
- use the selected mode's websites, apps, and blocking rules;
- are eligible for automatic execution when that setting is enabled.

The scheduled time determines the task's one-cycle timer length. If it differs from an older mode-level duration, the apply window shows a warning and offers a snap action.

### Events

Events need only a title, time, and `## Event` section:

```md
# Lesson — 1

## Time
16:00-17:00

## Event
```

An event is calendar-only. It does not appear in Tasks, start a timer, engage blocking, or send a reminder notification.

A mode is optional for an event. When supplied, it contributes its color and icon but still does not enable timer or blocking behavior:

```md
## Blocking
Mode: {Class}

## Event
```

### Reminders

Reminders use the same structure:

```md
# Submit homework

## Time
19:50-20:00

## Reminder
```

A reminder sends a native notification before its start time. The lead time comes from **Settings → Automatic Control Execution**. Control must be running, automatic execution must be enabled, and operating-system notifications must be allowed.

Reminders do not create tasks or start timers. Their mode is optional and visual only.

### Notes and extra metadata

Any unrecognized subsection or line is kept in the generated entry's description:

```md
## Task
Create: true
Task Group: SAT Practice
Goal: Review every uncertain answer
Track Completion: true

## Resources
- Bluebook
- Error log
```

At present, `Task Group`, `Goal`, and `Track Completion` are descriptive notes; they do not create separate structured task fields. They are preserved rather than discarded.

`Create` is the only interpreted field inside `## Task`, `## Event`, or `## Reminder`.

### Variables

Use `{{date}}` anywhere in titles or notes. Control replaces it with the target date in `YYYY-MM-DD` form:

```md
# Review mistakes — {{date}}
```

Other placeholders are requested in the apply window:

```md
# {{subject}} review
```

Leaving a custom value empty keeps the placeholder unchanged.

### Optional frontmatter

Frontmatter controls how the template appears in Control:

```md
---
name: SAT Intensive Day
description: Full mock, review, lessons, and corrections
---
```

- `name` overrides the template display name.
- `description` stores a short explanation.

The first `#` heading is always an entry title, not the template title.

## Complete mixed schedule example

```md
---
name: SAT and Lessons
---

{{date}} Day Plan

# Bluebook — Reading & Writing

## Time
09:30-10:34

## Blocking
Mode: {SAT EBRW}

## Task
Goal: Complete the full mock under official timing

# Long Break — 1

## Time
10:34-11:04

## Event

# Reading & Writing — Review

## Time
11:04-11:29

## Blocking
Mode: {SAT EBRW}

## Task
Goal: Review incorrect and uncertain answers

# Lesson — 1

## Time
16:00-17:00

## Event

# Prepare mistake sheet

## Time
19:50-20:00

## Reminder
Goal: Record recurring errors before tomorrow
```

Explicit kind sections are recommended. Older templates without them remain compatible: ordinary headings default to tasks, while recognizable break/rest titles are inferred as calendar-only events.

## Alternative format: sequential durations

Use the duration format when only the order and length matter. Control asks for one start time and places every section after the previous one.

```md
---
type: control-day-template
name: Daily SAT
version: 2
default-start: 09:00
---

# Daily SAT

## SAT Math
- Duration: 70m
- Mode: SAT Math
- Timer: true
- Control Mode: true
- Questions: 44

## Lunch
- Duration: 45m
- Type: break

## SAT Reading
- Duration: 64m
- Mode: SAT EBRW
- Timer: true
```

Each `##` section is one entry. Supported fields include:

| Field | Meaning |
|---|---|
| `Duration` | Required length: `25m`, `1h`, `1h30m`, `1:30`, or plain minutes |
| `Type` | `session` or `break` |
| `Mode` | Existing Control mode name |
| `Timer` | `true` or `false` |
| `Control Mode` | `true`, `false`, or omitted to follow the mode |
| `Questions`, `Problems`, `Words`, `Items`, `Cards`, `Pages`, `Sets`, `Reps` | Positive target count |
| `Count` | Number and custom label, such as `50 questions` |
| `Description` / `Notes` | Text copied to the generated entry |

Sequential templates create tasks and break events. Use the fixed-time format when you need reminders or arbitrary calendar-only events.

## Apply a template

1. Open **Day Planner → Plan → Templates**.
2. Refresh if an externally edited file has not appeared yet.
3. Select **Schedule** on the template.
4. Choose the target date.
5. Review entry kinds, times, modes, notes, and any validation errors.
6. Choose **Add alongside** or **Replace all events on the date**.
7. Confirm.

Nothing is created until confirmation. Validation is atomic: if one enabled entry is invalid, Control creates none of them.

Generated entries are normal Day Planner entries. They can be moved, edited, deleted, completed, and synchronized with Google Calendar according to the normal planner rules.

## Apply versus Schedule

The Templates manager has two different workflows:

- **Schedule** parses timed entries and creates Day Planner items. This is the workflow described above.
- **Apply** is the classic Markdown checklist workflow. It writes a daily note in `Control/Days/YYYY-MM-DD.md` but does not create timed planner entries.

## Reapplying, overlaps, and replacement

- **Add alongside** keeps all existing entries. Overlaps are shown before confirmation.
- **Replace all events on the date** removes the date's existing planner entries before adding the template. It requires explicit acknowledgment.
- Applying the same template twice shows a duplicate warning.
- A generated section is also written to the corresponding daily note. Reapplying replaces that generated section rather than stacking copies.

## Troubleshooting

| Problem | Fix |
|---|---|
| Template does not appear | Put the `.md` file directly in `<vault>/Control/Templates/`, verify the vault setting, then refresh. |
| “Names no mode” | Add `## Blocking` and an existing `Mode` to every task, or choose one in the preview. Events and reminders do not require modes. |
| Unknown mode | Match a mode that currently exists in Control. |
| More than one entry kind | Keep exactly one of `## Task`, `## Event`, or `## Reminder`. |
| Invalid `Create` | Use `true` or `false`, or omit the line. |
| Reminder did not notify | Enable Automatic Control Execution, allow system notifications, and keep Control running. |
| Entry starts a timer unexpectedly | Declare it explicitly as `## Event` or `## Reminder`. |
| Entry appears only as description text | Only the documented fields are structural; other lines are deliberately preserved as notes. |
| Schedule crosses midnight | Split the entry across two dates. |
| Schedule overlaps existing entries | Choose Add alongside or Replace after reviewing the warning. |
