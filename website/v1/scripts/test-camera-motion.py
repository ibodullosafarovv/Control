from playwright.sync_api import sync_playwright
from pathlib import Path
import os, math, re
base=Path(__file__).resolve().parent/'cursor-fixture'; assets=base.parent.parent/'public/assets'
html=(base/'index.html').read_text().replace('<link rel="stylesheet" href="continuous-story.css">','<style>'+(assets/'continuous-story.css').read_text()+'</style>').replace('<script src="continuous-story.js"></script>','<script>'+(assets/'continuous-story.js').read_text()+'</script>')
html=html.replace('<body>','<body><section id="intro" style="height:900px"><button data-walkthrough-start><span>Watch walkthrough</span></button></section>',1).replace('<script>\nconst [t,p,f,s]', '<section id="closing"><button data-walkthrough-start><span>Watch walkthrough</span></button></section><script>\nconst [t,p,f,s]',1)
# Fixture mirrors the reset bridge for replay; production uses React state reset.
html=html.replace("if(action==='draft')", "if(action==='reset'){t.getElementById('rows').replaceChildren();t.querySelector('input').value='';p.querySelectorAll('[data-tour-task-id]').forEach(e=>e.remove());f.querySelector('[data-story-session]')?.remove();f.querySelector('select').selectedIndex=0;delete s.querySelector('button').dataset.storySecret;s.querySelector('button').textContent='·'}if(action==='draft')",1)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']); page=b.new_page(viewport={'width':1440,'height':900});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.clock.install();page.set_content(html)
 page.evaluate("""window.samples=[];function sample(now){const el=document.querySelector('.control-story-cursor'),m=new DOMMatrix(el.style.transform||'none');samples.push({t:now,phase:ControlStory.phase,y:scrollY,x:m.m41,cy:m.m42,angle:parseFloat(el.style.getPropertyValue('--story-tilt'))||0,hidden:el.hidden,auto:ControlStory.walkthrough});requestAnimationFrame(sample)}requestAnimationFrame(sample)""")
 page.locator('[data-walkthrough-start]').first.evaluate('e=>e.click()');page.clock.run_for(55000)
 assert page.evaluate('ControlStory.phase')==8 and not page.evaluate('ControlStory.walkthrough');assert page.evaluate('events.filter(e=>e.action==="record").length')==1;assert not errors,errors
 events=page.evaluate('events.filter(e=>["prioritize","start"].includes(e.action))');assert len(events)==4
 for event in events:
  xy=[float(x) for x in re.findall(r'(-?\d+(?:\.\d+)?)px',event['pointer'])[:2]];assert event['visible'] and math.dist(xy,event['target'])<1,event
 samples=page.evaluate('samples');
 # Local actions retain normal pointer orientation after the flight settles.
 for phase in (1,3,5,7):
  local=[x for x in samples if x['phase']==phase and not x['hidden']]; assert local,phase
  stable=[x for x in local if x['t']>local[0]['t']+300]; assert stable and max(abs(x['angle']) for x in stable)<.3,(phase,max(abs(x['angle']) for x in stable))
 print('PASS: fixed orientation inside all four sections.')
 for phase in (2,4,6):
  frames=[x for x in samples if x['phase']==phase and x['auto'] and not x['hidden']];moving=[(a,c) for a,c in zip(frames,frames[1:]) if c['y']>a['y']];assert len(moving)>60,(phase,len(moving));largest=max(c['y']-a['y'] for a,c in moving);assert largest<45,(phase,largest)
  dives=[(a,c) for a,c in moving if c['cy']-a['cy']>.5 and abs(c['x']-a['x'])<2*(c['cy']-a['cy'])];
  # neutral heading -132° + displayed angle; down = 90°.
  aligned=[c for a,c in dives if abs(((c['angle']-132-90+180)%360)-180)<45];assert len(aligned)>8,(phase,len(dives),len(aligned));print(f'Phase {phase}: {len(moving)} moving frames, max {largest}px scroll step, {len(aligned)} downward-facing frames')
 print('PASS: full desktop autoplay, continuous camera movement, downward-facing rotation, click alignment, exactly one 15-minute record.');b.close()
