#!/usr/bin/env node
// Generate native SwiftUI paths from the installed lucide-react package.
// Run from the repository root: node ControlSwift/scripts/generate-swift-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = process.cwd();
const lucide = path.join(root, 'node_modules/lucide-react/dist/esm');
const exportsText = fs.readFileSync(path.join(lucide, 'lucide-react.mjs'), 'utf8');
const exportMap = new Map();
for (const line of exportsText.split('\n')) {
  const m = line.match(/export \{ (.*?) \} from '\.\/icons\/(.*?)\.mjs';/);
  if (m) for (const a of m[1].matchAll(/default as (\w+)/g)) exportMap.set(a[1], m[2]);
}
const names = new Set(['SquareCheckBig','Timer','Calendar','SlidersVertical','Settings','Search','StickyNote']);
function walk(dir) { for (const e of fs.readdirSync(dir, {withFileTypes:true})) { const f = path.join(dir,e.name); if (e.isDirectory()) walk(f); else if (/\.[jt]sx?$/.test(f)) { const s=fs.readFileSync(f,'utf8'); for (const m of s.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]lucide-react['"]/gs)) for (const n of m[1].split(',')) names.add(n.trim().split(/\s+as\s+/)[0]); } } }
walk(path.join(root,'src'));
const files = new Set([...names].map(n => exportMap.get(n)).filter(Boolean));
const fmt = n => { if (!Number.isFinite(n)) throw new Error(`Invalid SVG coordinate: ${n}`); if (Math.abs(n)<1e-9) n=0; return Number(n.toFixed(6)).toString(); };
const pt = (x,y) => `CGPoint(x: ${fmt(x)}, y: ${fmt(y)})`;
function arc(x1,y1,rx,ry,angle,large,sweep,x2,y2) {
  rx=Math.abs(rx); ry=Math.abs(ry); if (!rx || !ry || (x1===x2 && y1===y2)) return x1===x2 && y1===y2 ? [] : [`path.addLine(to: ${pt(x2,y2)})`];
  const phi=angle*Math.PI/180,c=Math.cos(phi),s=Math.sin(phi),dx=(x1-x2)/2,dy=(y1-y2)/2;
  const xp=c*dx+s*dy,yp=-s*dx+c*dy; let scale=xp*xp/(rx*rx)+yp*yp/(ry*ry); if(scale>1){scale=Math.sqrt(scale);rx*=scale;ry*=scale;}
  const q=Math.max(0,(rx*rx*ry*ry-rx*rx*yp*yp-ry*ry*xp*xp)/(rx*rx*yp*yp+ry*ry*xp*xp));
  const k=(large===sweep?-1:1)*Math.sqrt(q),cxp=k*rx*yp/ry,cyp=-k*ry*xp/rx;
  const cx=c*cxp-s*cyp+(x1+x2)/2,cy=s*cxp+c*cyp+(y1+y2)/2;
  const ux=(xp-cxp)/rx,uy=(yp-cyp)/ry,vx=(-xp-cxp)/rx,vy=(-yp-cyp)/ry;
  let start=Math.atan2(uy,ux), delta=Math.atan2(ux*vy-uy*vx,ux*vx+uy*vy); if(!sweep && delta>0)delta-=2*Math.PI; if(sweep && delta<0)delta+=2*Math.PI;
  const count=Math.ceil(Math.abs(delta)/(Math.PI/2)),step=delta/count,out=[];
  const map=(a,b)=>[cx+rx*c*a-ry*s*b,cy+rx*s*a+ry*c*b];
  for(let i=0;i<count;i++){const a=start+i*step,b=a+step,t=4/3*Math.tan(step/4),p1=map(Math.cos(a)-t*Math.sin(a),Math.sin(a)+t*Math.cos(a)),p2=map(Math.cos(b)+t*Math.sin(b),Math.sin(b)-t*Math.cos(b)),p=map(Math.cos(b),Math.sin(b)); out.push(`path.addCurve(to: ${pt(...p)}, control1: ${pt(...p1)}, control2: ${pt(...p2)})`);}
  return out;
}
function svgPath(d){
 const t=d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi)||[]; let i=0,cmd='',x=0,y=0,sx=0,sy=0,last='',cx=0,cy=0,out=[];
 const n=()=>Number(t[i++]); const flag=()=>{ const value=t[i]; if (!value || !/^[01]/.test(value)) throw new Error(`Invalid arc flag in ${d}`); if (value.length === 1) i++; else t[i]=value.slice(1); return Number(value[0]); }; const point=(rel)=>{let a=n(),b=n();return rel?[a+x,b+y]:[a,b]};
 while(i<t.length){if(/[a-z]/i.test(t[i]))cmd=t[i++]; const rel=cmd===cmd.toLowerCase(),u=cmd.toUpperCase(); let p;
  if(u==='Z'){out.push('path.closeSubpath()');x=sx;y=sy;last=u;cmd='';continue;}
  if(u==='M'||u==='L'){p=point(rel);out.push(`path.${u==='M'?'move':'addLine'}(to: ${pt(...p)})`);[x,y]=p;if(u==='M'){sx=x;sy=y;cmd=rel?'l':'L';}}
  else if(u==='H'){let v=n();x=rel?x+v:v;out.push(`path.addLine(to: ${pt(x,y)})`);}
  else if(u==='V'){let v=n();y=rel?y+v:v;out.push(`path.addLine(to: ${pt(x,y)})`);}
  else if(u==='C'){let p1=point(rel),p2=point(rel);p=point(rel);out.push(`path.addCurve(to: ${pt(...p)}, control1: ${pt(...p1)}, control2: ${pt(...p2)})`);[cx,cy]=p2;[x,y]=p;}
  else if(u==='S'){let p1=['C','S'].includes(last)?[2*x-cx,2*y-cy]:[x,y],p2=point(rel);p=point(rel);out.push(`path.addCurve(to: ${pt(...p)}, control1: ${pt(...p1)}, control2: ${pt(...p2)})`);[cx,cy]=p2;[x,y]=p;}
  else if(u==='Q'||u==='T'){let p1=u==='Q'?point(rel):(['Q','T'].includes(last)?[2*x-cx,2*y-cy]:[x,y]);p=point(rel);out.push(`path.addQuadCurve(to: ${pt(...p)}, control: ${pt(...p1)})`);[cx,cy]=p1;[x,y]=p;}
  else if(u==='A'){let rx=n(),ry=n(),angle=n(),large=flag(),sweep=flag();p=point(rel);out.push(...arc(x,y,rx,ry,angle,large,sweep,...p));[x,y]=p;}
  else throw new Error(`Unknown SVG path command ${cmd} in ${d}`); last=u;
 }
 return out;
}
function node([tag,a]){const v=k=>Number(a[k]||0), r=(x,y,w,h)=>`CGRect(x: ${fmt(x)}, y: ${fmt(y)}, width: ${fmt(w)}, height: ${fmt(h)})`;
 if(tag==='path')return svgPath(a.d);
 if(tag==='line')return [`path.move(to: ${pt(v('x1'),v('y1'))})`,`path.addLine(to: ${pt(v('x2'),v('y2'))})`];
 if(tag==='circle')return [`path.addEllipse(in: ${r(v('cx')-v('r'),v('cy')-v('r'),2*v('r'),2*v('r'))})`];
 if(tag==='ellipse')return [`path.addEllipse(in: ${r(v('cx')-v('rx'),v('cy')-v('ry'),2*v('rx'),2*v('ry'))})`];
 if(tag==='rect'){const box=r(v('x'),v('y'),v('width'),v('height'));return [a.rx||a.ry?`path.addRoundedRect(in: ${box}, cornerSize: CGSize(width: ${fmt(v('rx')||v('ry'))}, height: ${fmt(v('ry')||v('rx'))}))`:`path.addRect(${box})`];}
 if(tag==='polyline'||tag==='polygon'){const n=a.points.trim().split(/[ ,]+/).map(Number),out=[`path.move(to: ${pt(n[0],n[1])})`];for(let i=2;i<n.length;i+=2)out.push(`path.addLine(to: ${pt(n[i],n[i+1])})`);if(tag==='polygon')out.push('path.closeSubpath()');return out;}
 throw new Error(`Unknown element ${tag}`);
}
let cases='';
for(const file of [...files].sort()){const mod=await import(pathToFileURL(path.join(lucide,'icons',file+'.mjs')));const aliases=[...exportMap].filter(([key,val])=>val===file && (names.has(key)||key===file)).map(([key])=>key);cases+=`        case ${[file,...aliases].map(x=>JSON.stringify(x)).join(', ')}:\n`+mod.__iconNode.flatMap(node).map(s=>'            '+s+'\n').join('');}
const swift=`// Generated by scripts/generate-swift-icons.mjs from lucide-react. Do not edit.\n// Lucide ISC and Feather MIT licenses: Resources/Icons/LICENSE.txt\nimport SwiftUI\n\nstruct ReactIcon: View {\n    let name: String\n    var size: CGFloat = 16\n\n    var body: some View {\n        ReactIconShape(name: name)\n            .stroke(style: StrokeStyle(lineWidth: size / 12, lineCap: .round, lineJoin: .round))\n            .frame(width: size, height: size)\n            .accessibilityHidden(true)\n    }\n}\n\nprivate struct ReactIconShape: Shape {\n    let name: String\n    func path(in rect: CGRect) -> Path {\n        var path = Path()\n        switch name {\n${cases}        default: break\n        }\n        return path.applying(CGAffineTransform(scaleX: rect.width / 24, y: rect.height / 24).translatedBy(x: rect.minX * 24 / rect.width, y: rect.minY * 24 / rect.height))\n    }\n}\n`;
fs.writeFileSync(path.join(root,'ControlSwift/Sources/ControlSwift/ReactIcon.swift'),swift);
console.log(`Generated ${files.size} icons.`);
