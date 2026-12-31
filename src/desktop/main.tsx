import { getLanguage, subscribeLanguage } from './language';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { QuickCapture } from './components/QuickCapture';
import './index.css';
import './styles/atmosphere.css';
import './styles/typography.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);

// The global-shortcut capture popup loads the same bundle with ?capture=1
// and renders only the tiny capture UI — no app state, no sync.
const isCapture = new URLSearchParams(window.location.search).has('capture');

document.documentElement.lang = getLanguage();

export function LocalizedWindow() {
  React.useSyncExternalStore(subscribeLanguage, getLanguage);
  return isCapture ? <QuickCapture /> : <App />;
}

root.render(
  <React.StrictMode>
    <LocalizedWindow />
  </React.StrictMode>
);
