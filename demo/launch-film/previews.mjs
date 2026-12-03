import { spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { scenes } from './timeline.mjs';
import { filmOutput } from './output.mjs';

const output = filmOutput;
const master = resolve(output, 'Control-Launch-4K60.mp4');
const draft = resolve(output, 'Control-Launch-Draft-720p60.mp4');
const previews = resolve(output, 'scenes');
await mkdir(previews, { recursive: true });

function encode(args) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('FFmpeg failed to create a preview.');
}

encode([
  '-i', master, '-vf', 'scale=1280:720:flags=lanczos', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17',
  '-pix_fmt', 'yuv420p', '-sc_threshold', '0', '-force_key_frames', scenes.map(scene => scene.start).join(','),
  '-c:a', 'copy', '-movflags', '+faststart', '-video_track_timescale', '60000', draft,
]);
for (const [index, scene] of scenes.entries()) {
  const name = `${String(index + 1).padStart(2, '0')}-${scene.id}.mp4`;
  // The draft has an independently seekable keyframe at every scene boundary.
  // Re-encode the trim so reference frames and AAC priming cannot extend it.
  encode([
    '-ss', String(scene.start), '-i', draft, '-t', String(scene.end - scene.start),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart', '-video_track_timescale', '60000', resolve(previews, name),
  ]);
}
