import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { filmOutput } from './output.mjs';

const columns = 40;
const rows = 24;
const frameBytes = columns * rows * 3;
const threshold = 14;
const minimumPatch = 9;

// FFmpeg reduces each frame to area-averaged color tiles. A flash departs
// from the frames on both sides and reverses direction across the same tiles.
function pulseDirection(before, middle, after, offset) {
  let reversal = 0;
  let motion = 0;
  let direction = 0;
  for (let channel = offset; channel < offset + 3; channel++) {
    const incoming = middle[channel] - before[channel];
    const outgoing = middle[channel] - after[channel];
    motion += Math.abs(before[channel] - after[channel]);
    if (Math.sign(incoming) === Math.sign(outgoing)) {
      const overlap = Math.min(Math.abs(incoming), Math.abs(outgoing));
      reversal += overlap;
      direction += Math.sign(incoming) * overlap;
    }
  }
  return reversal >= threshold * 3 && motion <= reversal / 3 ? Math.sign(direction) : 0;
}

function largestPatch(before, frames, after) {
  const grid = new Int8Array(columns * rows);
  for (let index = 0; index < grid.length; index++) {
    const direction = pulseDirection(before, frames[0], after, index * 3);
    if (direction && frames.every(frame => pulseDirection(before, frame, after, index * 3) === direction)) {
      grid[index] = direction;
    }
  }
  let largest = 0;
  for (let index = 0; index < grid.length; index++) {
    const direction = grid[index];
    if (!direction) continue;
    const region = [index];
    grid[index] = 0;
    for (let cursor = 0; cursor < region.length; cursor++) {
      const tile = region[cursor];
      const neighbors = [tile - columns, tile + columns];
      if (tile % columns > 0) neighbors.push(tile - 1);
      if (tile % columns < columns - 1) neighbors.push(tile + 1);
      for (const neighbor of neighbors) {
        if (grid[neighbor] !== direction) continue;
        grid[neighbor] = 0;
        region.push(neighbor);
      }
    }
    largest = Math.max(largest, region.length);
  }
  return largest;
}

export async function checkFlicker(path) {
  const decoder = spawn('ffmpeg', [
    '-v', 'error', '-nostdin', '-threads', '4', '-i', path, '-map', '0:v:0',
    '-vf', `scale=${columns}:${rows}:flags=area,format=rgb24`, '-f', 'rawvideo', 'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'inherit'] });
  const done = once(decoder, 'close');
  done.catch(() => {});

  let carry = Buffer.alloc(0);
  let frames = 0;
  const history = [];
  const flashes = [];
  for await (const bytes of decoder.stdout) {
    const chunk = carry.length ? Buffer.concat([carry, bytes]) : bytes;
    let offset = 0;
    for (; offset + frameBytes <= chunk.length; offset += frameBytes) {
      const frame = chunk.subarray(offset, offset + frameBytes);
      history.push(frame);
      frames++;
      if (history.length < 4) continue;

      const [before, first, second, after] = history;
      const single = largestPatch(before, [first], second);
      // Two-frame glitches must reverse across the same tiles in both frames.
      const pair = largestPatch(before, [first, second], after);
      const tiles = Math.max(single, pair);
      if (tiles >= minimumPatch) flashes.push({ frame: frames - 3, tiles });
      history.shift();
    }
    carry = Buffer.from(chunk.subarray(offset));
  }
  const [status] = await done;
  if (status !== 0 || carry.length || frames < 4) throw new Error(`Could not scan ${path}`);
  const last = largestPatch(history[0], [history[1]], history[2]);
  if (last >= minimumPatch) flashes.push({ frame: frames - 2, tiles: last });
  if (flashes.length) {
    throw new Error(`${path}: ${flashes.map(({ frame, tiles }) => `frame ${frame} (${tiles} tiles)`).join(', ')}`);
  }
  console.log(`Scanned all ${frames} frames for transient tile flashes · ${path}`);
}

if (process.argv[1] === resolve(import.meta.filename)) {
  const path = process.argv[2] ?? resolve(filmOutput, 'Control-Launch-4K60.mp4');
  await checkFlicker(path);
}
