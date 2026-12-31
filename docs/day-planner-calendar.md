# Day Planner Calendar — Interactions

The title shows the day or the week. Beside it are the arrows, **Today**, the choice between Day and Week, a small month with today's schedule, and Google Calendar sync. The names of the days and everything that lasts all day sit above the hours. Weekends and days that are over are slightly greyer, and the red line shows the exact time.

The Day and Week views are a directly manipulable calendar. Everything below works with the mouse; touch keeps native scrolling. All visual states follow the active theme — no interaction adds its own colors except the accent-tinted drop preview.

## Move an event

Press on an event card, move more than a few pixels, release:

- The card dims and a preview in its own color follows the cursor with a live `9:00 AM – 10:00 AM` label. After the drop, the card and its neighbors glide to their new places.
- Hold it near the top or bottom edge and the day scrolls.
- Release snaps the start to **15-minute** increments, preserving the event's duration.
- In **Week view** you can drag across day columns to move an event to another date.
- Hold it at the left or right edge and the day or week turns. It turns again while you stay there.
- Drop it on the row at the top to make it last all day. Drag it back to the hours to give it a time: an event gets an hour, a task its own length. Reminders and single cycles of a task always keep a time.
- A plain click (no movement) still opens the editor — drags never trigger it, guarded by a short click-suppression window.

## Drop a task

Tasks without a time are listed under **To plan** beside the calendar. In windows under 900 px wide the list folds into a strip that opens when you point at it or tab into it. Drag a task onto the grid. It lands where its preview is, even over an event, without asking anything. A task with a mode gets one block per remaining cycle: the first where you drop it, the next ones in free time after their breaks. Click the task instead to choose the mode, cycles or start time first. Drag a task's block onto the list to take it off the calendar.

The **Tasks** page shows today beside the list. In windows under 900 px wide it folds into a strip of colours that opens when you point at it, tab into it or carry a task to it:

- Drag a task onto it to give it a time. A small label with the task's name follows the pointer. Dragging a task that already has one block moves that block.
- **Plan** on a task gives it the first free time today. A late task shows its old day there instead; clicking that finds it a time today.
- Click an empty hour, or drag across a stretch, to add an event.
- Drag a block up or down to move it. To take a task off the calendar, drag its block off the day, right-click it, or use **Take off the calendar** in its details. Its linked Google event goes with it; the task stays.
- Click a task's block to open the task, or an event to edit it.
- Pinch to make the hours taller or shorter.

## Write a task on one line

The field above the list understands a length (`30m`, `1h30`, `2x25`), a day (`tomorrow`, `friday`), a time (`16:00`, `4pm`), a priority (`!high`) and a mode (`#homework`), in English and Russian. What it understood appears beside the text; click a part to keep it as words. Enter adds the task, Command/Ctrl+Enter also starts it.

## Resize an event

Only events and reminders stretch. A task block's length comes from the task: change
the time in the task's details in **Tasks** and its upcoming Planner blocks follow.

A task also owns its name and mode. Editing either one in Tasks or on a Planner block
updates the task and its upcoming blocks. Finished blocks keep what they ran with, and
blocks of a completed task are shown as done and send no reminder.

Hover an event card and drag either edge (grip bar, `ns-resize` cursor): the
**bottom** grip changes the end time and the **top** grip changes the start time.
Both snap to 15 minutes with a 15-minute minimum duration. Overlaps are allowed,
same as manual editing.

## Create by dragging

Press on empty grid space and drag: a preview spans the dragged range. Releasing opens a small card **pre-filled** with that date and range. Type a name and press Enter. Clicking away also adds the item once it has a title and drops it otherwise; Escape always drops it. A plain click makes a one-hour event at that half hour. It is an event unless you choose Task or Reminder on the card.

## Duplicate with Alt-drag

Hold **Alt/Option** while moving: the preview label gains a `· copy` tag and releasing creates a duplicate at the target (new id, no Google linkage — it syncs as a new event) while the original stays put. Works within a day and across week columns.

## Menus and keys

Right-click an entry, a task in the list or an empty hour for what you can do with it. For the selected entry:

| Keys | What they do |
| --- | --- |
| ↑ ↓ | Select the entry before or after. In a week, ← → go to another day. |
| Option/Alt + ↑ ↓ | Move it by 15 minutes. |
| Option/Alt + ← → | Move it by a day. |
| Command/Ctrl + C, V, D | Copy, paste, duplicate. A paste keeps the time and goes to the day under the pointer. |
| Enter | Open it. |
| Delete | Remove it. An entry linked to Google asks first. |

With nothing selected, ← and → move by a day or a week.

## Cancel

Press **Escape** mid-drag to cancel with no changes.

## What happens on drop

Drops commit through the normal save pipeline (`persistBlocksForDate` → day plan → debounced sync):

- Moved/resized events get fresh `updatedAt` timestamps, so Google Calendar picks them up automatically.
- Moves keep the block id (including cross-day moves), so existing Google event mappings survive.
- Copies get fresh ids and no sync metadata, so they can never collide with or overwrite the original remotely.
- Clicking a block opens its card beside it. Changes there are saved as you make them, and Command/Ctrl+Z takes them back. A new kind (task, event, reminder) is saved when the card closes.

## Overlapping events

Overlapping events are laid out Apple-Calendar-style — they never cover each
other:

- Events that overlap (directly or transitively) share one group. The group is
  split into the fewest side-by-side columns that keep every event visible, and
  each event then takes the **widest span it can** without ever covering a
  neighbour.
- A short block beside a long one keeps its own column; once a neighbour has
  ended, the following block expands back across the freed column instead of
  staying narrow. This is what keeps a tight schedule readable.
- Back-to-back events (one ends exactly when the next starts) get full width and
  form a fresh group. All-day events live in their own row above the grid and
  never join the columns; overnight events cluster with the evening instead of
  blanketing the day.
- Short events (under ~45 minutes) collapse to a compact single line — start
  time plus title — so the time stays visible instead of being clipped; hover
  actions remain available. The drop-preview ghost always spans the full width
  since it marks a time range, not the final width.
- Card height follows the real duration. Isolated short events keep a readable
  minimum, but that floor is capped at the next event sharing the same column,
  so a short block never grows into the one below it.

## Zoom the timeline

Hold **Cmd** (macOS) / **Ctrl** and scroll over the grid — or pinch on a
trackpad — to make the calendar taller or shorter. The hourly ruler on the left
and every event card scale together, and the time under the pointer stays
anchored while the ruler grows or shrinks. Zoom ranges from 36 to 220 px per
hour; plain scrolling still moves the grid as usual.

## Current limitations

- Touch dragging is disabled to preserve scrolling — use a mouse or trackpad.
- Snap grid is fixed at 15 minutes; finer times remain available via the editor.
