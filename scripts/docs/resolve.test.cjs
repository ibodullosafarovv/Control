const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {localTarget,validateLink}=require('./resolve.cjs');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'control-docs-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'docs'));
  fs.writeFileSync(path.join(root,'README.md'),'# Home');
  fs.writeFileSync(path.join(root,'docs','Guide.md'),'# Getting started\n## Café');
  fs.writeFileSync(path.join(root,'docs','A B.md'),'# Space');
  return root;
}
test('external URLs are ignored without making network requests',()=>{
  assert.equal(localTarget('https://example.com/guide'),null);
  assert.equal(localTarget('mailto:hello@example.com'),null);
});
test('relative links and encoded filenames resolve',t=>{
  const root=fixture(t);
  assert.equal(validateLink(root,'README.md','docs/Guide.md#getting-started'),null);
  assert.equal(validateLink(root,'docs/Guide.md','../README.md#home'),null);
  assert.equal(validateLink(root,'docs/Guide.md','#caf%C3%A9'),null);
  assert.equal(validateLink(root,'README.md','docs/A%20B.md'),null);
});
test('missing paths, incorrect filename case and unknown anchors fail',t=>{
  const root=fixture(t);
  assert.match(validateLink(root,'README.md','docs/missing.md'),/Missing target/);
  assert.match(validateLink(root,'README.md','docs/guide.md'),/filename case/);
  assert.match(validateLink(root,'README.md','docs/Guide.md#unknown'),/Missing Markdown heading/);
});
test('path escape and invalid encodings fail explicitly',t=>{
  const root=fixture(t);
  assert.match(validateLink(root,'README.md','../outside.md'),/leaves/);
  assert.match(validateLink(root,'README.md','bad%ZZ'),/Malformed/);
  assert.match(validateLink(root,'README.md','/absolute.md'),/relative/);
});
