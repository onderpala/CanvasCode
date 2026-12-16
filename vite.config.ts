import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron/simple'

export default defineConfig({
  plugins: [
    react(),
    electron({
      main: {
        entry: 'electron/main.ts',
        // Has native code, so it is loaded from node_modules instead of bundled.
        vite: { build: { rollupOptions: { external: ['node-pty'] } } },
      },
      preload: { input: 'electron/preload.ts' },
    }),
  ],
  build: {
    // Monaco ships large chunks; the warning is noise for a desktop app.
    chunkSizeWarningLimit: 4000,
  },
  server: { port: 5273, strictPort: true },
})
