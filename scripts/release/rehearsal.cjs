// Local-only macOS update rehearsal. The packaged updater is unchanged.
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { Transform, pipeline } = require('node:stream');
const { extractFile } = require('@electron/asar');
const { load } = createRequire(require.resolve('electron-updater'))('js-yaml');

const TEAM = '4BV47RN242';
const BASELINE = '1.0.1';
// 1.0.1 or later: 1.0.0 had no updater.
const UPDATABLE = /^(?:1\.(?:0\.[1-9]\d*|[1-9]\d*\.\d+)|(?:[2-9]|[1-9]\d+)\.\d+\.\d+)$/;
// 1.0.1 was built when releases had their own repository.
const RELEASE_REPOS = ['Control', 'Control-Releases'];
const FEED = Object.freeze({
  provider: 'generic',
  url: 'http://127.0.0.1:41781/',
  updaterCacheDirName: 'control-rehearsal-updater',
});
const ROOT = path.resolve(__dirname, '../..');
const OUTPUT = path.join(ROOT, 'release/update-rehearsal');

function command(name, ...args) {
  return execFileSync(name, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function readApp(app) {
  const contents = path.join(app, 'Contents');
  const resources = path.join(contents, 'Resources');
  const plist = key => command('plutil', '-extract', key, 'raw', path.join(contents, 'Info.plist'));
  const version = plist('CFBundleShortVersionString');
  const metadata = JSON.parse(extractFile(path.join(resources, 'app.asar'), 'package.json').toString());
  if (!UPDATABLE.test(version) || version !== metadata.version ||
      plist('CFBundleIdentifier') !== 'com.control.studyapp' ||
      command('lipo', '-archs', path.join(contents, 'MacOS/Control')) !== 'arm64') {
    throw new Error('Expected a Control arm64 app with matching bundle and packaged versions (1.0.1 or later in 1.x).');
  }
  return { version, feedPath: path.join(resources, 'app-update.yml') };
}

function verifySignature(app, requireTeam) {
  command('codesign', '--verify', '--deep', '--strict', app);
  if (!requireTeam) return;
  const requirement = command('codesign', '-d', '-r-', '--verbose=2', app);
  if (!requirement.includes(`certificate leaf[subject.OU] = "${TEAM}"`)) throw new Error(`Expected the designated requirement for team ${TEAM}.`);
  command('spctl', '--assess', '--type', 'execute', app);
  command('xcrun', 'stapler', 'validate', app);
}

function assertRehearsalFeed(file) {
  const feed = load(fs.readFileSync(file, 'utf8'));
  if (!feed || Object.keys(feed).length !== Object.keys(FEED).length ||
      Object.entries(FEED).some(([key, value]) => feed[key] !== value)) {
    throw new Error('Expected the exact loopback-only rehearsal feed. Stage the app before signing.');
  }
}

function stage(app) {
  if (path.basename(app) !== 'Control.app') throw new Error('Pass a Control.app bundle.');
  const { version, feedPath } = readApp(app);
  verifySignature(app, version === BASELINE);
  const inputFeed = load(fs.readFileSync(feedPath, 'utf8'));
  if (inputFeed?.provider !== 'github' || inputFeed.owner !== 'ibodullosafarovv' ||
      !RELEASE_REPOS.includes(inputFeed.repo)) throw new Error('Expected the original Control release feed on the input app.');
  fs.mkdirSync(OUTPUT, { recursive: true });
  const folder = fs.mkdtempSync(path.join(OUTPUT, `${version}-`));
  const copy = path.join(folder, 'Control.app');
  try {
    command('ditto', app, copy);
    fs.writeFileSync(readApp(copy).feedPath, JSON.stringify(FEED) + '\n');
    fs.writeFileSync(path.join(folder, 'source-revision.txt'),
      version === BASELINE ? 'Verified copy of the distributed 1.0.1 app.\n'
        : `Staging checkout ${command('git', '-C', ROOT, 'rev-parse', 'HEAD')}\n`);
    console.log(`${version} signing input: ${copy}`);
    console.log('The copied bundle now needs a new Developer ID signature.');
  } catch (error) {
    fs.rmSync(folder, { recursive: true, force: true });
    throw error;
  }
}

function sign(app, identity, notary, widget) {
  assertRehearsalFeed(readApp(app).feedPath);
  if (!/^[0-9a-f]{40}$/i.test(identity)) throw new Error('Pass the 40-character certificate SHA-1.');
  const identities = command('security', 'find-identity', '-v', '-p', 'codesigning');
  if (!identities.split('\n').some(line => line.trim().split(/\s+/)[1]?.toUpperCase() === identity.toUpperCase()
    && line.includes('Developer ID Application:') && line.endsWith(`(${TEAM})"`))) {
    throw new Error(`The signer needs a Developer ID Application identity from team ${TEAM}.`);
  }
  execFileSync('/bin/bash', [path.join(ROOT, 'scripts/release/signed.sh'), app, identity, notary, ...(widget ? [widget] : [])],
    { cwd: ROOT, stdio: 'inherit' });
}

async function verifyAssets(folder) {
  const manifest = fs.readFileSync(path.join(folder, 'latest-mac.yml'));
  const info = load(manifest.toString());
  if (!UPDATABLE.test(info?.version ?? '') || info.files?.length !== 1) {
    throw new Error('Expected a manifest for one Control 1.x update ZIP.');
  }
  const zipName = `Control-${info.version}-arm64-mac.zip`;
  const file = info.files[0];
  const zip = path.join(folder, zipName);
  const hash = createHash('sha512');
  let size = 0;
  for await (const chunk of fs.createReadStream(zip)) {
    size += chunk.length;
    hash.update(chunk);
  }
  const digest = hash.digest('base64');
  if (file.url !== zipName || info.path !== zipName || file.size !== size ||
      file.sha512 !== digest || info.sha512 !== digest) {
    throw new Error('Manifest ZIP filename, size or SHA-512 does not match the archive.');
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'control-rehearsal-verify-'));
  try {
    command('ditto', '-x', '-k', zip, scratch);
    const app = path.join(scratch, 'Control.app');
    const { version, feedPath } = readApp(app);
    if (version !== info.version) throw new Error('Signed app version differs from the manifest.');
    assertRehearsalFeed(feedPath);
    verifySignature(app, true);
    console.log(`Verified ${version} · ${TEAM} · ${size} bytes · SHA-512 ${digest}`);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return { manifest, zip, zipName, size, version: info.version };
}

function serve(assets, scenario) {
  const server = http.createServer((request, response) => {
    const pathname = request.url.split('?', 1)[0];
    console.log(`${request.method} ${pathname}`);
    if (request.method !== 'GET') {
      response.writeHead(405).end();
    } else if (pathname === '/latest-mac.yml' && scenario !== 'missing-manifest') {
      response.writeHead(200, { 'Content-Type': 'text/yaml', 'Cache-Control': 'no-store' }).end(assets.manifest);
    } else if (pathname === `/${assets.zipName}` && scenario !== 'missing-zip') {
      response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': assets.size, 'Cache-Control': 'no-store' });
      const stream = fs.createReadStream(assets.zip);
      const finish = error => { if (error && !request.destroyed) console.error(error.message); };
      if (scenario === 'corrupt-zip') {
        let first = true;
        const corrupt = new Transform({
          transform(chunk, _encoding, callback) {
            if (first && chunk.length) {
              chunk[0] ^= 0xff;
              first = false;
            }
            callback(null, chunk);
          },
        });
        pipeline(stream, corrupt, response, finish);
      } else {
        pipeline(stream, response, finish);
      }
    } else {
      response.writeHead(404).end();
    }
  });
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.listen(41781, '127.0.0.1', () => console.log(`Serving ${assets.version} at ${FEED.url} (${scenario})`));
  return server;
}

async function main([action, input, ...args]) {
  if (action === 'stage' && input && !args.length) return stage(path.resolve(input));
  if (action === 'sign' && input && [2, 3].includes(args.length)) return sign(path.resolve(input), ...args);
  if (action === 'verify' && input && !args.length) return verifyAssets(path.resolve(input));
  if (action === 'serve' && input && args.length <= 1) {
    const scenario = args[0] ?? 'healthy';
    if (!['healthy', 'missing-manifest', 'missing-zip', 'corrupt-zip'].includes(scenario)) {
      throw new Error('Choose healthy, missing-manifest, missing-zip, or corrupt-zip.');
    }
    const assets = await verifyAssets(path.resolve(input));
    if (assets.version === BASELINE) throw new Error('Serve a version higher than 1.0.1.');
    return serve(assets, scenario);
  }
  throw new Error(`Usage:
  npm run release:rehearsal -- stage CONTROL_APP
  npm run release:rehearsal -- sign STAGED_APP CERTIFICATE_SHA1 NOTARY_PROFILE [WIDGET_PROFILE]
  npm run release:rehearsal -- verify ARTIFACT_DIRECTORY
  npm run release:rehearsal -- serve ARTIFACT_DIRECTORY [healthy|missing-manifest|missing-zip|corrupt-zip]`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.stderr?.trim() || error.message);
    process.exitCode = 1;
  });
}

module.exports = { serve, UPDATABLE };
