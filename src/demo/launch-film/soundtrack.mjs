import { readFile } from 'node:fs/promises';
import { decodeEffect, score, sampleRate } from './score.mjs';

export async function soundtrack() {
  const clips = await Promise.all(['click', 'drop', 'complete'].map(name =>
    readFile(new URL(`./audio/${name}.wav`, import.meta.url)),
  ));
  const [click, drop, complete] = clips.map(decodeEffect);
  const [left, right] = score({ click, drop, complete });
  const data = Buffer.alloc(44 + left.length * 4);
  data.write('RIFF', 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(sampleRate, 24);
  data.writeUInt32LE(sampleRate * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(left.length * 4, 40);
  for (let i = 0; i < left.length; i++) {
    data.writeInt16LE(Math.round(left[i] * 32767), 44 + i * 4);
    data.writeInt16LE(Math.round(right[i] * 32767), 46 + i * 4);
  }
  return data;
}
