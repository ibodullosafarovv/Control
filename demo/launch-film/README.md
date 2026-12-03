# Control launch film

The 60-second cut follows three Research tasks through Control’s Tasks, Planner, Focus, Notes, and Stats views. The project lives inside the Control repo and renders the same React components and styles in an isolated browser workspace. It uses fixture data, simulated time, and a synthesized stereo score. It does not mount the desktop app or activate macOS blocking.

## Preview and export

Run these commands from the repository root with the repo’s npm dependencies installed. Offline export also requires Chromium and FFmpeg. Set `CHROME_PATH` to override the macOS Chrome default. The renderer launches a temporary browser profile and reads the built preview from disk.

```sh
node demo/launch-film/build.mjs
node demo/launch-film/render.mjs inspect
node demo/launch-film/render.mjs draft
node demo/launch-film/render.mjs final
```

Open `../Control-Workspace/marketing/launch-film/Control-Launch-Preview.html` in a browser for playback, scrubbing, and scene selection. You can also link directly to a scene by appending its ID, for example `#planner`. The draft command exports the 720p60 cut and eight individual scene MP4s. The final command exports a native 3840 × 2160 H.264 master at 60 fps. After the master exists, `node demo/launch-film/previews.mjs` derives the draft and scene MP4s from it. Run `node demo/launch-film/verify.mjs` to verify all ten MP4s with ffprobe and scan the two full cuts for transient tile flashes. The commands share the output directory `../Control-Workspace/marketing/launch-film/`, relative to the repository root. Set `CONTROL_WORKSPACE_DIR` to select another workspace directory. The preview and both exports use Clash Display when it is installed locally.

## Edit the cut

- `timeline.mjs` contains scene ranges, camera keyframes, click cues, task beats, drag timings, and countdown landmarks. Times are in seconds and round to a 60 fps frame for discrete actions.
- `direction.ts` dispatches the product interactions, measures rendered targets, and drives the pointer, camera, captions, and typing. The Planner panel follows the pointer and closes after the same 150 ms hover grace period as the app. Planner drops use Control’s cycle confirmation, accepted with Return. The OS menu visuals are drawn from the underlying native select options and dispatch their normal change events.
- `workspace.tsx` connects the real views to one in-memory workspace. Tasks persist into the Planner, then into the Strict session and Stats. The Planner shows one planning moment at 8:45. The Focus timer runs for 15 simulated minutes while Quick Note saves a note under the active task. The film reopens that saved note in Notes after completion.
- `film.css`, `pointer.svg`, and `grain.svg` contain the stage treatment and replaceable pointer. The brief described a separate cursor reference that was unavailable, so this version uses an original macOS-style pointer.
- `score.mjs` mixes the original synth score with CC0 clicks, drops, and a completion cue. The music takes its tonal texture and pacing from the opening 14 seconds of the supplied reference. The same mix runs in the preview and is muxed into the MP4. [Sound effect credits](audio/README.md).
- `render.mjs inspect` emits scene checkpoints and the final fixture state. Pass custom timestamps after `inspect` to check revised choreography before rendering a full export.
