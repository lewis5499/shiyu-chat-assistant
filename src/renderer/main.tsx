import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope';
import './styles.css';
import './workspace.css';
import App from './App';

// Set this before the first paint so the Windows rounded shell also applies to the splash screen.
document.documentElement.dataset.platform = window.shiyu.platform;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

