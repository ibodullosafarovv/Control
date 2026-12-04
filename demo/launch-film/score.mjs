import { clicks, drags, duration, focusEnd, focusStart, fps } from './timeline.mjs';

export const sampleRate = 48000;
const tau = Math.PI * 2;
const frequency = note => 440 * 2 ** ((note - 69) / 12);
const fade = (time, length) => Math.sin(Math.min(1, Math.max(0, time / length)) * Math.PI / 2);

export function decodeEffect(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const size = view.getUint32(offset + 4, true);
    if (view.getUint32(offset) === 0x64617461) {
      const samples = new Float32Array(size / 2);
      for (let index = 0; index < samples.length; index++) {
        samples[index] = view.getInt16(offset + 8 + index * 2, true) / 32768;
      }
      return samples;
    }
    offset += 8 + size + (size & 1);
  }
  throw new Error('Missing PCM data in an interface sound');
}

// The reference opening informs the rounded bass, softly sliding synth tones
// and space between cues. The notes, arrangement and performance are original.
export function score(effects) {
  const channels = [new Float32Array(sampleRate * duration), new Float32Array(sampleRate * duration)];

  function mix(start, length, pan, getSample) {
    const first = Math.round(start * sampleRate);
    const count = Math.min(Math.ceil(length * sampleRate), channels[0].length - first);
    const left = Math.sqrt((1 - pan) * .5);
    const right = Math.sqrt((1 + pan) * .5);
    for (let index = 0; index < count; index++) {
      const value = getSample(index / sampleRate, index);
      channels[0][first + index] += value * left;
      channels[1][first + index] += value * right;
    }
  }

  function synth(start, length, note, gain, pan, voice, drift = 0) {
    const carrier = tau * frequency(note);
    const attack = voice === 'air' ? .92 : voice === 'bass' ? .11 : .067;
    const release = voice === 'air' ? 1.6 : voice === 'bass' ? .48 : .76;
    mix(start, length, pan, time => {
      const phase = carrier * time + drift * (1 - Math.exp(-time * 3.6));
      const envelope = fade(time, attack) * fade(length - time, release);
      let signal;
      if (voice === 'air') {
        signal = .58 * Math.sin(phase) + .30 * Math.sin(phase * 1.0017)
          + .12 * Math.sin(phase * 2 + .12 * Math.sin(tau * .35 * time));
      } else if (voice === 'bass') {
        signal = (.81 * Math.sin(phase) + .15 * Math.sin(2 * phase) + .04 * Math.sin(3 * phase))
          * Math.exp(-time * .42);
      } else {
        const bloom = .53 * Math.exp(-time * 2.3) * Math.sin(2 * phase);
        signal = (.78 * Math.sin(phase + bloom) + .22 * Math.sin(phase * 1.002)) * Math.exp(-time * .83);
      }
      return envelope * gain * signal;
    });
  }

  const harmony = [
    [0, 5.8, 45, [57, 61, 64, 71]], [4.8, 5.8, 42, [54, 57, 61, 64]],
    [9.6, 5.8, 47, [54, 57, 62, 66]], [14.4, 5.8, 43, [55, 59, 62, 66]],
    [19.2, 5.8, 50, [54, 57, 61, 64]], [24, 5.8, 45, [55, 57, 61, 64]],
    [28.8, 5.8, 42, [54, 57, 61, 64]], [33.6, 5.8, 47, [54, 57, 62, 66]],
    [38.4, 5.8, 43, [55, 59, 62, 66]], [43.2, 5.8, 50, [54, 57, 61, 64]],
    [48, 5.8, 45, [55, 57, 61, 69]], [52.8, 5.7, 43, [55, 59, 62, 66]],
    [57.15, 5.25, 47, [54, 57, 62, 66]], [61.5, 2.5, 50, [54, 57, 62, 69]],
  ];
  for (const [start, length, bass, notes] of harmony) {
    const focus = start >= focusStart && start < focusEnd;
    const level = focus ? .63 : 1;
    notes.forEach((note, index) => {
      synth(start + index * .11, length - index * .11, note, level * .041 / Math.sqrt(index + 1),
        [-.53, .42, -.25, .28][index], 'air');
    });
    synth(start + .35, start > 56 ? 2.4 : 1.75, bass, level * .111, 0, 'bass', -1.7);
    if (start < 53 && !focus) synth(start + 2.75, 1.65, bass + 7, .057, -.17, 'bass', -2.2);
  }

  const melody = [
    [.62, 64], [1.86, 69], [3.50, 71], [5.22, 69], [7.42, 66],
    [9.92, 62], [11.16, 66], [12.88, 69], [15.03, 71], [17.05, 66],
    [19.58, 61], [21.30, 64], [24.13, 69], [26.62, 71], [29.55, 73], [31.40, 69],
    [34.2, 66], [37.16, 62], [41.22, 66], [44.04, 69], [46.61, 76],
    [49.41, 73], [51.64, 71], [53.85, 66], [56.70, 69], [58.44, 74], [61.85, 74],
  ];
  for (const [start, note] of melody) {
    const pan = note % 2 ? -.29 : .29;
    const level = start >= focusStart && start < focusEnd ? .60 : 1;
    synth(start, 1.92, note, .121 * level, pan, 'glass', 3.8);
    synth(start + .248, 1.7, note, .030 * level, -pan * 1.55, 'glass', 3.8);
    synth(start + .496, 1.1, note, .012 * level, pan * 1.35, 'glass', 3.8);
  }

  const onFrame = time => Math.round(time * fps) / fps;
  const drops = new Set(drags.map(drag => onFrame(drag.release)));
  const confirms = new Set(drags.map(drag => onFrame(drag.confirm)));
  function insert(time, clip, gain, pan = 0) {
    mix(time, clip.length / sampleRate, pan, (_, index) => clip[index] * gain);
  }
  for (const time of clicks) {
    if (drops.has(time)) insert(time, effects.drop, .24, .06);
    else insert(time, effects.click, confirms.has(time) ? .14 : time === focusStart ? .31 : .21);
  }
  insert(focusEnd, effects.complete, .22);
  channels.forEach(samples => {
    for (let index = 0; index < samples.length; index++) {
      const envelope = fade(index / sampleRate, .30) * fade((samples.length - index - 1) / sampleRate, 1.42);
      samples[index] = Math.tanh(1.42 * samples[index] * envelope);
    }
  });
  return channels;
}
