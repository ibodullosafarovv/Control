// Inspect both the bundle and its ASAR without printing potentially sensitive data.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const asar = require('@electron/asar');
const [app, work] = process.argv.slice(2);
const hash = crypto.createHash('sha256');
const forbiddenName = /(^|\/)(\.env(?:\.[^/]*)?|[^/]+\.(?:p12|pfx|pem|key|mobileprovision|provisionprofile)|[^/]+\.(?:ts|tsx))$/i;
const secret = /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9_]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b|\bAKIA[0-9A-Z]{16}\b|\bya29\.[A-Za-z0-9_-]{30,}\b|\b1\/[A-Za-z0-9_-]{40,}\b/;
function fail(p, reason) { console.error(`Inspection failed (${reason}): ${p}`); process.exit(1); }
function scanFile(p, label) {
  if (forbiddenName.test(label)) fail(label, 'prohibited file');
  const st = fs.statSync(p);
  if (st.size > 20 * 1024 * 1024) return;
  const b = fs.readFileSync(p);
  if (b.includes(0)) return;
  const text = b.toString('utf8');
  if (secret.test(text) || /(?:SUPABASE_SERVICE_ROLE_KEY|BACKEND_ADMIN_TOKEN|NOTARY_PASSWORD|APPLE_APP_SPECIFIC_PASSWORD)\s*[=:]\s*['"][^'"\s]{12,}['"]/i.test(text)) fail(label, 'credential pattern');
  if (label.endsWith('.map')) {
    try { const m = JSON.parse(text); if (m.sourcesContent?.some(x => x)) fail(label, 'source embedded in source map'); }
    catch (e) { if (e instanceof SyntaxError) fail(label, 'invalid source map'); throw e; }
  }
}
function walk(root, dir, fingerprint) {
  for (const entry of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, entry), relative = path.relative(root, p).split(path.sep).join('/');
    const st = fs.lstatSync(p);
    if (fingerprint) hash.update(`${relative}\0${st.mode & 0o7777}\0`);
    if (st.isSymbolicLink()) { if (fingerprint) hash.update(`link:${fs.readlinkSync(p)}\0`); }
    else if (st.isDirectory()) walk(root, p, fingerprint);
    else if (st.isFile()) {
      if (fingerprint) { const fd=fs.openSync(p,'r'), buf=Buffer.allocUnsafe(1024*1024); let n; while ((n=fs.readSync(fd,buf,0,buf.length,null))) hash.update(buf.subarray(0,n)); fs.closeSync(fd); hash.update('\0'); }
      if (!p.endsWith('.asar')) scanFile(p, relative);
    } else fail(relative, 'unsupported file type');
  }
}
walk(app, app, true);
const archive = path.join(app, 'Contents/Resources/app.asar');
if (!fs.existsSync(archive)) fail('app.asar', 'missing archive');
const extracted = fs.mkdtempSync(path.join(work, 'asar-'));
try { asar.extractAll(archive, extracted); walk(extracted, extracted, false); }
finally { fs.rmSync(extracted, {recursive:true, force:true}); }
console.log(hash.digest('hex'));
