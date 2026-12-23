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
import WinnersHostPage, { WinnersScreen } from './features/winners';
import EventToolsPage from './features/event-tools';
import EmojiHostPage from './features/emoji-host';
import EarlyBirdPage from './features/earlybird';
import VerseHostPage from './features/verse-host';
import QuestionBoardPage from './features/questions';
import FamilyFeudHostPage from './features/family-feud-host';
import RehearsalPage from './features/rehearsal';
import ScreenPage from './features/screen';
import ReadyPage from './features/ready';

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
      <Route path="/host/ready" element={<ReadyPage />} />
      <Route path="/host/rehearsal" element={<RehearsalPage />} />
      <Route path="/host/verse" element={<VerseHostPage />} />
      <Route path="/host/emoji" element={<EmojiHostPage />} />
      <Route path="/host/questions" element={<QuestionBoardPage />} />
      <Route path="/host/winners" element={<WinnersHostPage />} />
      <Route path="/winners" element={<WinnersScreen />} />
      <Route path="/host/family-feud" element={<FamilyFeudHostPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/settings/event" element={<EventToolsPage />} />
      <Route path="/board" element={<BoardPage />} />
      <Route path="/screen" element={<ScreenPage />} />
      <Route path="/t/:code" element={<TeamPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
