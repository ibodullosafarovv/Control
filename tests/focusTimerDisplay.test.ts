import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FocusTimerDisplay } from '../src/components/FocusTimerDisplay';

describe('Focus timer display', () => {
  it('shows the supplied time and clamps orbital progress to the phase range', () => {
    const render = (progress: number) => renderToStaticMarkup(createElement(FocusTimerDisplay, {
      secondsLeft: 125,
      progress,
      accent: '#777777',
    }));
    expect(render(0.25)).toContain('aria-label="02:05"');
    expect(render(0.25)).toContain('stroke-dashoffset:0.75');
    expect(render(-1)).toContain('stroke-dashoffset:1');
    expect(render(2)).toContain('stroke-dashoffset:0');
    expect(render(0.25)).toContain('aria-label="Session phase progress"');
  });
});
