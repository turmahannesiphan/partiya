import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// В деве фронт и API на разных портах, проксируем — тогда cookie
// остаются same-origin и не нужен CORS с credentials
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
      '/socket.io': { target: 'http://localhost:4000', ws: true },
    },
  },
})
