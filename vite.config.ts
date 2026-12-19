import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        // Vendor code in its own files: a change to the app's own code does not make browsers download Firebase or React again.
        manualChunks: { firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore/lite'], react: ['react', 'react-dom', 'react-router-dom'] },
      },
    },
  },
})
