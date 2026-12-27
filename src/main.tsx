import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './additions.css';
import './day.css';
import './views.css';
import './dialogs.css';
import './spaces.css';
import './point.css';
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
