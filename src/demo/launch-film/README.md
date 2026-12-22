# Control launch film

The 64-second cut opens at 9:15 PM on a populated Planner. The Focus view resumes the last seconds of a rest break, starts the next work cycle automatically and captures two Quick Notes. The second half revisits those notes, shows the day’s focus total and schedules tomorrow’s tasks from Planner’s Week view. The project uses Control’s actual React views with in-memory fixtures, simulated time and no system blocking.

## Preview and export

Run these commands from the repository root with npm dependencies installed. Offline export also requires Chromium and FFmpeg. Set `CHROME_PATH` to override the macOS Chrome default.

```sh
node src/demo/launch-film/build.mjs
node src/demo/launch-film/render.mjs inspect
node src/demo/launch-film/render.mjs draft
node src/demo/launch-film/render.mjs final
```

Open `../Control-Workspace/marketing/launch-film/Control-Launch-Preview.html` for playback, scrubbing and scene selection. Add `#planner` to preview the opening shot. Set `CONTROL_WORKSPACE_DIR` to use a different output workspace. Draft exports use 720p60. The final export uses 3840 × 2160 at 60 fps.

The preview and offline renderer have a built-in reference score. For an export with a mastered soundtrack, set `FILM_AUDIO` to the absolute path to a matching 64-second audio file. The released night cut uses “Beach Club” by Purrple Cat and a longer transition based on [Whoosh stereo light (transition)](https://freesound.org/people/xkeril/sounds/701104/) by xkeril (CC0).

`render.mjs inspect` verifies the stationary opening time line, automatic handoff, insertion carets, saved notes, focus total, Planner Tools stacking and saved next-day blocks. It also checks preview scrubbing. Pass timestamps after `inspect` to select which stills to capture. Both full render modes automatically scan every frame for transient tile flashes.

## Edit the cut

- `timeline.mjs` contains the scene boundaries, camera keyframes, typing frames, Planner gestures and countdown landmarks.
- `direction.ts` drives Control’s normal interactions and places the camera, cursor and timed overlays.
- `workspace.tsx` seeds the evening work, notes folders and task queue. The Focus view’s actual break-to-work transition drives the handoff, and Planner stores tomorrow’s drops in the same fixture.
- `film.css` defines the evening look, the opaque Planner Tools panel and the visible carets in the film.
