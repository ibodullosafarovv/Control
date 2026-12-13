const fs=require('node:fs');
const path=require('node:path');
const {anchors}=require('./markdown.cjs');
function localTarget(target){
  if(/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target))return null;
  const hash=target.indexOf('#');
  const rawPath=hash<0?target:target.slice(0,hash);
  const rawAnchor=hash<0?'':target.slice(hash+1);
  return {file:decodeURIComponent(rawPath),anchor:decodeURIComponent(rawAnchor)};
}
function existsExact(root,absolute){
  const rel=path.relative(root,absolute);
  if(rel==='')return true;
  let current=root;
  for(const part of rel.split(path.sep)){
    if(!fs.existsSync(current)||!fs.statSync(current).isDirectory()||!fs.readdirSync(current).includes(part))return false;
    current=path.join(current,part);
  }
  return fs.existsSync(current);
}
function validateLink(root,source,target){
  let local;
  try{local=localTarget(target);}catch{return 'Malformed percent encoding';}
  if(!local)return null;
  if(local.file.startsWith('/')||local.file.includes('\\'))return 'Use a repository-relative path';
  const absolute=local.file?path.resolve(root,path.dirname(source),local.file):path.resolve(root,source);
  const relative=path.relative(root,absolute);
  if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))return 'Target leaves the repository';
  if(!existsExact(root,absolute))return 'Missing target or incorrect filename case';
  const resolved=path.relative(fs.realpathSync(root),fs.realpathSync(absolute));
  if(resolved==='..'||resolved.startsWith('..'+path.sep)||path.isAbsolute(resolved))return 'Target resolves outside the repository';
  if(local.anchor&&/\.md$/i.test(absolute)&&fs.statSync(absolute).isFile()){
    if(!anchors(fs.readFileSync(absolute,'utf8')).has(local.anchor))return 'Missing Markdown heading anchor';
  }
  return null;
}
module.exports={localTarget,existsExact,validateLink};
