import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { duration, fps, scenes, focusNote } from './timeline.mjs';
import { checkFlicker } from './check-flicker.mjs';
import { filmOutput } from './output.mjs';

export function checkTimeline() {
  assert.equal(scenes[0].start, 0);
  assert.equal(scenes.at(-1).end, duration);
  for (const [index, scene] of scenes.entries()) {
    assert.ok(scene.end > scene.start);
    assert.equal(scene.end, scenes[index + 1]?.start ?? duration);
    assert.ok(Number.isInteger(scene.start * fps) && Number.isInteger(scene.end * fps));
  }
}

export function checkStory(state, checkpoints) {
  const { tasks, plans, completion, notes } = state;
  assert.deepEqual(tasks.map(task => [task.title, task.completed]), [
    ['Write research outline', true], ['Review lecture notes', false], ['Practice calculus', false],
  ]);
  assert.equal(tasks[0].priority, 'high');
  const [plan] = Object.values(plans);
  assert.deepEqual(plan.blocks.map(block => [block.taskId, block.startTime, block.endTime]), [
    [tasks[0].id, '09:00', '09:15'], [tasks[1].id, '10:00', '10:15'], [tasks[2].id, '11:00', '11:15'],
  ]);
  assert.equal(plan.blocks[0].status, 'completed');
  assert.equal(completion.actualWorkMinutes, 15);
  assert.equal(completion.skippedPhases, 0);
  assert.equal(completion.finishedEarly, false);
  assert.deepEqual(completion.taskIds, [tasks[0].id]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].content, focusNote);
  assert.equal(notes[0].taskId, tasks[0].id);
  assert.ok(Date.parse(notes[0].createdAt) > Date.parse(completion.startTime));
  assert.ok(Date.parse(notes[0].createdAt) < Date.parse(completion.endTime));
  assert.deepEqual(checkpoints.stats, ['12h 45m', '1h 0m']);
  assert.equal(checkpoints.goal, true);
  assert.match(checkpoints.today, /60 focus minutes$/);
}

export function checkVideo(path, width, height, seconds) {
  const result = spawnSync('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_type,width,height,avg_frame_rate,nb_frames,duration',
    '-of', 'json', path,
  ], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || 'ffprobe failed.');
  const { streams } = JSON.parse(result.stdout);
  const video = streams.find(stream => stream.codec_type === 'video');
  const audio = streams.find(stream => stream.codec_type === 'audio');
  assert.ok(audio, `Missing soundtrack in ${path}`);
  assert.deepEqual([video.width, video.height], [width, height]);
  assert.equal(video.avg_frame_rate, `${fps}/1`);
  assert.equal(Number(video.nb_frames), fps * seconds);
  assert.equal(Number(video.duration), seconds);
  console.log(`${width} × ${height} · ${fps} fps · ${video.nb_frames} frames · ${seconds.toFixed(3)} s · ${path}`);
}

if (process.argv[1] === resolve(import.meta.filename)) {
  checkTimeline();
  const output = filmOutput;
  const master = resolve(output, 'Control-Launch-4K60.mp4');
  const draft = resolve(output, 'Control-Launch-Draft-720p60.mp4');
  checkVideo(master, 3840, 2160, duration);
  checkVideo(draft, 1280, 720, duration);
  for (const [index, scene] of scenes.entries()) {
    const name = `${String(index + 1).padStart(2, '0')}-${scene.id}.mp4`;
    checkVideo(resolve(output, 'scenes', name), 1280, 720, scene.end - scene.start);
  }
  await checkFlicker(master);
  await checkFlicker(draft);
}
