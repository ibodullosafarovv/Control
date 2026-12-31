import { expect, it } from 'vitest';
import { rubber, settle, turns } from '../src/desktop/hooks/swipeStrip';

it('turns the page for a flick or a long drag, not for a short one', () => {
  expect(turns(80, 1.8, 1200)).toBe(true);
  expect(turns(400, 0, 1200)).toBe(true);
  expect(turns(150, 0, 1200)).toBe(false);
  // Pushed one way, then thrown back.
  expect(turns(400, -3, 1200)).toBe(false);
});

it('settles without passing its target, however fast the hand was', () => {
  for (const [from, target, velocity] of [[200, 1200, 9], [1000, 0, -9], [200, 0, 2], [600, 1200, 0]]) {
    const path = settle(from, target, velocity);
    expect(path(0)).toBeCloseTo(from);
    const side = Math.sign(from - target);
    for (let time = 0; time <= 1200; time += 8) expect((path(time) - target) * side).toBeGreaterThanOrEqual(-1e-6);
    expect(path(1200)).toBe(target);
  }
});

it('gives less the further it is pulled past the end', () => {
  expect(rubber(-60)).toBe(-22.5);
  expect(rubber(5000)).toBeLessThan(90);
});
