import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

const isUiKit =
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  window.location.pathname.replace(/\/+$/, '') === '/ui-kit';

async function bootstrap() {
  const root = ReactDOM.createRoot(document.getElementById('root')!);
  if (isUiKit) {
    const { UiKitPage } = await import('./UiKitPage');
    root.render(
      <React.StrictMode>
        <UiKitPage />
      </React.StrictMode>
    );
    return;
  }

  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

void bootstrap();
