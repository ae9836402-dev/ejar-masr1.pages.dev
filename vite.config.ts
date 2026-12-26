import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        // Vendor code in its own files: a change to the app's own code does not make browsers download Firebase or React again.
        // A function (not a list of package names) so EVERYTHING a package pulls in follows it into its chunk: React 19 keeps react-dom's real code in
        // react-dom/client, which a name list does not reach, and that silently moved ~60 KB into the app's own file.
        manualChunks(id: string) {
          const p = id.replace(/\\/g, '/') // Windows paths too
          if (!p.includes('/node_modules/')) return undefined
          if (/\/node_modules\/(@firebase|firebase)\//.test(p)) return 'firebase'
          if (/\/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom)\//.test(p)) return 'react'
          return undefined
        },
      },
    },
  },
})
