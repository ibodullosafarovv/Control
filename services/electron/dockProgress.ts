/** Pixels as nativeImage gives them: four bytes each, colour first and opacity last. */
interface Bitmap { data: Buffer; width: number; height: number }

/** The C of the app icon, measured on its 1024 px canvas. */
const ICON = 1024;
const CENTER = { x: 500, y: 512 };
const INNER = 134;
const OUTER = 231;
/** Half of the gap on the right, up to the tips of the rounded ends. */
const GAP = 37;
/** Plain background beside the C. It has the same shade as the C's own row. */
const BESIDE = 250;
/** How much of the C still shows where it is empty. */
const EMPTY = .2;
/** Redrawing the Dock icon is not free, and nobody watches it second by second. */
const REST_MS = 10_000;

/** The icon with its C filled up to `progress`, clockwise from its lower end. */
export function fillLogo({ data, width, height }: Bitmap, progress: number): Buffer {
  const out = Buffer.from(data);
  const scale = width / ICON;
  const [cx, cy] = [CENTER.x * scale, CENTER.y * scale];
  const outer = OUTER * scale;
  for (let y = Math.max(0, Math.floor(cy - outer)); y <= Math.min(height - 1, cy + outer); y += 1) {
    const beside = (y * width + Math.round(BESIDE * scale)) * 4;
    for (let x = Math.max(0, Math.floor(cx - outer)); x <= Math.min(width - 1, cx + outer); x += 1) {
      const [dx, dy] = [x - cx, y - cy];
      const distance = Math.hypot(dx, dy);
      if (distance < INNER * scale || distance > outer) continue;
      const angle = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
      if (angle < GAP || angle > 360 - GAP) continue;
      // The edge of the filling is one pixel soft.
      const past = (angle - GAP - progress * (360 - 2 * GAP)) * Math.PI / 180 * distance;
      const empty = Math.min(1, Math.max(0, past + .5)) * (1 - EMPTY);
      if (!empty) continue;
      const at = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        out[at + channel] = Math.round(data[at + channel] * (1 - empty) + data[beside + channel] * empty);
      }
    }
  }
  return out;
}

/**
 * Passes progress on at most once every ten seconds, but the start, the end
 * and anything that goes backwards, such as a new cycle, at once.
 */
export function calmProgress(show: (progress: number | null) => void, now: () => number = Date.now) {
  let shown: number | null = null;
  let at = 0;
  return (progress: number | null) => {
    if (progress === shown) return;
    if (progress !== null && shown !== null && progress > shown && now() - at < REST_MS) return;
    shown = progress;
    at = now();
    show(progress);
  };
}
