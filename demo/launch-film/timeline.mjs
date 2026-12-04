export const fps = 60;
export const duration = 64;
export const width = 1600;
export const height = 900;
export const appWidth = 1120;
export const appHeight = 710;
export const focusStart = 12;
export const focusEnd = 28;
export const workMinutes = 150;

export const scenes = [
  { id: 'planner', start: 0, end: 7, title: 'One last session.' },
  { id: 'handoff', start: 7, end: 14, title: 'Rest ends. Focus begins.' },
  { id: 'focus', start: 14, end: 29, title: 'Late-night deep work.' },
  { id: 'notes', start: 29, end: 36, title: 'Keep the thread.' },
  { id: 'progress', start: 36, end: 43, title: 'A full day of focus.' },
  { id: 'tasks', start: 43, end: 49, title: 'What’s next?' },
  { id: 'tomorrow', start: 49, end: 60, title: 'Make a plan for tomorrow.' },
  { id: 'plan', start: 60, end: 61, title: 'Tomorrow is set.' },
  { id: 'end-card', start: 61, end: duration, title: '' },
];

export const quickNote = '.film-quick-note textarea';
export const note = 'textarea[aria-label="Note content"]';
export const captures = [
  { open: 14.3, start: 14.96, end: 18.25, save: 18.52, title: 'Research outline', text: 'Research outline\nVerify two sources tomorrow.' },
  { open: 19.17, start: 19.60, end: 21.82, save: 22.07, title: 'Follow-up', text: 'Follow-up\nSave quotes for the draft.' },
];

export const priorities = ['Verify sources', 'Draft introduction', 'Review lecture notes'];
export const drags = [
  { task: 0, hour: 9, approach: 52.5, hover: 53.36, grab: 54.04, release: 55.15, confirm: 55.40 },
  { task: 1, hour: 10, approach: 55.43, hover: 56.27, grab: 56.75, release: 57.53, confirm: 57.73 },
  { task: 2, hour: 11, approach: 57.76, hover: 58.45, grab: 58.89, release: 59.65, confirm: 59.85 },
];
export const beats = {
  focus: 7, done: 25.8, notes: 29, reviewNote: 33.04, closeNote: 35.2,
  stats: 36, tasks: 43, planner: 49, week: 50.35, tomorrow: 52.26,
};
const onFrame = time => Math.round(time * fps) / fps;
export const clicks = [
  ...Object.entries(beats).filter(([name]) => name !== 'closeNote').map(([, time]) => time),
  ...drags.flatMap(drag => [drag.grab, drag.release, drag.confirm]),
].map(onFrame);
export const focusClock = [
  [focusStart, workMinutes * 60], [22.65, workMinutes * 60 - 11],
  [22.67, 6], [focusEnd - 2, 2], [focusEnd, 0],
].map(([time, remaining]) => [onFrame(time), remaining]);

export function typingFrames(start, end, text) {
  const weights = [...text].map((character, index) =>
    character === '\n' ? 4.50 : character === ' ' ? 1.60 : [.77, 1.06, .94, 1.17, .81][index % 5]);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let position = 0;
  return weights.map(weight => {
    position += weight;
    return Math.round((start + (end - start) * position / total) * fps);
  });
}

// App-local anchor and stage destination for each camera keyframe.
export const camera = [
  [0, 560, 355, .98, 800, 490], [2.4, 560, 355, 1.03, 800, 490],
  [6.85, 560, 350, 1.06, 800, 486], [7.6, 560, 327, 1.12, 800, 478],
  [13.7, 560, 327, 1.12, 800, 478], [14.55, 603, 300, 1.17, 800, 477],
  [22.4, 603, 300, 1.17, 800, 477], [22.65, 560, 328, 1.24, 800, 476],
  [27.9, 560, 318, 1.24, 800, 472], [29, 560, 352, 1.03, 800, 487],
  [35.4, 560, 342, 1.08, 800, 480], [36, 560, 340, 1.05, 800, 477],
  [37.9, 560, 248, 1.19, 800, 451], [42.55, 560, 261, 1.16, 800, 459],
  [43, 560, 342, 1.01, 800, 481], [48.6, 560, 342, 1.01, 800, 481],
  [49.3, 560, 350, 1.04, 800, 485], [51.9, 560, 345, 1.04, 800, 485],
  [52.5, 560, 345, 1.04, 800, 485], [60.45, 560, 338, 1.05, 800, 478],
  [62, 560, 354, .97, 800, 480],
];
