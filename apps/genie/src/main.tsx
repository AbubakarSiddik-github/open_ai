import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { UiKitPage } from './UiKitPage';
import './index.css';

const isUiKit =
  typeof window !== 'undefined' && window.location.pathname.replace(/\/+$/, '') === '/ui-kit';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{isUiKit ? <UiKitPage /> : <App />}</React.StrictMode>
);
