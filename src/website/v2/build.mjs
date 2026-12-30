/* Packs the page, its fonts and scripts into one file: dist/index.html */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const path = name => fileURLToPath(new URL(name, import.meta.url));
const text = name => readFileSync(path(name), 'utf8');
const inline = (name, type) => `data:${type};base64,${readFileSync(path(name)).toString('base64')}`;
/** Replace exactly one match, so a renamed tag fails the build instead of the page. */
function swap(source, pattern, value) {
  if (source.match(new RegExp(pattern.source, 'g'))?.length !== 1) throw new Error(`Expected one match for ${pattern}`);
  return source.replace(pattern, () => value);
}

const bundle = await build({
  input: path('src/all.js'), write: false,
  transform: { jsx: { runtime: 'automatic' }, define: { 'process.env.NODE_ENV': '"production"' } },
  output: { format: 'esm', minify: true, codeSplitting: false },
});
const script = bundle.output[0].code.replaceAll('</script', '<\\/script');
const css = text('src/all.css').replace(/url\(\.\.\/(fonts\/[^)]+)\)/g, (_, font) => `url(${inline(font, 'font/woff2')})`);

let page = text('src/index.html');
page = swap(page, /\.\.\/icon\.svg/, inline('icon.svg', 'image/svg+xml'));
page = swap(page, /<link rel="stylesheet"[^>]*>/, `<style>\n${css}\n</style>`);
page = swap(page, /<script type="module" src="[^"]*"><\/script>/, `<script type="module">\n/*! ui-layouts parts:\n${text('src/ui/LICENSE')}*/\n${script}\n</script>`);
mkdirSync(path('dist'), { recursive: true });
writeFileSync(path('dist/index.html'), page);
console.log(`dist/index.html ${(page.length / 1e6).toFixed(2)} MB`);
