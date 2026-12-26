const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Arch, Platform, build } = require('electron-builder');
const { build: config, version } = require('../package.json');

const output = config.directories.output;

async function packageWindows() {
  const args = process.argv.slice(2);
  const unpacked = args.includes('--dir');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--publish' && args[i + 1] === 'never') { i++; continue; }
    if (!['--dir', '--x64', '--publish=never'].includes(args[i])) {
      throw new Error('Windows packaging supports only --dir, --x64 and --publish never.');
    }
  }
  const artifacts = await build({
    targets: Platform.WINDOWS.createTarget(unpacked ? 'dir' : null, Arch.x64),
    publish: 'never',
  });

  // The NSIS launchers can be 32-bit even when the embedded app is x64.
  const folder = path.join(output, 'win-unpacked');
  const exe = fs.openSync(path.join(folder, 'Control.exe'), 'r');
  try {
    const header = Buffer.alloc(4096);
    fs.readSync(exe, header);
    assert.equal(header.toString('ascii', 0, 2), 'MZ');
    const pe = header.readUInt32LE(0x3c);
    assert.equal(header.readUInt32LE(pe), 0x4550, 'Missing PE header');
    assert.equal(header.readUInt16LE(pe + 4), 0x8664, 'Expected an x64 Control.exe');
  } finally {
    fs.closeSync(exe);
  }
  assert(fs.statSync(path.join(folder, 'resources', 'app.asar')).size > 0);
  if (unpacked) return;

  const checksums = [];
  for (const kind of ['setup', 'portable']) {
    const name = `Control-${version}-windows-x64-${kind}.exe`;
    const file = artifacts.find(item => path.basename(item) === name);
    assert(file, `Missing Windows artifact: ${name}`);
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    checksums.push(`${hash.digest('hex')}  ${name}\n`);
  }
  fs.writeFileSync(path.join(output, 'SHA256SUMS-windows.txt'), checksums.join(''));
}

packageWindows().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
