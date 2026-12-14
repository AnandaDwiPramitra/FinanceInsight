import {createRoot} from 'react-dom/client';
import App from './App';
import './index.css';

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  const msg = String(reason?.message || reason || '');
  if (
    msg.includes('WebSocket') ||
    msg.includes('websocket') ||
    msg.includes('ERR_CONNECTION_REFUSED') ||
    msg.includes('closed without opened')
  ) {
    event.preventDefault();
  }
});

createRoot(document.getElementById('root')!).render(<App />);

// Daftarkan Service Worker (PWA) supaya app shell bisa dibuka offline.
// Hanya di production (bukan localhost dev) dan hanya kalau didukung.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service Worker gagal didaftarkan — aplikasi tetap jalan online.
    });
  });
}
