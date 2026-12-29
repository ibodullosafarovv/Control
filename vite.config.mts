import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

// The app window holds private data, so the packaged page may only run its own
// code and only talk to Google Fonts. Development needs Vite's inline scripts.
const contentPolicy: Plugin = {
  name: 'content-policy',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    injectTo: 'head-prepend',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: [
        "default-src 'none'", "script-src 'self'", "connect-src 'self'", "media-src 'self'",
        "img-src 'self' data: blob:", 'worker-src blob:',
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "base-uri 'none'", "form-action 'none'",
      ].join('; '),
    },
  }],
};

export default defineConfig({
  plugins: [react(), tailwindcss(), contentPolicy],
  base: './',
  publicDir: 'src/desktop/public',
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src/desktop'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const pkg = id.split('/node_modules/').at(-1)?.split('/')[0];
          if (pkg === 'react' || pkg === 'react-dom' || pkg === 'scheduler') return 'react';
          if (pkg === 'simple-icons') return 'icons';
          if (pkg === 'date-fns') return 'calendar';
          return undefined;
        },
      },
    },
  },
});
