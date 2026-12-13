const fs=require('node:fs');
const path=require('node:path');
const {links}=require('./markdown.cjs');
const {validateLink}=require('./resolve.cjs');
const scope=require('./scope.cjs');
const repository=path.resolve(__dirname,'../..');
function check(root=repository,files=scope){
  const failures=[];
  let checked=0;
  for(const file of files){
    const full=path.join(root,file);
    if(!fs.existsSync(full)){failures.push({file,line:1,target:file,message:'Missing scoped document'});continue;}
    for(const {target,line} of links(fs.readFileSync(full,'utf8'))){
      checked++;
      const message=validateLink(root,file,target);
      if(message)failures.push({file,line,target,message});
    }
  }
  return {files:files.length,checked,failures};
}
if(require.main===module){
  const result=check();
  for(const failure of result.failures)console.error(failure.file+':'+failure.line+': '+failure.message+' ('+failure.target+')');
  console.log('Checked '+result.checked+' link references across '+result.files+' documents; '+result.failures.length+' failures.');
  if(result.failures.length)process.exitCode=1;
}
module.exports={check};
