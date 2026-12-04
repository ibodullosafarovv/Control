import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { duration, fps, scenes, captures, priorities } from './timeline.mjs';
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

export function checkStory(state, stats) {
  const { tasks, plans, completion, notes } = state;
  assert.equal(tasks.length, 20);
  assert.equal(tasks[0].completed, true);
  const today = plans['2026-12-02'].blocks;
  const tomorrow = plans['2026-12-03'].blocks;
  assert.equal(today.find(block => block.id === 'deep-work').status, 'completed');
  for (const blocks of [today, tomorrow]) {
    assert.equal(blocks.length, 15);
    assert.ok(blocks.filter(block => block.kind === 'task').length >= 7);
    assert.ok(blocks.filter(block => block.kind === 'event').length >= 7);
    assert.ok(new Set(blocks.map(block => block.modeColor)).size >= 6);
  }
  const placed = tomorrow.filter(block => priorities.includes(block.taskTitle))
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  assert.equal(new Set(placed.map(block => block.modeColor)).size, 3);
  assert.deepEqual(placed.map(block => [block.taskId, block.startTime]), [
    [tasks[1].id, '09:00'], [tasks[2].id, '10:00'], [tasks[3].id, '11:00'],
  ]);
  assert.deepEqual(tasks.slice(1, 4).map(task => task.title), priorities);
  assert.equal(completion.actualWorkMinutes, 202);
  assert.equal(completion.skippedPhases, 0);
  assert.equal(completion.finishedEarly, false);
  assert.equal(notes.length, 8);
  assert.deepEqual(notes.slice(-2).map(note => note.content), captures.map(capture => capture.text));
  for (const note of notes.slice(-2)) {
    assert.equal(note.taskId, tasks[0].id);
    assert.equal(note.folderId, 'research');
    assert.ok(Date.parse(note.createdAt) < Date.parse(completion.endTime));
  }
  assert.equal(stats, '6h 2m');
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
