import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = resolve('src/website/v1/public/install.sh');
const digest = 'a'.repeat(64);
const url = 'https://github.com/ibodullosafarovv/Control/releases/download/v1.2.3/Control-arm64.dmg';

function parse(tag: string, assetUrl: string, size: number, approved: Record<string, string> = {}, prerelease = false) {
  const dir = mkdtempSync(join(tmpdir(), 'control-release-test-'));
  try {
    const fixture = join(dir, 'release.json');
    writeFileSync(fixture, JSON.stringify({ tag_name: tag, prerelease, assets: [{ name: 'Control-arm64.dmg',
      browser_download_url: assetUrl, digest: `sha256:${digest}`, size }] }));
    execFileSync('/bin/bash', ['-c', 'source "$1"; parse_release "$2"', 'test', script, fixture], {
      env: { ...process.env, CONTROL_INSTALL_JSON_PARSER: 'perl', ...approved }, stdio: 'pipe',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('installer release identity', () => {
  it('accepts a stable release matching the approved artifact', () => {
    expect(() => parse('v1.2.3', url, 42, {
      CONTROL_INSTALL_APPROVED_TAG: 'v1.2.3', CONTROL_INSTALL_APPROVED_URL: url,
      CONTROL_INSTALL_APPROVED_SHA256: digest, CONTROL_INSTALL_APPROVED_SIZE: '42',
    })).not.toThrow();
  });

  it('rejects changed releases, prerelease tags, wrong artifacts and invalid sizes', () => {
    expect(() => parse('v1.2.3', url, 42, { CONTROL_INSTALL_APPROVED_TAG: 'v1.2.4' })).toThrow();
    expect(() => parse('v1.2.3-beta', url, 42)).toThrow();
    expect(() => parse('ibctrl-v1.2.3', url, 42)).toThrow();
    expect(() => parse('v1.2.3', url, 42, {}, true)).toThrow();
    expect(() => parse('v1.2.3', url.replace('v1.2.3/', 'v1.2.4/'), 42)).toThrow();
    expect(() => parse('v1.2.3', url, 0)).toThrow();
  });
});
