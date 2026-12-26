import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 預覽版：不用部署就能操作的議事畫面（假的登入、資料存在瀏覽器分頁裡）。npm run build:preview → dist-preview/
export default defineConfig({
  root: 'preview',
  base: './',
  plugins: [react()],
  build: { outDir: '../dist-preview', emptyOutDir: true },
});
