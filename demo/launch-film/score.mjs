import { clicks, duration, focusEnd, beats } from './timeline.mjs';

export const sampleRate = 48000;
const tau = Math.PI * 2;
const tone = midi => 440 * 2 ** ((midi - 69) / 12);
const fade = (time, length) => Math.sin(Math.min(1, Math.max(0, time / length)) * Math.PI / 2);

// An original score made of sustained sine partials, felt plucks and
// short resonant taps. All note times are relative to the film's first frame.
export function score() {
  const channels = [new Float32Array(sampleRate * duration), new Float32Array(sampleRate * duration)];
  function voice(start, length, hz, gain, pan, kind) {
    const attack = kind === 'pad' ? 1.75 : kind === 'tap' ? .003 : .024;
    const release = kind === 'pad' ? 2.7 : kind === 'tap' ? .042 : Math.min(1.4, length * .6);
    const first = Math.round(start * sampleRate);
    const count = Math.min(Math.ceil(length * sampleRate), channels[0].length - first);
    const left = Math.sqrt((1 - pan) * .5);
    const right = Math.sqrt((1 + pan) * .5);
    for (let i = 0; i < count; i++) {
      const t = i / sampleRate;
      const phase = tau * hz * t;
      const envelope = fade(t, attack) * fade(length - t, release);
      const signal = kind === 'pad' ? (.76 * Math.sin(phase) + .18 * Math.sin(phase * 1.003) + .06 * Math.sin(phase * 2))
        * (.90 + .10 * Math.sin(tau * .17 * t + hz)) : kind === 'tap'
        ? (Math.sin(phase * Math.exp(-t * 4)) * .58 + Math.sin(phase * 1.73) * .24) * Math.exp(-t * 57)
        : (.82 * Math.sin(phase) + .11 * Math.sin(phase * 2.002) * Math.exp(-t * 4) + .07 * Math.sin(phase * 3.01)) * Math.exp(-t * .85);
      const value = signal * envelope * gain;
      channels[0][first + i] += value * left;
      channels[1][first + i] += value * right;
    }
  }

  const chords = [
    [0, 9, [45, 52, 59, 64], .048], [7.3, 9.5, [43, 50, 57, 64], .047],
    [15, 10.7, [41, 48, 55, 60, 64], .047], [23.9, 10.8, [43, 50, 55, 59, 62], .05],
    [32.6, 11.6, [45, 52, 59, 64], .027], [42.75, 8, [41, 48, 57, 64], .044],
    [49, 9, [43, 50, 59, 62, 67], .045], [55.4, 4.60, [45, 52, 57, 60, 64, 69], .049],
  ];
  for (const [start, length, notes, gain] of chords) {
    notes.forEach((note, index) => voice(start, length, tone(note), gain / Math.sqrt(index + 1), (index % 3 - 1) * .36, 'pad'));
  }

  const motif = [
    [1.18, 64], [2.63, 69], [4.30, 71], [5.82, 76], [7.59, 74], [10.03, 69],
    [13.30, 71], [15.26, 72], [17.97, 76], [20.76, 72], [23.25, 67], [24.18, 71],
    [27.15, 74], [beats.strict, 79], [31.35, 71], [33.07, 64], [38.31, 69],
    [44.30, 72], [46.60, 76], [48.44, 81], [49.24, 79], [51.76, 74],
    [54.10, 71], [55.75, 69], [57.05, 76], [57.37, 81],
  ];
  for (const [start, note] of motif) {
    voice(start, 2.3, tone(note), .108, note % 2 ? -.27 : .27, 'pluck');
    voice(start + .154, 1.9, tone(note), .027, note % 2 ? .52 : -.52, 'pluck');
  }
  for (const [index, time] of clicks.entries()) {
    voice(time, .074, 310 + index % 4 * 55, .116, .01, 'tap');
  }
  [72, 76, 81].forEach((note, i) => voice(focusEnd + i * .08, 2.4, tone(note), .145 / Math.sqrt(i + 1), (i - 1) * .48, 'pluck'));
  channels.forEach(samples => {
    for (let i = 0; i < samples.length; i++) samples[i] *= fade(i / sampleRate, .45) * fade((samples.length - i - 1) / sampleRate, 1.6);
  });
  return channels;
}
