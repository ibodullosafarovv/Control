import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

const root = import.meta.dirname;
export default defineConfig({
  root,
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { 'canvas-confetti': resolve(root, 'no-confetti.ts') } },
  server: { host: '127.0.0.1', port: 4178, strictPort: true, fs: { allow: [resolve(root, '../../..')] } },
});
