import { Route, Routes } from 'react-router-dom';
import HomePage from './features/home';
import CheckinPage from './features/checkin';
import ScorePage from './features/scoring';
import ScoreSettingsPage from './features/scoring/settings';
import HostPage from './features/host';
import SettingsPage from './features/settings';
import BoardPage from './features/board';
import TeamPage from './features/team-page';
import NotFoundPage from './features/not-found';
import EarlyBirdPage from './features/earlybird';
import VerseHostPage from './features/verse-host';

/** All app routes, registered once. */
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/checkin" element={<CheckinPage />} />
      <Route path="/score" element={<ScorePage />} />
      <Route path="/score/settings" element={<ScoreSettingsPage />} />
      <Route path="/earlybird" element={<EarlyBirdPage />} />
      <Route path="/host" element={<HostPage />} />
      <Route path="/host/verse" element={<VerseHostPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/board" element={<BoardPage />} />
      <Route path="/t/:code" element={<TeamPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
