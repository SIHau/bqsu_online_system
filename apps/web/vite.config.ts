import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 本機開發：VITE_API_PROXY 指向本機跑的伺服器（例：wrangler dev 的 http://localhost:8787）
export default defineConfig({
  plugins: [react()],
  server: process.env.VITE_API_PROXY ? { proxy: { '/api': process.env.VITE_API_PROXY } } : undefined,
});
