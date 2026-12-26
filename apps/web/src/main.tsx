import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// 預覽模式：在瀏覽器裡跑伺服器程式，不需要部署（VITE_PREVIEW=1 建置）
if (import.meta.env.VITE_PREVIEW) await import('./preview');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
