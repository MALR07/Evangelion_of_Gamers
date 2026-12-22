import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { RetroToastHost } from './components/RetroFx.jsx';
import { LegalHost } from './components/Legal.jsx';
import './style.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
    <RetroToastHost />
    <LegalHost />
  </React.StrictMode>
);
