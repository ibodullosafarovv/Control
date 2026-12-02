export const fps = 60;
export const duration = 60;
export const width = 1600;
export const height = 900;
export const appWidth = 1120;
export const appHeight = 710;
export const focusStart = 33;
export const focusEnd = 43;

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
  { task: 0, hour: 9, approach: 14.98, hover: 15.88, grab: 16.43, release: 17.62, confirm: 17.98 },
  { task: 1, hour: 10, approach: 18.02, hover: 18.60, grab: 19.13, release: 20.17, confirm: 20.48 },
  { task: 2, hour: 11, approach: 20.52, hover: 21.08, grab: 21.57, release: 22.56, confirm: 22.86 },
];
export const beats = {
  priorityOpen: 12.04, priorityPick: 13.14, planner: 14.93,
  focus: 23.95, durationClick: 24.72, durationCommit: 25.73,
  taskOpen: 26.56, taskPick: 27.60, strict: 29.42,
  done: 40.32, notes: 43.94, newNote: 44.79, saveNote: 47.64, stats: 48.98,
};
export const clicks = [
  ...taskBeats.map(beat => beat.click),
  ...drags.flatMap(drag => [drag.grab, drag.release, drag.confirm]),
  ...Object.values(beats).filter(time => time !== beats.durationCommit && time !== beats.saveNote),
  focusStart,
].map(time => Math.round(time * fps) / fps);

export const focusClock = [
  [33, 900], [35, 898], [36, 895], [36.77, 720], [37.43, 540],
  [38.09, 360], [38.75, 180], [39.5, 15], [40.5, 14], [41, 2], [43, 0],
].map(([seconds, remaining]) => [Math.round(seconds * fps) / fps, remaining]);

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
  [35.97, 560, 293, 1.43, 800, 464], [39.37, 560, 293, 1.43, 800, 464],
  [40.15, 560, 357, 1.29, 800, 481], [41, 560, 311, 1.38, 800, 476],
  [42.78, 560, 311, 1.38, 800, 476], [43.73, 560, 321, 1.1, 800, 488],
  [44.88, 560, 323, 1.15, 800, 483], [45.32, 555, 312, 1.24, 800, 450],
  [47.44, 555, 312, 1.24, 800, 450], [48.35, 560, 317, 1.12, 800, 491],
  [49.05, 560, 275, 1.16, 800, 490], [50.8, 564, 248, 1.29, 800, 468],
  [52.10, 655, 424, 1.37, 820, 500], [52.82, 655, 424, 1.37, 820, 500],
  [54.05, 560, 342, 1.06, 800, 488], [55, 560, 342, 1.06, 800, 488],
  [56.55, 560, 355, .80, 800, 478], [57, 560, 355, .78, 800, 478],
];
