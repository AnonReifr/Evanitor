import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/** Compile l'interface pour Tauri. La politique de sécurité (CSP) est dans src-tauri/tauri.conf.json. */
const root = import.meta.dirname
export default defineConfig({
  root: resolve(root, 'src'),
  resolve: { alias: { '@shared': resolve(root, 'src/shared'), '@rules': resolve(root, 'src/rules'), '@': resolve(root, 'src') } },
  plugins: [react(), tailwindcss()],
  worker: { format: 'es' },
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  build: { outDir: resolve(root, 'dist-ui'), emptyOutDir: true, chunkSizeWarningLimit: 6000 }
})
