import {readFileSync} from 'node:fs';
for(const page of ['privacy','terms']){if(readFileSync(new URL(`./${page}/index.html`,import.meta.url),'utf8').includes('data-legal-pending')){console.error('Production build blocked: import the approved privacy and terms documents with node import-legal.mjs first.');process.exit(1)}}
