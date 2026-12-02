export const fps = 60;
export const duration = 60;
export const width = 1600;
export const height = 900;
export const appWidth = 1120;
export const appHeight = 710;
export const focusStart = 33;
export const focusEnd = 43;
export const focusNote = 'Research outline\nNext: find supporting sources.';
export const noteTyping = [35.53, 38.63];

export const scenes = [
  { id: 'introduction', start: 0, end: 5, title: 'Make time for what matters.' },
  { id: 'tasks', start: 5, end: 15, title: 'Turn intentions into action.' },
  { id: 'planner', start: 15, end: 24, title: 'Give your work a place in your day.' },
  { id: 'protection', start: 24, end: 33, title: 'Make distraction optional.' },
  { id: 'focus', start: 33, end: 43, title: 'Just you and your work.' },
  { id: 'notes', start: 43, end: 49, title: 'Capture what matters.' },
  { id: 'progress', start: 49, end: 55, title: 'See your progress.' },
  { id: 'end-card', start: 55, end: 60, title: '' },
];

export const titles = ['Write research outline', 'Review lecture notes', 'Practice calculus'];
export const composer = 'input[aria-label="New task"]';
export const note = 'textarea[aria-label="Note content"]';
export const quickNote = '.film-quick-note textarea';
export const priority = 'select[aria-label="Priority for Write research outline"]';
export const taskPicker = 'select[aria-label="Focus task"]';
export const digits = '.focus-duration-digits';
export const cell = '.focus-heatmap-day[aria-pressed="true"]';
export const taskBeats = [
  { move: 4.35, click: 5.25, type: 5.40, submit: 7.04 },
  { move: 7.52, click: 7.70, type: 7.84, submit: 9.27 },
  { move: 9.53, click: 9.72, type: 9.85, submit: 11.23 },
];
export const drags = [
  { task: 0, hour: 9, approach: 14.98, hover: 16.40, grab: 17.00, release: 18.09, confirm: 18.30 },
  { task: 1, hour: 10, approach: 18.33, hover: 18.91, grab: 19.66, release: 20.46, confirm: 20.67 },
  { task: 2, hour: 11, approach: 20.70, hover: 21.24, grab: 22.02, release: 22.70, confirm: 22.91 },
];
export const beats = {
  priorityOpen: 12.04, priorityPick: 13.14, planner: 14.93,
  focus: 23.95, durationClick: 24.72, durationCommit: 25.73,
  taskOpen: 26.56, taskPick: 27.60, strict: 29.42,
  captureNote: 35.08, saveNote: 38.90, done: 40.28, notes: 43.94, reviewNote: 45.13, closeNote: 47.95, stats: 48.98,
};
export const clicks = [
  ...taskBeats.map(beat => beat.click),
  ...drags.flatMap(drag => [drag.grab, drag.release, drag.confirm]),
  ...Object.values(beats).filter(time => ![beats.durationCommit, beats.captureNote, beats.saveNote, beats.closeNote].includes(time)),
  focusStart,
].map(time => Math.round(time * fps) / fps);

export const focusClock = [
  [focusStart, 900], [35.5, 897], [36.4, 855], [37.4, 630],
  [38.4, 330], [39.15, 100], [39.65, 15], [40.4, 5], [41, 2], [focusEnd, 0],
].map(([seconds, remaining]) => [Math.round(seconds * fps) / fps, remaining]);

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

// Keyframes use application-local coordinates for the lens target and canvas
// coordinates for its destination. Scene boundaries share a continuous lens.
export const camera = [
  [0, 560, 355, .98, 800, 925], [2.5, 560, 355, .98, 800, 925],
  [3.92, 560, 335, 1.02, 800, 536], [5.10, 500, 206, 1.44, 800, 463],
  [7.4, 515, 236, 1.34, 800, 474], [10.9, 536, 263, 1.24, 800, 492],
  [12.7, 599, 282, 1.30, 811, 486], [14.85, 560, 336, 1.04, 800, 502],
  [16.1, 495, 345, 1.08, 796, 493], [17.55, 560, 355, 1.09, 800, 508],
  [22.55, 560, 355, 1.09, 800, 508], [23.7, 560, 340, 1.03, 800, 499],
  [24, 560, 315, 1.07, 800, 478], [25.1, 560, 239, 1.29, 800, 473],
  [27.67, 560, 283, 1.25, 800, 474], [28.62, 560, 370, 1.33, 800, 517],
  [29.68, 560, 370, 1.33, 800, 517],
  [30.75, 560, 432, 1.38, 800, 528], [31.3, 560, 432, 1.38, 800, 528],
  [32.58, 560, 263, 1.30, 800, 478], [33, 560, 267, 1.29, 800, 480],
  [35.02, 630, 286, 1.18, 800, 465], [38.98, 630, 286, 1.18, 800, 465],
  [40.15, 560, 357, 1.29, 800, 481], [41, 560, 311, 1.38, 800, 476],
  [42.78, 560, 311, 1.38, 800, 476], [43.73, 560, 321, 1.1, 800, 488],
  [44.88, 560, 323, 1.15, 800, 483], [45.32, 555, 312, 1.24, 800, 450],
  [47.44, 555, 312, 1.24, 800, 450], [48.35, 560, 317, 1.12, 800, 491],
  [49.05, 560, 275, 1.16, 800, 490], [50.8, 564, 248, 1.29, 800, 468],
  [52.10, 655, 424, 1.37, 820, 500], [52.82, 655, 424, 1.37, 820, 500],
  [54.05, 560, 342, 1.06, 800, 488], [55, 560, 342, 1.06, 800, 488],
  [56.55, 560, 355, .80, 800, 478], [57, 560, 355, .78, 800, 478],
];
