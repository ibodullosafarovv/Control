import { describe, expect, it, vi } from 'vitest';
import { calmProgress, fillLogo } from '../services/electron/dockProgress';

const size = 256;
/** A white icon with a black ring where the logo's C is. */
function icon() {
  const data = Buffer.alloc(size * size * 4, 255);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const distance = Math.hypot(x - 125, y - 128);
    if (distance > 36 && distance < 55) data.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
  }
  return data;
}
const shade = (data: Buffer, x: number, y: number) => data[(y * size + x) * 4];
const [bottom, left, top] = [[125, 173], [80, 128], [125, 83]];

describe('the logo in the Dock', () => {
  it('fills clockwise from its lower end', () => {
    const fill = (progress: number) => {
      const out = fillLogo({ data: icon(), width: size, height: size }, progress);
      return [bottom, left, top].map(([x, y]) => shade(out, x, y) === 0);
    };
    expect(fill(0)).toEqual([false, false, false]);
    expect(fill(.3)).toEqual([true, false, false]);
    expect(fill(.6)).toEqual([true, true, false]);
    expect(fill(1)).toEqual([true, true, true]);
  });

  it('leaves the source and everything outside the C alone', () => {
    const data = icon();
    const out = fillLogo({ data, width: size, height: size }, 0);
    expect(data.equals(icon())).toBe(true);
    expect(shade(out, 125, 128)).toBe(255);
    expect(shade(out, 5, 5)).toBe(255);
  });

  it('is redrawn rarely, but starts, restarts and ends at once', () => {
    let time = 0;
    const show = vi.fn();
    const pass = calmProgress(show, () => time);
    pass(null);
    pass(0);
    time = 5_000; pass(.1);
    time = 10_000; pass(.2);
    time = 11_000; pass(0);
    time = 12_000; pass(null);
    expect(show.mock.calls.flat()).toEqual([0, .2, 0, null]);
  });
});
