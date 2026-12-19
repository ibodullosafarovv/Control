/* The only story clock. Local scenes are elapsed-time animations; flights are scroll-derived.
   State is monotonic after delivery, so revisiting a scene never duplicates records. */
(()=>{
'use strict';
const keys=['tasks','planner','focus','stats'],hosts=keys.map(k=>document.getElementById('actual-'+k));
if(hosts.some(h=>!h)||document.documentElement.hasAttribute('data-workspace'))return;
const reduced=matchMedia('(prefers-reduced-motion: reduce)'), clamp=(n,a=0,b=1)=>Math.min(b,Math.max(a,n)), ease=n=>n*n*(3-2*n), mix=(a,b,p)=>a+(b-a)*p;
const STORY_MINUTES=15, STORY_TIMER_MS=7600;
const data=[{id:'t1',title:'Build search indexer',minutes:STORY_MINUTES,priority:'High',color:'#ef4444'},{id:'t2',title:'Review calculus',minutes:25,priority:'Medium',color:'#d97706'},{id:'t3',title:'Write research notes',minutes:30,priority:'Low',color:'#3b82f6'}];
const layer=document.createElement('div');layer.className='control-story-layer';layer.setAttribute('aria-hidden','true');document.body.append(layer);
const cursor=document.createElement('div');cursor.className='control-story-cursor';cursor.innerHTML='<span class="story-pointer-turn"><svg class="story-pointer-shape" viewBox="-4 -4 38 40" width="38" height="40" aria-hidden="true"><path class="story-pointer-outline" d="M0 0 L26 13.8 Q28.8 15.4 25.6 16.3 L15.6 18.4 Q14.3 18.7 13.6 19.9 L7.6 29.4 Q5.8 32.2 5.1 28.9 Z" stroke-linejoin="round" stroke-linecap="round"/><path d="M0 0 L26 13.8 Q28.8 15.4 25.6 16.3 L15.6 18.4 Q14.3 18.7 13.6 19.9 L7.6 29.4 Q5.8 32.2 5.1 28.9 Z" stroke-linejoin="round" stroke-linecap="round"/></svg></span>' ;layer.append(cursor);cursor.hidden=true;
const ripple=document.createElement('div');ripple.className='control-story-ripple';ripple.innerHTML='<svg viewBox="-24 -24 48 48" aria-hidden="true"><path d="M-9 -3 L-15 -4 M-7 -9 L-12 -15 M0 -11 L1 -18" fill="none" stroke-linecap="round"/></svg>';ripple.hidden=true;layer.append(ripple);
const menu=document.createElement('div');menu.className='control-story-menu';menu.hidden=true;['None','High','Medium','Low'].forEach(p=>{const d=document.createElement('div');d.textContent=p;menu.append(d)});layer.append(menu);
const payloads=[...data,{id:'session',title:'Focus session',minutes:STORY_MINUTES,color:'#9a82e6'}].map(d=>{const el=document.createElement('div');el.className='control-story-card';el.dataset.storyObject=d.id;el.style.setProperty('--story-accent',d.color);el.innerHTML='<i></i><b></b><small></small>';el.querySelector('b').textContent=d.title;el.querySelector('small').textContent=d.minutes+'m';el.hidden=true;layer.append(el);return {...d,el,anchor:null,point:null}});
const dialog=document.createElement('dialog');dialog.className='control-secret';dialog.setAttribute('aria-labelledby','secret-title');dialog.innerHTML='<div class="control-secret-content"><h2 id="secret-title">You found a secret space.</h2><p><em>There’s something interesting waiting inside.</em></p><button type="button">Return to Control</button></div>';document.body.append(dialog);
let returnFocus=null,savedScroll=0,savedOverflow='',secretOpen=false,secretHash='';
function openSecret(push=true){if(dialog.open||autoActive)return;returnFocus=hosts[3].shadowRoot?.activeElement||cell();savedScroll=scrollY;savedOverflow=document.documentElement.style.overflow;secretHash=location.hash;secretOpen=true;window.ControlTourScroll?.freeze();document.documentElement.style.overflow='hidden';dialog.showModal();if(push)history.pushState({...history.state,controlSecret:true},'','#secret-space');dialog.querySelector('button').focus();}
function closeSecret(){if(dialog.open){if(history.state?.controlSecret)history.back();else dialog.close();}}
dialog.querySelector('button').addEventListener('click',closeSecret);dialog.addEventListener('cancel',e=>{e.preventDefault();closeSecret()});dialog.addEventListener('close',()=>{secretOpen=false;document.documentElement.style.overflow=savedOverflow;if(history.state?.controlSecret)history.replaceState({...history.state,controlSecret:false},'',secretHash||'#stats');if(window.ControlTourScroll)window.ControlTourScroll.restore(savedScroll);else window.scrollTo({top:savedScroll,behavior:'instant'});returnFocus?.focus({preventScroll:true});schedule();});
addEventListener('popstate',()=>{if(dialog.open&&!history.state?.controlSecret)dialog.close();else if(!dialog.open&&history.state?.controlSecret&&cell()?.dataset.storySecret==='true')openSecret(false);});document.addEventListener('control:secret',()=>openSecret());
const find=(i,s)=>hosts[i].shadowRoot?.querySelector(s), row=i=>find(0,'#control-task-'+data[i].id), priority=i=>row(i)?.querySelector('select[title="Set task priority"]'), card=i=>find(1,`[data-tour-task-id="${data[i].id}"]`), composer=()=>find(0,'[aria-label="New task"]'), focusSelect=()=>find(2,'[aria-label="Focus task"]'), startButton=()=>find(2,'.focus-launcher .task-primary-button');
const cell=()=>{const d=new Date(),day=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');return find(3,`[data-day="${day}"]`)};
// Rectangles are sampled at most once per frame, after the camera advances.
let frameRects=null;
function rect(el){if(!el)return null;if(!frameRects)return el.getBoundingClientRect();if(!frameRects.has(el))frameRects.set(el,el.getBoundingClientRect());return frameRects.get(el);}
const point=(el,fx=.5,fy=.5)=>{const r=rect(el);return r?{x:r.left+r.width*fx,y:r.top+r.height*fy,w:r.width,h:r.height}:{x:innerWidth/2,y:innerHeight/2,w:0,h:0}};
const anchor=(get,fx=.5,fy=.5)=>()=>point(get(),fx,fy), hostAnchor=(i,fx=.55,fy=.18)=>anchor(()=>hosts[i],fx,fy);
const safe=p=>({...p,x:clamp(p.x,10,innerWidth-30),y:clamp(p.y,innerWidth<=900?116:72,innerHeight-36)});
const lerp=(a,b,t)=>({x:mix(a.x,b.x,t),y:mix(a.y,b.y,t),w:mix(a.w||0,b.w||0,t),h:mix(a.h||0,b.h||0,t)});
const paintAt=(el,p)=>{const transform=`translate3d(${p.x.toFixed(2)}px,${p.y.toFixed(2)}px,0)`;if(el.style.transform!==transform)el.style.transform=transform;};
const send=(action,detail={})=>{document.dispatchEvent(new CustomEvent('control:choreography',{detail:{action,...detail}}));frameRects?.clear();};
let autoActive=false,autoMoving=false,autoToken=0,autoFrame=0,autoResolve=null,cameraJob=null;
let phase=0,epoch=0,frame=0,instantMode=reduced.matches,disabled=false,position=null,cursorAnchor=null,motion=null,flight=null,menuAnchor=null,selected=[],hidden=[],localScene=-1,pressedTarget=null,rippleTimer=0,moveCount=0,tilt=0,tiltGoal=0,lastPaint=0;
function setPhase(p){phase=p;document.documentElement.dataset.storyPhase=String(p)}
function clearMarks(){selected.forEach(n=>n?.removeAttribute('data-story-selected'));selected=[];hidden.forEach(n=>n?.removeAttribute('data-story-hidden'));hidden=[];hosts[0].shadowRoot?.querySelectorAll('.story-priority-open').forEach(n=>n.classList.remove('story-priority-open'));menu.hidden=true;menuAnchor=null;}
function hidePayloads(){cursor.classList.remove('carrying');payloads.forEach(p=>{p.el.hidden=true;p.anchor=null;p.point=null});flight=null;}
function clearPress(){cursor.classList.remove('pressing');pressedTarget?.removeAttribute('data-story-pressed');pressedTarget=null;}
function stopLocal(){epoch++;motion=null;tiltGoal=0;clearMarks();clearPress();ripple.hidden=true;clearTimeout(rippleTimer);cursor.classList.remove('carrying');}
function setCursor(a){cursorAnchor=a;motion=null;tiltGoal=0;position=safe(a());paintAt(cursor,position);schedule()}
// Local actions resemble a recorded product demo: a restrained, mostly
// straight glide, one gentle curve, and a quiet landing. A lower target
// never changes the cursor into a diving arrow. Only section flights do.
const reach=t=>t*t*t*(10+t*(-15+6*t));
const diveProgress=t=>reach(clamp(t+.19*Math.sin(Math.PI*t)));
// A slightly front-loaded ease with zero velocity at both endpoints.
const localProgress=t=>reach(clamp(t+.065*Math.sin(Math.PI*t)));
function move(a,ms=350){
 const from=position||safe(a()),to=safe(a()),dx=to.x-from.x,dy=to.y-from.y,d=Math.hypot(dx,dy);
 const id=++moveCount,duration=clamp(405+ms*.48+d*.85+(id%3)*35,620,1550);
 const gesture={from,to:a,start:performance.now(),duration,bend:Math.min(24,d*.065)*(id%2?1:-1)};
 motion=gesture;cursorAnchor=a;schedule();return wait(duration).then(()=>{position=safe(a());if(motion===gesture)motion=null;tiltGoal=0;paintAt(cursor,position);schedule()});
}
function motionPoint(m,t,b=safe(m.to())){
 const a=m.from,dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)||1,u=localProgress(clamp(t));
 const arc=Math.sin(Math.PI*u)*m.bend;
 return safe({...lerp(a,b,u),x:mix(a.x,b.x,u)-dy/d*arc,y:mix(a.y,b.y,u)+dx/d*arc});
}
// Neutral arrow points up-left. Keep it visually steady during UI actions;
// reserve the large, tip-anchored rotation for actual downward flights.
const wrapAngle=a=>((a+180)%360+360)%360-180;
const turnEnvelope=t=>ease(clamp(t/.13))*ease(clamp((1-t)/.20));
function flightTilt(a,b,amount=1){
 const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
 if(d<.12||dy<=0)return 0;
 const down=ease(clamp((dy/d-.10)/.55));
 const heading=Math.atan2(dy,dx)*180/Math.PI;
 // Turn consistently in the same direction on descent, avoiding the
 // +/-180-degree flip when a diagonal path crosses the angle seam.
 return clamp(heading+132-360,-169,0)*down*amount;
}
function targetPoint(el){return point(el,.5,.5)}
function inView(el,p){if(!el?.isConnected||!el.getClientRects().length||cursor.hidden)return false;const r=el.getBoundingClientRect();const host=el.getRootNode()?.host;const h=host?.getBoundingClientRect();const style=getComputedStyle(el);return style.visibility!=='hidden'&&style.display!=='none'&&r.width>0&&r.height>0&&p.x>=10&&p.x<=innerWidth-30&&p.y>=(innerWidth<=900?116:72)&&p.y<=innerHeight-36&&(!h||(p.x>=h.left&&p.x<=h.right&&p.y>=h.top&&p.y<=h.bottom));}
function pulse(p){ripple.hidden=false;paintAt(ripple,p);ripple.classList.remove('active');void ripple.offsetWidth;ripple.classList.add('active');clearTimeout(rippleTimer);rippleTimer=setTimeout(()=>{ripple.hidden=true;ripple.classList.remove('active')},520);}
// One operation owns the approach, press, release and state commit. No free-running clicks.
async function clickAt(get,action,{travel=340,dwell=180,hover}={}){const a=()=>targetPoint(get());if(!get()?.getClientRects().length){action();return;}await move(a,travel);hover?.();await wait(Math.max(160,dwell*1.65)+(moveCount%3)*28);let el=get(),p=targetPoint(el);if(!inView(el,p)){action();return;}
 setCursor(a);pressedTarget=el;el.setAttribute('data-story-pressed','');cursor.classList.add('pressing');await wait(125);el=get();p=targetPoint(el);const visible=pressedTarget===el&&inView(el,p);if(visible){setCursor(a);pulse(p)}
 clearPress();const last=position;setCursor(()=>last);action();await wait(240);}
function wait(ms){const e=epoch;return new Promise((resolve,reject)=>setTimeout(()=>e===epoch&&!disabled?resolve():reject('cancelled'),ms));}
function run(fn){fn().catch(e=>{if(e!=='cancelled'){console.error('Control story:',e);disabled=true;stopLocal();hidePayloads();send('cancel');cursor.hidden=true;syncLaunchers();}})}
function showPayload(p,a,w=190,h=38){p.anchor=a;p.el.hidden=false;p.el.style.width=Math.min(w,innerWidth-30)+'px';p.el.style.height=h+'px';schedule()}
function select(n){if(n){n.setAttribute('data-story-selected','');selected.push(n)}}
function hide(n){if(n){n.setAttribute('data-story-hidden','');hidden.push(n)}}
function hideSourceRows(){for(let i=0;i<3;i++)hide(row(i))}
function showMenu(i){const n=priority(i);if(!n||!inView(n,targetPoint(n)))return;menuAnchor=anchor(()=>priority(i),0,1);menu.hidden=false;menu.children[0].classList.add('chosen');n.classList.add('story-priority-open');positionMenu();schedule()}
function positionMenu(){if(menu.hidden||!menuAnchor)return;const p=menuAnchor(),w=menu.offsetWidth||120,h=menu.offsetHeight||126;const above=p.y+h+3>innerHeight-12;paintAt(menu,{x:clamp(p.x,5,innerWidth-w-5),y:clamp(above?p.y-(p.h||0)-h-3:p.y+3,innerWidth<=900?116:72,Math.max(innerWidth<=900?116:72,innerHeight-h-10))});}
function closeMenu(i){menu.hidden=true;menuAnchor=null;[...menu.children].forEach(n=>n.classList.remove('chosen'));priority(i)?.classList.remove('story-priority-open')}
function arrivalY(i){const r=rect(hosts[i]);if(i===3&&innerWidth<=900&&cell())return point(cell()).y;return r.top+Math.min(r.height*.15,90)}
function flightProgress(to){if(flight?.to===to&&flight.auto)return flight.auto.progress;return clamp((innerHeight*1.22-arrivalY(to))/(innerHeight*.66))}
function visibleScene(i){const r=rect(hosts[i]);return r.bottom>90&&r.top<innerHeight*.75}
function arrive(i){return arrivalY(i)<=innerHeight*.56}
const payloadWidth=238;
function stackPoint(c,i,count){const w=Math.min(payloadWidth,innerWidth-26), x=c.x+w+24>innerWidth?c.x-w-12:c.x+14;const y=clamp(c.y+12,78,innerHeight-46-(count-1)*27);return {x:clamp(x+i*5,8,innerWidth-w-8),y:y+i*27,w,h:38}}
function beginFlight(from,to,objects,source,destination){flight={from,to,objects,source,destination,departure:position||safe(source()),auto:null,handoff:null,lastProgress:null,direction:1,lastTravel:-Infinity};cursor.classList.add('carrying');setPhase(from===0?2:from===1?4:6);objects.forEach((p,i)=>showPayload(p,()=>{const c=flight?(flight.pose||flightPoint()):(position||safe(destination())),stack=stackPoint(c,i,objects.length),progress=flight?flightProgress(to):1;const n=from===0?row(i):from===1?card(0):null;if(!n||progress>=.2)return stack;const r=rect(n),origin={x:clamp(r.left+8,8,innerWidth-stack.w-8),y:clamp(r.top+r.height/2-19,76,innerHeight-42),w:stack.w,h:38};return lerp(origin,stack,ease(clamp(progress/.2)))},payloadWidth));schedule()}
// A scroll flight moves through the viewport rather than merely chasing
// two scrolling DOM rectangles. Pin the departure after takeoff, dive into
// open space, then let the incoming interface meet the cursor. Fully reversible.
function flightPoint(progress){
 const f=flight;if(!f)return position||{x:0,y:0};
 const raw=clamp(progress??flightProgress(f.to));
 if(f.auto){
   // One continuous camera/cursor shot. The same normalized progress drives
   // the viewport, cursor and cargo. Sweep down first, then dock into the
   // incoming panel instead of waiting for a scroll threshold.
   const a=f.auto.origin,b=safe(f.destination()),p=raw,one=1-p;
   const low=clamp(Math.max(a.y+innerHeight*.26,innerHeight*.78),72,innerHeight-70);
   const direction=a.x>innerWidth*.68?-1:1;
   const c1={x:clamp(a.x+direction*innerWidth*.075,12,innerWidth-32),y:Math.max(a.y,low)};
   const c2={x:mix(a.x,b.x,.72),y:low};
   return safe({x:one**3*a.x+3*one**2*p*c1.x+3*one*p**2*c2.x+p**3*b.x,y:one**3*a.y+3*one**2*p*c1.y+3*one*p**2*c2.y+p**3*b.y});
 }
 const p=diveProgress(raw);
 const a=lerp(safe(f.source()),safe(f.departure),ease(clamp(raw/.18))),b=safe(f.destination());
 const c=lerp(a,b,p),sweep=Math.sin(Math.PI*p),room=Math.max(0,innerHeight-54-Math.max(a.y,b.y));
 // A broad downward bow peaks earlier than the horizontal sweep, creating
 // the feeling of a dive even when the arriving panel is moving upward.
 const bow=Math.pow(Math.sin(Math.PI*p),1.35)*(1.16-.32*p);
 c.y+=Math.min(innerHeight*.24,room*.9)*bow;
 c.x+=sweep*Math.min(105,innerWidth*.10)+Math.sin(p*2*Math.PI)*Math.min(32,innerWidth*.03);
 // On interruption, retain the last painted pose until the visitor scrolls.
 if(f.handoff){const k=ease(clamp(Math.abs(scrollY-f.handoff.y)/180));return safe(lerp(f.handoff.point,c,k));}
 return safe(c);
}
function finishTasks(){send('all-tasks');clearMarks();for(let i=0;i<3;i++)select(row(i));}
async function tasksScene(){setPhase(1);localScene=0;cursor.hidden=true;for(let i=0;i<3;i++){const title=data[i].title;for(let j=1;j<=title.length;j++){send('draft',{text:title.slice(0,j)});await wait(title[j-1]===' '?95:27+(j*13%47));}await wait(130);send('create',{index:i});row(i)?.animate([{opacity:0,transform:'translateY(5px)'},{opacity:1,transform:'translateY(0)'}],{duration:200});await wait(180)}
 cursor.hidden=false;setCursor(anchor(composer,.85,.5));await wait(330);
 for(let i=0;i<3;i++){
  await clickAt(()=>priority(i),()=>showMenu(i),{travel:310,dwell:85});
  await clickAt(()=>menu.children[i+1],()=>{send('prioritize',{index:i});closeMenu(i);const last=position;setCursor(()=>last)},{travel:230,dwell:85,hover:()=>{[...menu.children].forEach((n,j)=>n.classList.toggle('chosen',j===i+1))}});
  await wait(240);
 }
 // Select the title, never the completion checkbox or drag handle.
 const titleEl=i=>row(i)?.querySelector('.task-row-title')||row(i);
 for(let i=0;i<3;i++){await clickAt(()=>titleEl(i),()=>select(row(i)),{travel:240,dwell:i===0?100:55});await wait(170)}
 beginFlight(0,1,payloads.slice(0,3),anchor(()=>titleEl(2)),hostAnchor(1,.42,.19));}
async function plannerScene(){setPhase(3);localScene=1;const from=flightPoint();flight=null;clearMarks();setCursor(()=>from);send('schedule');const cards=[card(0),card(1),card(2)];cards.forEach(hide);
 // Existing Planner cards are the destination of the same three payload nodes (FLIP-style).
 const start=performance.now();const duration=1050;payloads.slice(0,3).forEach((p,i)=>{const origin=stackPoint(from,i,3);p.el.hidden=false;p.anchor=()=>{const r=rect(cards[i]);if(!r)return origin;const t=ease(clamp((performance.now()-start-i*150)/duration));const dest={x:r.left,y:r.top,w:r.width,h:r.height};return lerp(origin,dest,t)};});schedule();await wait(duration+320);clearMarks();hidePayloads();await clickAt(()=>card(0),()=>select(card(0)),{travel:340,dwell:110});await wait(220);beginFlight(1,2,[payloads[0]],anchor(()=>card(0)),hostAnchor(2,.6,.28));}
async function focusScene(){setPhase(5);localScene=2;const from=flightPoint();flight=null;clearMarks();setCursor(()=>from);const a=focusSelect()?anchor(focusSelect):hostAnchor(2,.6,.28);await move(a,400);
 // This is a drop, not a click: visually dock the carried task before loading it.
 const p=payloads[0],origin=stackPoint(position,0,1),t0=performance.now();p.anchor=()=>{const r=rect(focusSelect());return r?lerp(origin,{x:r.left,y:r.top,w:r.width,h:r.height},reach(clamp((performance.now()-t0)/420))):origin};schedule();await wait(420);send('load');hidePayloads();await wait(320);
 let started=0;await clickAt(startButton,()=>{started=performance.now();send('start');},{travel:330,dwell:100});
 // Move away from Start after the actual state transition; no jump to the idle anchor.
 await move(hostAnchor(2,.90,.32),450);await wait(Math.max(0,STORY_TIMER_MS-(performance.now()-started)));send('finish');await wait(450);
 const session=()=>find(2,'[data-story-session="complete"] .demo-timer-live')||find(2,'[data-story-session="complete"]');await move(anchor(session),380);await wait(120);beginFlight(2,3,[payloads[3]],anchor(session),hostAnchor(3,.65,.25));}
async function statsScene(){setPhase(7);localScene=3;const from=flightPoint();flight=null;setCursor(()=>from);await move(anchor(cell),550);const p=payloads[3],origin=stackPoint(position||safe(point(cell())),0,1),t0=performance.now();p.anchor=()=>{const r=rect(cell());return r?lerp(origin,{x:r.left,y:r.top,w:r.width,h:r.height},reach(clamp((performance.now()-t0)/480))):origin};await wait(480);send('record');hidePayloads();const c=cell();c?.classList.add('story-recorded');await wait(500);await move(()=>{const p=point(cell());return {x:p.x-28,y:p.y+28}},260);setPhase(8);schedule()}
function settleTo(i){stopLocal();hidePayloads();if(phase<2&&i>=1)finishTasks();if(phase<4&&i>=2)send('schedule');if(phase<6&&i>=3){send('load');send('finish');}clearMarks();if(i===1){beginFlight(0,1,payloads.slice(0,3),anchor(()=>row(2)?.querySelector('.task-row-title')||row(2)),hostAnchor(1,.42,.19));}else if(i===2){beginFlight(1,2,[payloads[0]],anchor(()=>card(0)),hostAnchor(2,.6,.28));}else if(i===3){beginFlight(2,3,[payloads[3]],hostAnchor(2,.58,.48),hostAnchor(3,.65,.25));}}
function instantScene(i){stopLocal();hidePayloads();if(i>=0&&phase<2)send('all-tasks');if(i>=1&&phase<4)send('schedule');if(i>=2&&phase<6){send('load');send('finish')}if(i>=3&&phase<8)send('record');setPhase([2,4,6,8][i]);cursor.hidden=true;}
function evaluate(){if(!autoActive||disabled||document.documentElement.dataset.storyReady!=='true'||secretOpen||autoMoving)return;
 let highest=-1;for(let i=0;i<4;i++)if(arrive(i))highest=i;
 if(instantMode){if(highest>=0&&phase<[2,4,6,8][highest])instantScene(highest);return}
 if(phase===0&&visibleScene(0)){run(tasksScene);}
 // If the next scene is already entering, resolve unfinished work before transporting.
 if(!autoActive&&highest>=1&&phase<highest*2){settleTo(highest);}
 // Start carrying as the next interface approaches, even if local animation was interrupted.
 const next=phase===1?1:phase===3?2:phase===5?3:-1;
 if(!autoActive&&next>0&&flightProgress(next)>.12){settleTo(next);}
 if(flight&&arrive(flight.to)){const to=flight.to;if(to===1)run(plannerScene);else if(to===2)run(focusScene);else run(statsScene);}
}
function paint(now){frame=0;
 // The camera is advanced before geometry is sampled, in this same frame.
 // No independent camera RAF or delayed scroll listener can race the pointer.
 advanceCamera(now);frameRects=new Map();
 try{
 evaluate();if(!autoActive||disabled||secretOpen||instantMode){cursor.hidden=true;return;}
 const previous=position;let progress=0;
 if(flight){progress=flightProgress(flight.to);position=flightPoint(progress);flight.pose=position;
   if(flight.lastProgress!==null&&Math.abs(progress-flight.lastProgress)>.00001){flight.direction=Math.sign(progress-flight.lastProgress);flight.lastTravel=now;const distance=previous?Math.hypot(position.x-previous.x,position.y-previous.y):0;if(distance>.12)tiltGoal=flightTilt(previous,position,turnEnvelope(progress));}
   if(now-flight.lastTravel>125||progress>=1)tiltGoal=0;
   flight.lastProgress=progress;
   cursor.hidden=flight.auto?false:!(visibleScene(flight.from)||progress>0||visibleScene(flight.to));
   if(flight.from<=1){if(progress>.035){if(!hidden.length){if(flight.from===0)hideSourceRows();else hide(card(0));}}else if(hidden.length){hidden.forEach(n=>n.removeAttribute('data-story-hidden'));hidden=[];}}
 }else if(motion){const t=clamp((now-motion.start)/motion.duration),b=safe(motion.to());position=motionPoint(motion,t,b);tiltGoal=0;if(t>=1){motion=null;tiltGoal=0;}}
 else if(cursorAnchor){position=safe(cursorAnchor());tiltGoal=0;}
 const dt=lastPaint?Math.min(50,Math.max(0,now-lastPaint)):16;lastPaint=now;
 // Shortest-arc, elapsed-time damping works at 60, 90 and 120 Hz without
 // spinning across the +/-180 degree seam or adding a CSS transition lag.
 const difference=wrapAngle(tiltGoal-tilt);tilt=wrapAngle(tilt+difference*(1-Math.exp(-dt/38)));if(Math.abs(wrapAngle(tiltGoal-tilt))<.1)tilt=tiltGoal;
 const rotation=`${tilt.toFixed(2)}deg`;if(cursor.style.getPropertyValue('--story-tilt')!==rotation)cursor.style.setProperty('--story-tilt',rotation);
 if(!flight&&phase>1)cursor.hidden=!visibleScene(localScene<0?0:localScene);if(phase===1&&cursorAnchor)cursor.hidden=!visibleScene(0);
 if(pressedTarget&&!inView(pressedTarget,targetPoint(pressedTarget)))clearPress();
 // Collect every geometry read before writing payload transforms or dimensions.
 const poses=[];for(const p of payloads){if(!p.el.hidden&&p.anchor)poses.push([p,p.anchor()]);}
 if(!menu.hidden&&menuAnchor){positionMenu();menu.style.visibility=visibleScene(0)?'visible':'hidden';}
 if(position)paintAt(cursor,position);
 for(const [p,pos] of poses){paintAt(p.el,pos);if(pos.w){const w=Math.min(pos.w,innerWidth-20)+'px',h=Math.max(22,pos.h)+'px';if(p.el.style.width!==w)p.el.style.width=w;if(p.el.style.height!==h)p.el.style.height=h;}p.el.toggleAttribute('data-compress',!!pos.w&&pos.w<75);const visibility=(cursor.hidden||flight&&progress<=.035)?'hidden':'visible';if(p.el.style.visibility!==visibility)p.el.style.visibility=visibility;}
 if(motion||flight&&now-flight.lastTravel<125||Math.abs(wrapAngle(tilt-tiltGoal))>.1||!flight&&poses.length&&(phase===3||phase===7||phase===5))schedule();
 }finally{frameRects=null;if(cameraJob)schedule();}
}
function schedule(){if(!frame)frame=requestAnimationFrame(paint)}
addEventListener('scroll',schedule,{passive:true});addEventListener('resize',schedule,{passive:true});reduced.addEventListener('change',()=>{if(autoActive&&reduced.matches){instantMode=true;stopLocal();hidePayloads();let i=-1;for(let j=0;j<4;j++)if(arrive(j))i=j;if(i>=0||phase>0)instantScene(Math.max(i,Math.min(3,Math.max(0,Math.floor((phase-1)/2)))))}schedule()});
new MutationObserver(schedule).observe(document.documentElement,{attributes:true,attributeFilter:['data-story-ready']});const ro=new ResizeObserver(schedule);hosts.forEach(h=>ro.observe(h));
// Real visitor input wins over the fictional cursor. Keep committed data and let the user explore freely.
function takeover(e){if(autoActive||disabled||!e.isTrusted||phase===8||secretOpen)return;const path=e.composedPath();if(!hosts.some(h=>path.includes(h))&&!path.some(n=>n instanceof Element&&n.matches('[data-mode-card]')))return;const el=path[0];if(!(el instanceof Element)||!el.closest('button,input,select,textarea,summary,[data-tour-task-id],.task-queue-row'))return;disabled=true;stopLocal();hidePayloads();send('cancel');cursor.hidden=true;document.documentElement.dataset.storyPhase='manual';}
document.addEventListener('pointerdown',takeover,true);document.addEventListener('keydown',e=>{if(e.key!=='Tab')takeover(e)},true);
// Optional camera director. It drives the same native scroll/phase engine, never a
// second copy of the demo. The next camera move is gated on a completed scene.
const launchers=[...document.querySelectorAll('[data-walkthrough-start]')];
const hud=document.createElement('aside');hud.className='walkthrough-hud';hud.hidden=true;hud.setAttribute('aria-label','Walkthrough controls');hud.innerHTML='<div class="walkthrough-status"><span class="walkthrough-kicker">Playing walkthrough</span><strong role="status" aria-live="polite">Getting ready</strong><div class="walkthrough-steps" aria-hidden="true"><i></i><i></i><i></i><i></i></div></div><button type="button" class="walkthrough-stop"><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg> Stop</button>';document.body.append(hud);
const stopButton=hud.querySelector('button');
const cameraScroll=y=>{if(window.ControlTourScroll?.driveFrame)window.ControlTourScroll.driveFrame(y);else window.scrollTo({top:y,behavior:'instant'});};
// Only a deliberate Watch link should start playback, and only once.
let requestedPlayback = location.hash === '#watch';
function syncLaunchers(){
 if(requestedPlayback && document.documentElement.dataset.storyReady === 'true'){
  requestedPlayback = false;
  history.replaceState(null, '', location.pathname + location.search);
  startWalkthrough();
 }
 launchers.forEach(b=>{b.disabled=autoActive||document.documentElement.dataset.storyReady!=='true';b.querySelector('span').textContent=b.classList.contains('watch-primary')?'Watch':phase||disabled?'Replay walkthrough':'Watch walkthrough';});}
function labelStage(i){hud.querySelector('strong').textContent=['Creating tasks','Arranging the day','Running a 15-minute session','Recording progress','Walkthrough complete'][i];hud.querySelectorAll('.walkthrough-steps i').forEach((n,j)=>{n.classList.toggle('done',j<i);n.classList.toggle('active',j===i)});}
function stopWalkthrough(){if(!autoActive)return;autoActive=false;stopLocal();hidePayloads();cursor.hidden=true;if(phase!==8)send('cancel');autoMoving=false;autoToken++;cameraJob=null;if(flight?.auto){flight.handoff={point:position||flight.pose||flight.auto.origin,y:scrollY};flight.auto=null;}cancelAnimationFrame(autoFrame);autoFrame=0;autoResolve?.(false);autoResolve=null;window.ControlTourScroll?.restore(scrollY);document.documentElement.removeAttribute('data-walkthrough');hud.hidden=true;document.querySelectorAll('[data-walkthrough-inert]').forEach(el=>{el.inert=false;el.removeAttribute('data-walkthrough-inert')});syncLaunchers();schedule();}
function resetStory(){stopLocal();hidePayloads();disabled=false;instantMode=reduced.matches;position=null;cursorAnchor=null;localScene=-1;tilt=tiltGoal=0;moveCount=0;lastPaint=0;cursor.hidden=true;send('reset');setPhase(0);}
// Use the unpinned document coordinate, not the currently stuck panel rectangle.
function stageY(i){const h=hosts[i],s=h.closest('.chapter-section')||h.closest('section')||h,track=s.closest('.scene-track')||s;const header=innerWidth<=900?130:100;const r=h.getBoundingClientRect(),sr=s.getBoundingClientRect();const top=track.getBoundingClientRect().top+scrollY;let offset=r.top-sr.top;if(getComputedStyle(h).position==='sticky'){const previous=h.style.position;h.style.position='relative';offset=h.getBoundingClientRect().top-s.getBoundingClientRect().top;h.style.position=previous;}const cellOffset=i===3&&cell()?point(cell()).y-r.top:0;const target=i===3&&innerWidth<=900?cellOffset:0;const preferred=i===3&&innerWidth<=900?Math.max(header,innerHeight*.35):header+16;let y=top+offset+target-preferred;if(i!==3)y=Math.max(top,y);return clamp(y,0,Math.max(0,document.documentElement.scrollHeight-innerHeight));}
function animateCamera(getY,token){return new Promise(resolve=>{
 if(!autoActive||token!==autoToken){resolve(false);return;}
 autoMoving=true;autoResolve=resolve;const from=scrollY,to=getY(),delta=to-from;
 const duration=reduced.matches?0:Math.abs(delta)<1?0:clamp(1550+Math.abs(delta)*1.05,2200,4800);
 if(flight&&!instantMode){flight.auto={origin:position||flight.departure,progress:0};flight.handoff=null;}
 cameraJob={from,to,delta,duration,start:performance.now(),token,resolve};schedule();
 });}
function advanceCamera(now){const job=cameraJob;if(!job)return;
 if(!autoActive||job.token!==autoToken){cameraJob=null;job.resolve(false);return;}
 const t=job.duration?clamp((now-job.start)/job.duration):1;
 // A single continuous easing curve, no chained scrollTo calls or section jumps.
 // Slight lead-in for the arrow's dive; the page accelerates with it.
 const p=job.delta>0?reach(clamp(t+.10*Math.sin(Math.PI*t))):reach(t);
 if(flight?.auto)flight.auto.progress=p;
 const nextY=Math.round(mix(job.from,job.to,p));if(nextY!==scrollY)cameraScroll(nextY);
 if(t>=1){cameraJob=null;autoResolve=null;autoMoving=false;job.resolve(true);}
}
function untilPhase(expected,token){return new Promise(resolve=>{const start=performance.now();autoResolve=resolve;function tick(now){if(!autoActive||token!==autoToken){resolve(false);return;}if(disabled||now-start>60000){stopWalkthrough();return;}if(phase>=expected){autoFrame=0;autoResolve=null;resolve(true);return;}autoFrame=requestAnimationFrame(tick);}autoFrame=requestAnimationFrame(tick);});}
async function startWalkthrough(){if(autoActive||secretOpen||document.documentElement.dataset.storyReady!=='true')return;autoActive=true;autoMoving=true;const token=++autoToken;window.ControlTourScroll?.freeze();resetStory();document.documentElement.setAttribute('data-walkthrough','');hud.hidden=false;document.querySelectorAll('body > header, body > main, body > footer').forEach(el=>{if(!el.inert){el.inert=true;el.setAttribute('data-walkthrough-inert','')}});syncLaunchers();stopButton.focus({preventScroll:true});
 try{for(let i=0;i<4;i++){labelStage(i);if(!await animateCamera(()=>stageY(i),token))return;if(!await untilPhase((i+1)*2,token))return;}labelStage(4);const closing=document.getElementById('closing');if(closing&&!await animateCamera(()=>clamp(closing.getBoundingClientRect().top+scrollY-80,0,document.documentElement.scrollHeight-innerHeight),token))return;if(autoActive&&token===autoToken)stopWalkthrough();}catch(e){console.error('Control walkthrough:',e);if(token===autoToken)stopWalkthrough();}}
launchers.forEach(b=>b.addEventListener('click',startWalkthrough));stopButton.addEventListener('click',()=>{stopWalkthrough();const nav=document.querySelector('[data-tab][aria-current="location"]');nav?.focus({preventScroll:true});});
// Ignore visitor input during playback; the persistent Stop button remains usable.
function guardPlayback(e){if(!autoActive||hud.contains(e.target))return;e.preventDefault();e.stopImmediatePropagation();}
for(const type of ['wheel','touchstart','touchmove','pointerdown','click'])window.addEventListener(type,guardPlayback,{capture:true,passive:false});
window.addEventListener('keydown',e=>{if(!autoActive)return;if(hud.contains(e.target)&&['Enter',' '].includes(e.key))return;e.preventDefault();e.stopImmediatePropagation();},{capture:true});
new MutationObserver(syncLaunchers).observe(document.documentElement,{attributes:true,attributeFilter:['data-story-ready','data-story-phase']});syncLaunchers();
window.ControlStory={get phase(){return phase},get disabled(){return disabled},get walkthrough(){return autoActive}};schedule();
})();
