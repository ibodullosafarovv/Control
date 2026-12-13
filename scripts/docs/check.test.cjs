const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {check}=require('./check.cjs');
test('checker reports source line and target for each failure',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'control-check-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'README.md'),'# Home\n[Valid](#home)\n[Broken](missing.md)\n');
  const result=check(root,['README.md']);
  assert.equal(result.checked,2);
  assert.deepEqual(result.failures,[{file:'README.md',line:3,target:'missing.md',message:'Missing target or incorrect filename case'}]);
});
test('checker detects absent documents from its scope',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'control-scope-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const result=check(root,['missing.md']);
  assert.equal(result.failures.length,1);
  assert.match(result.failures[0].message,/Missing scoped document/);
});
