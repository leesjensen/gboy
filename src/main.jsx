import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { startServiceWorker } from './appUpdate.js'

// Installs the service worker that caches the app shell for offline launches.
// New versions activate and reload on their own (hash routes are unaffected);
// the footer's "Check for updates" asks for one right away.
startServiceWorker()

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
