from playwright.sync_api import sync_playwright
import re, math, os
from pathlib import Path
base=Path(__file__).resolve().parent / "cursor-fixture"
assets=base.parent.parent / "public" / "assets"
html=(base/"index.html").read_text().replace('<link rel="stylesheet" href="continuous-story.css">',"<style>"+(assets/"continuous-story.css").read_text()+"</style>").replace('<script src="continuous-story.js"></script>',"<script>"+(assets/"continuous-story.js").read_text()+"</script>")
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1440,'height':900})
    errs=[];page.on('pageerror',lambda e: errs.append(str(e)))
    page.clock.install();page.set_content(html)
    # Sample real animation frames, including cursor attitude, before the first priority commit.
    page.evaluate("""window.trace=[];function traceFrame(){const c=document.querySelector('.control-story-cursor');if(c&&!c.hidden)trace.push({t:performance.now(),xy:c.style.transform,angle:parseFloat(c.style.getPropertyValue('--story-tilt'))||0});requestAnimationFrame(traceFrame)}requestAnimationFrame(traceFrame)""")
    page.clock.run_for(35000)
    samples=page.evaluate('trace');assert len(samples)>100
    angles=[s['angle'] for s in samples];assert max(abs(x) for x in angles)<.2, (min(angles),max(angles))
    assert page.locator('.story-pointer-shape').count()==1
    print('Local orientation range:',round(min(angles),1),round(max(angles),1),'degrees')
    assert page.evaluate('ControlStory.phase')==2,page.evaluate('ControlStory.phase')
    events=page.evaluate('events.filter(e=>e.action==="prioritize")');print('priorities',events)
    for event in events:
        xy=[float(x) for x in re.findall(r'(-?\d+(?:\.\d+)?)px',event['pointer'])[:2]]
        assert event['visible'] and math.dist(xy,event['target'])<1,(xy,event['target'])
        assert event['pointer']==event['ripple']
    # Scroll in increments through the first flight; the cursor should descend
    # visibly, remain within the viewport, and retrace the curve on reversal.
    def scroll_sample(offset):
        page.evaluate(f'window.scrollTo(0,{offset}); dispatchEvent(new Event("scroll"))')
        page.clock.run_for(64)
        return page.locator('.control-story-cursor').evaluate('(e)=>{const m=new DOMMatrix(e.style.transform);return [m.m41,m.m42]}')
    offsets=[410,480,550,620,690,760,830,900]
    path=[]; flight_angles=[]
    for x in offsets:
        path.append(scroll_sample(x))
        flight_angles.append(page.locator(".control-story-cursor").evaluate("e=>parseFloat(e.style.getPropertyValue('--story-tilt'))||0"))
    print("Flight angles:",flight_angles)
    assert min(flight_angles)<-65,flight_angles
    print('Flight sample:',path)
    assert max(y for x,y in path)-min(y for x,y in path)>70,path
    assert all(10<=x<=1410 and 72<=y<=864 for x,y in path),path
    assert page.evaluate('ControlStory.phase')==2
    reverse=[scroll_sample(x) for x in reversed(offsets)]
    assert all(math.dist(a,b)<1 for a,b in zip(path,reversed(reverse))), (path,reverse)
    assert page.locator('[data-story-object="t1"] small').text_content()=='15m'
    assert page.locator('[data-story-object="session"] small').text_content()=='15m'
    for offset,phase,ms in [(1400,4,8000),(2800,6,17000),(4200,8,6500)]:
        page.evaluate(f'window.scrollTo(0,{offset}); dispatchEvent(new Event("scroll"))');page.clock.run_for(ms);assert page.evaluate('ControlStory.phase')==phase,(phase,page.evaluate('ControlStory.phase'))
    events=page.evaluate('events.filter(e=>["start","record","load","finish"].includes(e.action))');print('focus/stats',events)
    start=next(e for e in events if e['action']=='start');xy=[float(x) for x in re.findall(r'(-?\d+(?:\.\d+)?)px',start['pointer'])[:2]];assert start['visible'] and math.dist(xy,start['target'])<1 and start['pointer']==start['ripple'];assert not next(e for e in events if e['action']=='record')['visible'];assert not errs,errs
    finish=next(e for e in events if e['action']=='finish');assert abs(finish['at']-start['at']-7600)<30
    assert page.locator('#actual-stats').locator('button').text_content()=='15m'
    page.close()
    page=browser.new_page(viewport={'width':1440,'height':900});page.clock.install();page.set_content(html);page.clock.run_for(5000);page.evaluate('scrollTo(0,4200); dispatchEvent(new Event("scroll"))');page.clock.run_for(8000);assert page.evaluate('ControlStory.phase')==8;assert page.evaluate('document.querySelectorAll("[data-story-pressed]").length')==0
    print('PASS fixture: precise click coordinates, state updates on release, no false heatmap click, fast jump.');browser.close()
