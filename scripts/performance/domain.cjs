const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, path) => module._compile(ts.transpile(fs.readFileSync(path, 'utf8'), {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
}), path);
const {allocateSessionMinutes} = require(process.cwd()+'/src/desktop/services/progress.ts');
const activity = require(process.cwd()+'/src/desktop/services/activity.ts');

function measure(label, fn, batch) {
  const samples = [];
  for (let round=0;round<12;round++) {
    const start = performance.now();
    for (let i=0;i<batch;i++) fn();
    samples.push((performance.now()-start)/batch);
  }
  console.log(label,samples.slice(3).sort((a,b)=>a-b)[4]);
}
for(const n of [20,500,2000]) {
  const tasks = Array.from({length:n}, (_,i)=>({id:'task-'+i,completed:true}));
  const summary = {id:'focus',taskIds:tasks.map(t=>t.id),actualWorkMinutes:53};
  tasks.sort((a,b)=>Number(a.id.slice(5))*137%n-Number(b.id.slice(5))*137%n);
  measure('even-'+n,()=>allocateSessionMinutes(summary,tasks),n===20?500:n===500?5:1);
}
const samples = Array.from({length:3000},(_,i)=>({t:new Date(2026,0,1,0,i).getTime(),app:'Editor '+i%8}));
measure('activity',()=>{
  const day = activity.timelineByDay(samples,'2026-01-02');
  return activity.usageFromTimeline ? activity.usageFromTimeline(day) : activity.usageByApp(samples,'2026-01-02');
},20);
const {computeWeeklyDigest, minutesOnDay} = require(process.cwd()+'/src/desktop/services/progress.ts');
const archive = Array.from({length:5000},(_,i)=>({id:'session-'+i,startTime:new Date(2026,0,1,0,-30*i).toISOString(),actualWorkMinutes:25}));
const now = new Date(2026,0,1);
measure('digest',()=>computeWeeklyDigest(archive,now),5);
measure('one-day',()=>minutesOnDay(archive,'2026-01-01'),5);
for (const count of [20, 100, 500]) {
  const completed = Array.from({length:count}, (_,i)=>({id:'task-'+i,completed:true,completedAt:now.toISOString()}));
  measure('digest-completed-'+count,()=>computeWeeklyDigest(archive,now,completed),1);
}
