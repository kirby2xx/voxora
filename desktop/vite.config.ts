import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
export default defineConfig({ base: './', plugins: [react(), tailwindcss()], build: { outDir: 'dist/renderer', target: 'chrome140', assetsInlineLimit: 0, rollupOptions: { input: ['index.html', 'overlay.html'] }, chunkSizeWarningLimit: 1400 } });
