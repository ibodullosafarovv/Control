const assert = require('node:assert/strict');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const ts = require('typescript');
const read = p => fs.readFileSync(p,'utf8');
let n=0;
for(const file of fs.readdirSync('src',{recursive:true}).filter(x=>/\.tsx?$/.test(x))){
  const source=ts.createSourceFile(file,read('src/'+file),ts.ScriptTarget.Latest,true);
  assert.equal(source.parseDiagnostics.length,0,`${file}: ${source.parseDiagnostics.map(d=>d.messageText).join(', ')}`);n++;
}
for(const file of [...fs.readdirSync('public/assets').filter(x=>x.endsWith('.js')).map(x=>'public/assets/'+x),'src/tour.js','import-legal.mjs','check-legal.mjs'])execFileSync(process.execPath,['--check',file]);
const validation = ts.transpileModule(read('src/services/demoValidation.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const mod={exports:{}};new Function('exports','module',validation)(mod.exports,mod);
for(const min of [1,2,3,4,5,50,1440])assert.equal(mod.exports.boundedInteger(min,1,1440),min);
assert.equal(mod.exports.boundedInteger(0,1,1440),1);
assert.equal(mod.exports.boundedInteger(1441,1,1440),1440);
assert.match(read('src/demo.tsx'),/boundedInteger\(min,1,1440\)/);
assert.match(read('src/demo.tsx'),/cycleIndex:1/);
assert.match(read('src/demo.tsx'),/import '\.\/components\/TemporaryNotification\.css'/);
assert.equal((['TasksView','TaskEditor','PlannerView','NotesView'].map(x=>read(`src/components/${x}.tsx`).match(/<DemoDialog\b/g)?.length||0).reduce((a,b)=>a+b,0)),6);
for(const file of ['src/demo.css','src/compiled.css']){assert.match(read(file),/\.demo-top-dialog::backdrop/);assert.doesNotMatch(read(file),/details:has\(>summary\.control-task-disclosure\)[^{}]*\{display:none/);}
assert.doesNotMatch(read('tour.html'),/depth-entry|id="particle-stage"/);
assert.ok(JSON.parse(read('package.json')).dependencies.three);
assert.match(read('src/hero-depth.js'),/new THREE.Points/);
assert.match(read('tour.html'),/mode-card-grid/);
assert.doesNotMatch(read('tour.html'),/id="roller-prev"/);
assert.match(read('src/components/PlannerView.tsx'),/const START_HOUR = 0;[\s\S]*const END_HOUR = 24;/);
assert.doesNotMatch(read('public/sitemap.xml'),/\/(workspace|download)\//);
assert.match(read('public/_headers'),/frame-ancestors 'none'/);
assert.match(read('index.html'), /No download available/);
// Every page must agree on whether Control can be downloaded.
for(const file of ['index.html','guide/index.html','support/index.html','download/index.html'])assert.match(read(file),/No download is currently available/,file);
assert.match(read('download/index.html'),/data-signed-release="pending"/);
assert.match(read('download/index.html'), /Terminal Install/);
assert.match(read('download/index.html'), /curl -fsSL https:\/\/control\.ibodullo\.dev\/install\.sh -o \/tmp\/control-install\.sh/);
assert.match(read('download/index.html'), /bash \/tmp\/control-install\.sh/);
assert.match(read('download/index.html'), /data-copy-install/);
assert.match(read('public/assets/terminal-install.js'), /clipboard\.writeText/);
assert.match(read('public/_headers'), /\/install\.sh[\s\S]*Content-Type: text\/x-shellscript/);
// The served installer must stay valid bash and keep its security checks.
execFileSync('bash', ['-n', 'public/install.sh']);
{const installer=read('public/install.sh');
assert.match(installer,/api\.github\.com\/repos\/\$\{CONTROL_REPO\}\/releases\/latest/);
assert.match(installer,/ibodullosafarovv\/Control/);
assert.match(installer,/Control-arm64\.dmg/);
assert.match(installer,/SHA-256/);
assert.match(installer,/codesign --verify --deep --strict/);
assert.match(installer,/spctl --assess --type execute/);
assert.doesNotMatch(installer,/^[ \t]*sudo[ \t]/m);
assert.doesNotMatch(installer,/xattr[ \t]+(--delete|-d)|spctl[ \t]+--master-disable/);}
assert.equal(JSON.parse(read('public/assets/release.json')).downloadUrl, null);
for(const file of ['index.html','tour.html','workspace/index.html','about/index.html','changelog/index.html','download/index.html','features/index.html','guide/index.html','integrations/index.html','privacy/index.html','support/index.html','terms/index.html','public/404.html']){
  assert.match(read(file),/<title>[^<]+<\/title>/,`${file} needs a title`);assert.match(read(file),/og:image"/,`${file} needs a sharing image`);
  assert.doesNotMatch(read(file), /\.dmg|data-download-link|releases\/download/i, file);
  assert.doesNotMatch(read(file),/fontshare/,file+' must not load fonts from a third party');
}
{const sz=require('fs').readFileSync('public/assets/og-image.png');assert.equal(sz.readUInt32BE(16)+'x'+sz.readUInt32BE(20),'1200x630','og-image must be 1200x630');}
for(const weight of ['Regular','Medium','Semibold','Bold'])assert.ok(require('fs').existsSync(`public/assets/fonts/ClashDisplay-${weight}.woff2`),'missing self-hosted Clash Display '+weight);
for(const file of ['index.html','workspace/index.html','guide/index.html','features/index.html'])assert.doesNotMatch(read(file),/href="(?:\.\.\/)?#notes"|id="actual-notes"|data-scene="notes"/);
assert.match(read('tour.html'),/continuous-story\.js/);
assert.match(read('src/demo.tsx'),/useState\(guided\?\[\]:tasks0\)/);
assert.match(read('src/demo.tsx'),/tour-showcase-session/);
assert.match(read('src/components/FocusHeatmap.tsx'),/data-story-secret/);
assert.match(read('public/assets/continuous-story.js'),/control-story-cursor/);
{const rel=JSON.parse(read('public/assets/release.json'));assert.deepStrictEqual(Object.keys(rel).sort(),['downloadUrl','version'],'release.json schema must be {version, downloadUrl}');assert.ok(rel.downloadUrl===null||/^https:\/\//.test(rel.downloadUrl),'downloadUrl must be null or https');for(const f of ['release.js','download-link.js'])assert.match(read('public/assets/'+f),/downloadUrl/,f+' must read downloadUrl');}
console.log(`PASS: ${n} TypeScript/TSX syntax checks, JavaScript syntax, duration bounds and release/source invariants.`);
// Guided duration is consistent from the hero through the React bridge and payloads.
const story=read('public/assets/continuous-story.js'),demo=read('src/demo.tsx');
for(const source of [story,demo])assert.match(source,/STORY_MINUTES=15, STORY_TIMER_MS=7600/);
assert.match(demo,/slot\(9,STORY_MINUTES\)/);
assert.match(demo,/workDuration:storyTasks\[i\]\.workMinutes/);
assert.match(demo,/makeSession\(STORY_MINUTES,modes0\[0\],storyTasks\[0\],end\)/);
assert.match(demo,/controlMinutes:STORY_MINUTES/);
assert.match(read('tour.html'),/class="bigtime">15:00</);
assert.doesNotMatch(read('tour.html'),/>50:00<|>50 min<|<small>50m<\/small>/);
const calc=new Function('elapsed','done','STORY_TIMER_MS','STORY_MINUTES',demo.match(/const duration=STORY_TIMER_MS[^\n]+/)[0]+';return seconds;');
const samples=Array.from({length:77},(_,i)=>calc(i*100,false,7600,15));
assert.equal(samples[0],0);assert.equal(samples.at(-1),900);assert.ok(samples.every((v,i)=>i===0||v>=samples[i-1]));assert.equal(calc(0,true,7600,15),900);
console.log('PASS: guided duration, countdown endpoints, monotonicity and recorded minutes.');
