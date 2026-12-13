// Small, dependency-free scanner for the inline links and headings used in
// Control's maintained documentation. This is deliberately not a full parser.
function visibleLines(source) {
  const output=[];
  let fence=null;
  for (const [index,line] of source.split(/\r?\n/).entries()) {
    const marker=line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if(marker && marker[1][0]===fence.character && marker[1].length>=fence.length && !marker[2].trim())fence=null;
      continue;
    }
    if(marker){fence={character:marker[1][0],length:marker[1].length};continue;}
    output.push({line,index:index+1});
  }
  return output;
}
function withoutInlineCode(line) {
  return line.replace(/(`+)(.*?)\1/g, '');
}
function links(source) {
  const found=[];
  for(const {line,index} of visibleLines(source)){
    const text=withoutInlineCode(line);
    // Standard inline destinations, optionally wrapped in angle brackets.
    const inline=/\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)/g;
    for(const match of text.matchAll(inline))found.push({target:match[1]||match[2],line:index});
    for(const match of text.matchAll(/\b(?:href|src)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)){
      found.push({target:match[1]||match[2],line:index});
    }
  }
  return found;
}
function slug(text){
  return text.trim().toLowerCase().replace(/<[^>]*>/g,'').replace(/[^\p{L}\p{N}\p{M}\s_-]/gu,'').replace(/\s/g,'-');
}
function anchors(source){
  const result=new Set();
  for(const {line} of visibleLines(source)){
    const heading=line.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if(heading){
      const base=slug(heading[1].replace(/\[([^\]]+)\]\([^)]+\)/g,'$1'));
      let candidate=base,index=1;
      while(result.has(candidate))candidate=base+'-'+index++;
      result.add(candidate);
    }
    for(const match of line.matchAll(/\b(?:id|name)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi))result.add(match[1]||match[2]);
  }
  return result;
}
module.exports={visibleLines,links,slug,anchors};
