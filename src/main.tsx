import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { db, isDemoMode, EVENT_ID } from './lib/db';
import { seedDemoEvent } from './lib/domain/seed';
import '@fontsource-variable/plus-jakarta-sans';
import './styles/tokens.css';
import './styles/index.css';

async function bootstrap() {
  if (isDemoMode) {
    try {
      await seedDemoEvent(db, { teams: 30, eventId: EVENT_ID });
    } catch (error) {
      console.error('Seeding demo data failed', error);
    }
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
}

void bootstrap();
