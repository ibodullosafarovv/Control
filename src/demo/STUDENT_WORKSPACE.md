# Student workspace for website screenshots

Run `npm run build`, then generate the same validated fixture into a new file:

```sh
node src/demo/student-workspace.cjs /private/tmp/control-student-data.json
```

The destination must not already exist. To load it into an isolated Control workspace, put that file at `data.json` inside a new directory and launch Control with `CONTROL_DATA_DIR` pointing there. Take screenshots manually; the generator does not control the cursor or capture the screen. Reuse the same directory for both themes. The plan and history are anchored to November 30, 2026; do not re-date one screenshot independently of the others.

Set the display, window size, theme and notification preferences manually. Select Build portfolio website and 50 minutes in Focus, and choose Strict when preparing the blocking screenshot. Control's actual modes do not provide standalone duration presets in the mode editor: the fixture preserves the requested legacy mode durations, but task timing is controlled on tasks. An idle selected task and an active blocking state cannot both be represented by a single inactive saved session.

The fixture deliberately contains no Google credentials or personal account data. Google Calendar and Tasks lists come from a real authenticated Google account, not the local fixture; connect a separate demo account manually to show those screens. Google sync is off in this fixture. Strict blocking can affect real apps and sites when a session is started; configure it only in the intended screenshot environment.

Statistics are derived from real session records, not set independently. The history includes varied days, lighter days and rest days; Monday's current-week totals therefore differ from the requested 18h 45m and 24 sessions. The heatmap also contains scattered earlier study days, with varying durations and gaps.
