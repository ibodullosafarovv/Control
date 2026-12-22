(()=>{
const src=document.currentScript&&document.currentScript.src,
status=document.querySelector('#release-status'),
text=document.querySelector('#release-description'),
actions=document.querySelector('#release-actions');
function soon(){
if(status)status.textContent='Coming soon';
if(text)text.textContent='Control is not available for download yet.';
if(actions)actions.replaceChildren();
}
// Same rule as download-link.js: only an https (or same-origin) URL is ever linked.
function valid(url){
if(typeof url!=='string'||!url)return null;
try{const t=new URL(url,document.baseURI);return t.protocol==='https:'||t.origin===location.origin?t:null}catch{return null}
}
if(!src||!actions){soon();return}
fetch(new URL('release.json',src)).then(r=>r.ok?r.json():null).then(release=>{
const target=valid(release&&release.downloadUrl);
if(!target){soon();return}
const v=typeof release.version==='string'&&/^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/.test(release.version)?release.version:'';
if(status)status.textContent=v?'Version '+v:'Available';
if(text)text.textContent='For Macs with Apple silicon (M1 or later).';
const a=document.createElement('a');
a.className='button';a.href=target.href;a.rel='noopener';a.textContent='Download for Mac';
actions.replaceChildren(a);
}).catch(soon);
})();
