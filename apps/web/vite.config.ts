import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 本機開發：VITE_API_PROXY 指向本機跑的伺服器（例：wrangler dev 的 http://localhost:8787）
export default defineConfig({
  plugins: [react()],
  // 預覽模式在載入前用到 top-level await
  build: { target: 'es2022' },
  server: process.env.VITE_API_PROXY ? { proxy: { '/api': process.env.VITE_API_PROXY } } : undefined,
});
