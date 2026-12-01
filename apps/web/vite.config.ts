import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// En desarrollo, /api y /health se reenvían a la API (VITE_API_TARGET en Docker).
const target = process.env.VITE_API_TARGET ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, host: true, proxy: { '/api': target, '/health': target } },
});
