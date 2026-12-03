import * as THREE from 'three';
const hero=document.querySelector('#intro'), mount=document.querySelector('#hero-points');
if(hero&&mount){
 const reduce=matchMedia('(prefers-reduced-motion: reduce)');
 const cards=[...hero.querySelectorAll('.hero-visual .float')];
 let targetX=0,targetY=0,x=0,y=0,frame=0,visible=true,renderer,scene,camera,points,material,observer;
 const count=1800;
 function build(){try{
  if(!reduce.matches){
   renderer=new THREE.WebGLRenderer({alpha:true,antialias:false,powerPreference:'low-power'});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));mount.append(renderer.domElement);
   scene=new THREE.Scene();camera=new THREE.PerspectiveCamera(37,1,.1,100);camera.position.z=8;
   const a=new Float32Array(count*3),b=new Float32Array(count*3);
   for(let i=0;i<count;i++){const u=(i+.5)/count,phi=Math.acos(1-2*u),theta=i*Math.PI*(3-Math.sqrt(5));a.set([2.25*Math.sin(phi)*Math.cos(theta),2.25*Math.cos(phi),2.25*Math.sin(phi)*Math.sin(theta)],i*3);const t=i*.075,v=i*2.399963;const r=1.65+.62*Math.cos(v);b.set([r*Math.cos(t),.62*Math.sin(v),r*Math.sin(t)],i*3);}
   const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(a,3));g.setAttribute('aMorph',new THREE.BufferAttribute(b,3));
   material=new THREE.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{uMorph:{value:0},uColor:{value:new THREE.Color('#6488b2')},uDpr:{value:renderer.getPixelRatio()}},vertexShader:`attribute vec3 aMorph;uniform float uMorph;uniform float uDpr;varying float vAlpha;void main(){vec3 p=mix(position,aMorph,uMorph);vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;gl_PointSize=clamp(14./-mv.z,1.,3.)*uDpr;vAlpha=.35+.45*clamp((p.z+2.3)/4.6,0.,1.);}`,fragmentShader:`uniform vec3 uColor;varying float vAlpha;void main(){float d=length(gl_PointCoord-.5);if(d>.5)discard;gl_FragColor=vec4(uColor,vAlpha*(1.-smoothstep(.25,.5,d)));}`});
   points=new THREE.Points(g,material);scene.add(points);
   const resize=()=>{const w=mount.clientWidth,h=mount.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();wake();};observer=new ResizeObserver(resize);observer.observe(mount);resize();
  }
 }catch(error){renderer?.dispose();renderer=undefined;mount.replaceChildren();}}
 build();
 function wake(){if(!frame&&visible&&!document.hidden&&!reduce.matches)frame=requestAnimationFrame(draw);}
 function draw(){frame=0;if(!visible||document.hidden||reduce.matches)return;x+=(targetX-x)*.085;y+=(targetY-y)*.085;cards.forEach((card,i)=>{const depth=[13,23,9,17][i]||12;card.style.setProperty('--depth-x',`${x*depth}px`);card.style.setProperty('--depth-y',`${y*depth}px`);});if(renderer&&points){points.rotation.y=x*.65;points.rotation.x=-y*.48;points.rotation.z=.12+x*.11;material.uniforms.uMorph.value=Math.min(1,Math.hypot(x,y)*.85);material.uniforms.uColor.value.set(document.documentElement.dataset.themeMode==='dark'?'#93b7ed':'#6488b2');renderer.render(scene,camera);}if(Math.abs(targetX-x)+Math.abs(targetY-y)>.001)wake();}
 hero.addEventListener('pointermove',e=>{const r=hero.getBoundingClientRect();targetX=Math.max(-1,Math.min(1,(e.clientX-r.left)/r.width*2-1));targetY=Math.max(-1,Math.min(1,(e.clientY-r.top)/r.height*2-1));wake();},{passive:true});hero.addEventListener('pointerleave',()=>{targetX=targetY=0;wake();});
 new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;if(visible)wake();else if(frame){cancelAnimationFrame(frame);frame=0;}},{threshold:0}).observe(hero);document.addEventListener('visibilitychange',wake);new MutationObserver(wake).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme-mode']});reduce.addEventListener('change',()=>{if(reduce.matches){cards.forEach(c=>{c.style.removeProperty('--depth-x');c.style.removeProperty('--depth-y');});}else{if(!renderer)build();wake();}});wake();
}
document.addEventListener('click',e=>{const icon=e.target.closest?.('.mode-rule-icon');document.querySelectorAll('.mode-rule-icon[data-open]').forEach(n=>{if(n!==icon)n.removeAttribute('data-open');});if(icon)icon.toggleAttribute('data-open');});
