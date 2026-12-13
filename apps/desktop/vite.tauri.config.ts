import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  build: { outDir: 'dist-tauri', rollupOptions: { input: ['index.html', 'print.html'] } },
  plugins: [
    react(), tailwindcss(),
    {
      name: 'tauri-entry',
      transformIndexHtml: {
        order: 'pre',
        handler: html => html.replace('/src/main.tsx', '/src/tauriMain.ts'),
      },
    },
  ],
})
