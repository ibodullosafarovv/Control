import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

describe('Mac release scripts', () => {
  it('signs the widget with the sandbox entitlements that exist in this repository', () => {
    const script = readFileSync('scripts/embed-widget.js', 'utf8');
    const parts = script.match(/const entitlements = path\.join\(\s*context\.packager\.projectDir,([^)]+)\)/)![1]
      .split(',').map(part => part.trim().replace(/'/g, '')).filter(Boolean);
    expect(existsSync(parts.join('/'))).toBe(true);
  });

  it('can rehearse an update to the version being released', () => {
    const { UPDATABLE } = require('../scripts/release/rehearsal.cjs') as { UPDATABLE: RegExp };
    const { version } = require('../package.json') as { version: string };
    for (const accepted of [version, '1.0.1', '1.0.12', '1.1.0', '1.12.3', '2.0.0', '2.1.3', '10.0.1']) expect(UPDATABLE.test(accepted)).toBe(true);
    for (const refused of ['1.0.0', '0.9.0', '2.0.0-beta', '2.0']) expect(UPDATABLE.test(refused)).toBe(false);
  });
});
