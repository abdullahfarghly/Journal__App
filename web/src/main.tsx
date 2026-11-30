import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';
import './fonts-v2.css';
import './templates/radio.css';
import './templates/atlas.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline reading: only in the production build, so development always shows fresh files.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then(
      reg => reg.update().catch(() => {}),
      () => {},
    );
  });
}
