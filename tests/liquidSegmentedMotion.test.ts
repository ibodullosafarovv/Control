import { describe, expect, it } from 'vitest';
import { measureSegments, positionAtTabCenters, segmentBlend, stepSegmentSpring, tabIndexAtX } from '../src/desktop/components/liquidSegmentedMotion';

describe('liquid segmented motion', () => {
  it('keeps fractional selection and drop edges aligned while a dialog scales in', () => {
    const { centers, widths } = measureSegments({ left: 20.25, width: 90 }, 100, [
      { left: 20.25, width: 35.55 },
      { left: 57.6, width: 52.65 },
    ]);
    expect(centers[0]).toBeCloseTo(19.75);
    expect(widths[1]).toBeCloseTo(58.5);
    expect(centers[1] - widths[1] / 2).toBeCloseTo(41.5);
    expect(tabIndexAtX(40.49, centers, widths)).toBe(0);
    expect(tabIndexAtX(40.51, centers, widths)).toBe(1);
  });

  it('tracks unequal tab widths, including right-to-left layouts', () => {
    expect([-10, 20, 47, 50, 75, 112, 140, 240].map(x =>
      positionAtTabCenters(x, [20, 75, 140]),
    )).toEqual([0, 0, 27 / 55, 30 / 55, 1, 1 + 37 / 65, 2, 2]);
    expect(positionAtTabCenters(105, [140, 75, 20])).toBeCloseTo(35 / 65);
    expect(positionAtTabCenters(200, [50])).toBe(0);
    expect(positionAtTabCenters(0, [])).toBeNull();
  });

  it('commits the tab under a drop even at the wide tab’s edge', () => {
    const centers = [20, 85, 150];
    const widths = [32, 94, 32];
    expect(tabIndexAtX(40, centers, widths)).toBe(1);
    expect(tabIndexAtX(132, centers, widths)).toBe(1);
    expect(tabIndexAtX(133.75, centers, widths)).toBe(2);
    expect(tabIndexAtX(3, centers, widths)).toBeNull();
    expect(tabIndexAtX(170, centers, widths)).toBeNull();
    expect(tabIndexAtX(40, [...centers].reverse(), [...widths].reverse())).toBe(1);
    expect(tabIndexAtX(8, [], [])).toBeNull();
  });

  it('uses adjacent colors continuously across boundaries and reversals', () => {
    expect([0.25, 0.75, 1, 1.5, 0.75].map(position => segmentBlend(position, 3))).toEqual([
      { left: 0, right: 1, mix: 0.25 },
      { left: 0, right: 1, mix: 0.75 },
      { left: 1, right: 2, mix: 0 },
      { left: 1, right: 2, mix: 0.5 },
      { left: 0, right: 1, mix: 0.75 },
    ]);
    expect(segmentBlend(-0.02, 3)).toEqual({ left: 0, right: 1, mix: 0 });
    expect(segmentBlend(2.02, 3)).toEqual({ left: 2, right: 2, mix: 0 });
  });

  it('settles with restrained overshoot and gives the same result across frame rates', () => {
    const start = { position: 0, velocity: 0 };
    const halfway = stepSegmentSpring(start, 1, 0.04);
    expect(halfway.position).toBeGreaterThan(0);
    expect(halfway.position).toBeLessThan(1);

    const slowFrame = stepSegmentSpring(start, 1, 0.26);
    const fastFrames = stepSegmentSpring(halfway, 1, 0.22);
    expect(slowFrame.position).toBeGreaterThan(1);
    expect(slowFrame.position).toBeLessThan(1.02);
    expect(fastFrames.position).toBeCloseTo(slowFrame.position, 10);
    expect(fastFrames.velocity).toBeCloseTo(slowFrame.velocity, 10);

    const settled = stepSegmentSpring(slowFrame, 0, 1);
    expect(settled.position).toBeCloseTo(0, 6);
    expect(settled.velocity).toBeCloseTo(0, 5);
  });
});
