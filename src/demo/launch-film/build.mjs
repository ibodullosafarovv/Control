import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { filmOutput } from './output.mjs';

const project = import.meta.dirname;
const repo = resolve(project, '../../..');
const output = filmOutput;
const standaloneOnly = process.argv.includes('--standalone-only');
const bundle = standaloneOnly
  ? await mkdtemp(resolve(tmpdir(), 'control-film-preview-'))
  : resolve(output, 'preview');
try {
  await mkdir(output, { recursive: true });
  const vite = spawnSync(process.execPath, [
    resolve(repo, 'node_modules/vite/bin/vite.js'), 'build', '--config', resolve(project, 'vite.config.mts'),
    '--configLoader', 'runner', '--outDir', bundle, '--emptyOutDir',
  ], { cwd: repo, stdio: 'inherit' });
  if (vite.status !== 0) throw new Error('The film browser bundle failed to build.');

  let html = await readFile(resolve(bundle, 'index.html'), 'utf8');
  const styles = html.match(/<link rel="stylesheet"[^>]+href="([^"]+)"[^>]*>/);
  const script = html.match(/<script type="module"[^>]+src="([^"]+)"[^>]*><\/script>/);
  if (!styles || !script) throw new Error('Could not locate the preview styles and script.');
  const [css, js] = await Promise.all([
    readFile(resolve(bundle, styles[1]), 'utf8'),
    readFile(resolve(bundle, script[1]), 'utf8'),
  ]);
  html = html.replace(styles[0], () => `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`);
  html = html.replace(script[0], () => `<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>`);
  const file = resolve(output, 'Control-Launch-Preview.html');
  await writeFile(file, html);
  console.log(file);
} finally {
  if (standaloneOnly) await rm(bundle, { recursive: true, force: true });
}
