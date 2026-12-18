import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './styles/tokens.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Missing #root mount node');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
