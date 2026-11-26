import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
    proxy: { '/v1': 'http://127.0.0.1:8787' },
  },
});
