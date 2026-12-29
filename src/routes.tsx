import { Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import TeamPage from './features/team-page';
import NotFoundPage from './features/not-found';
import { LoadingMessage } from './components/LoadingMessage';
import { lazyWithRetry } from './components/lazyWithRetry';

// Staff, home, and projector pages load on demand so the leader page (/t/:code)
// downloads as little JavaScript as possible.
const HomePage = lazyWithRetry(() => import('./features/home'));
const CheckinPage = lazyWithRetry(() => import('./features/checkin'));
const ScorePage = lazyWithRetry(() => import('./features/scoring'));
const ScoreSettingsPage = lazyWithRetry(() => import('./features/scoring/settings'));
const HostPage = lazyWithRetry(() => import('./features/host'));
const SettingsPage = lazyWithRetry(() => import('./features/settings'));
const BoardPage = lazyWithRetry(() => import('./features/board'));
const WinnersHostPage = lazyWithRetry(() => import('./features/winners'));
const WinnersScreen = lazyWithRetry(() =>
  import('./features/winners').then((m) => ({ default: m.WinnersScreen })),
);
const EventToolsPage = lazyWithRetry(() => import('./features/event-tools'));
const EmojiHostPage = lazyWithRetry(() => import('./features/emoji-host'));
const EarlyBirdPage = lazyWithRetry(() => import('./features/earlybird'));
const VerseHostPage = lazyWithRetry(() => import('./features/verse-host'));
const QuestionBoardPage = lazyWithRetry(() => import('./features/questions'));
const FamilyFeudHostPage = lazyWithRetry(() => import('./features/family-feud-host'));
const BonusHostPage = lazyWithRetry(() => import('./features/bonus-host'));
const RehearsalPage = lazyWithRetry(() => import('./features/rehearsal'));
const ScreenPage = lazyWithRetry(() => import('./features/screen'));
const ReadyPage = lazyWithRetry(() => import('./features/ready'));
const JoinPage = lazyWithRetry(() => import('./features/join'));
const HelpPage = lazyWithRetry(() => import('./features/help'));

/** All app routes, registered once. */
export function AppRoutes() {
  return (
    <Suspense fallback={<LoadingMessage />}>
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
        <Route path="/host/bonus" element={<BonusHostPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/settings/event" element={<EventToolsPage />} />
        <Route path="/board" element={<BoardPage />} />
        <Route path="/screen" element={<ScreenPage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route path="/join" element={<JoinPage />} />
        <Route path="/t/:code" element={<TeamPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
