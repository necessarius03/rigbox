import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import { App } from './App';

document.documentElement.className = 't-light';
// The title row leaves room for the window buttons, which sit on a different side on each system.
const os = window.api.platform;
document.body.classList.add(os === 'win32' ? 'p-win' : os === 'darwin' ? 'p-mac' : 'p-linux');
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
