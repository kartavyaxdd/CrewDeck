import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the built index.html loads its assets over file:// inside Electron.
export default defineConfig({ plugins: [react()], base: './', build: { outDir: 'dist', emptyOutDir: true } });
