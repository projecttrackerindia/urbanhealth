import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { MOCK } from '@/api/client';
import { App } from './App';
import { Providers, makeQueryClient } from './providers';
import './styles.css';

async function boot() {
  if (MOCK) {
    const { installMock } = await import('@/api/mock');
    installMock();
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <Providers client={makeQueryClient()}>
          <App />
        </Providers>
      </BrowserRouter>
    </StrictMode>,
  );
}
void boot();
