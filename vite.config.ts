import { defineConfig } from 'vite'

// Served from a sub-path on GitHub Pages (/can_immigration_opinion/), so all
// asset URLs are relative. DuckDB-WASM's engine and workers are bundled as
// static assets (see src/db.ts) rather than fetched from a CDN.
export default defineConfig({
  base: './',
  optimizeDeps: { exclude: ['@duckdb/duckdb-wasm'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  worker: { format: 'es' }
})
