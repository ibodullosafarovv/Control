import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {resolve} from 'node:path';
const pages=['features','integrations','guide','support','about','download','changelog','privacy','terms'];
export default defineConfig({plugins:[react()],base:'./',build:{rollupOptions:{input:Object.fromEntries([['home',resolve('index.html')],['tour',resolve('tour.html')],...pages.map(p=>[p,resolve(p,'index.html')])])}}});
