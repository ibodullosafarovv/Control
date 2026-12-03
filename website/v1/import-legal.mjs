// Supply approved original HTML pages. Preserve their content and formatting, not inferred policy text.
import {readFileSync,writeFileSync} from 'node:fs';
const files=process.argv.slice(2);
if(files.length!==2){console.error('Usage: node import-legal.mjs /path/to/privacy.html /path/to/terms.html');process.exit(1)}
const pages=['privacy','terms'].map((name,i)=>{const text=readFileSync(files[i],'utf8');if(!/<html[\s>]/i.test(text)||!/<body[\s>]/i.test(text)||/data-legal-pending/.test(text)||!(name==='privacy'?/privacy/i:/terms|license/i).test(text))throw new Error('Expected approved full '+name+' HTML document');return {name,text};});
for(const {name,text} of pages)writeFileSync(new URL(`./${name}/index.html`,import.meta.url),text);
const sitemapPath=new URL('./public/sitemap.xml',import.meta.url);let sitemap=readFileSync(sitemapPath,'utf8');for(const name of ['privacy','terms']){const url=`https://control.ibodullo.dev/${name}/`;if(!sitemap.includes(`<loc>${url}</loc>`))sitemap=sitemap.replace('</urlset>',`<url><loc>${url}</loc></url></urlset>`);}writeFileSync(sitemapPath,sitemap);
console.log('Imported both approved documents. Verify links and assets, then run npm run build.');
