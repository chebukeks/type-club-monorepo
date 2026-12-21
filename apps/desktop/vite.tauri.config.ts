import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(env.VITE_SITE_URL || '')
  return {
    define: {
      'import.meta.env.VITE_FILE_SYNC': JSON.stringify(env.VITE_FILE_SYNC ?? String(local)),
      'import.meta.env.VITE_PROJECT_SYNC': JSON.stringify(env.VITE_PROJECT_SYNC ?? String(local)),
    },
    server: {
      host: '127.0.0.1',
      port: 5174,
      strictPort: true,
      watch: { ignored: ['**/src-tauri/**', '**/release/**', '**/dist-tauri/**', '**/*.log'] },
    },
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
  }
})
