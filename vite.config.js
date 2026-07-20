import { defineConfig } from 'vite';

export default defineConfig({
  // Cloudflare's Vite setup inserts its integration into this array.
  plugins: [],
  // Relative asset URLs work locally, on custom domains, and under GitHub's
  // /Paperflow-PDF-editor/ project path.
  base: './',
});
