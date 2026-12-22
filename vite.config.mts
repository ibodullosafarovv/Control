import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
          if (pkg === 'lucide-react' || pkg === 'simple-icons') return 'icons';
          if (pkg === 'date-fns') return 'calendar';
          return undefined;
        },
      },
    },
  },
});
