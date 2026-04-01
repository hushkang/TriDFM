import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5388,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:5389',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:5389',
        changeOrigin: true,
      },
    },
  },
})
