import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import type { Guest, ScoreEntry, Settings, Team, TeamLeadership } from '../../lib/domain/types';
import { LoadingMessage } from '../../components/LoadingMessage';
import GameArea from './GameArea';
import NicknameCard from './NicknameCard';
import TeamLabel from '../../components/TeamLabel';
import { displayTeamName } from '../../lib/domain/teams';
import { bonusOrderPath } from '../bonus-host/bonusData';
import { useRankSecret } from '../bonus-host/useRankSecret';
import { useNicknames } from '../../components/useNicknames';
import PassLeadership from './PassLeadership';
import { useTeamLeadershipState, type TeamLeadershipState } from './useTeamLeadership';
import { HowToPlayGames, HowToPlaySection } from './HowToPlaySection';
import SignedOutTeam from './SignedOutTeam';
import { useDbValue, useOnline } from './useDbValue';
import {
  activityLabel,
  findTeamByCode,
  readableTextColor,
  teamColor,
  teamMembers,
  teamScoreHistory,
  teamStanding,
  type GuestMap,
  type ScoreLogMap,
  type TeamMap,
} from './teamPageData';
import './team-page.css';
import { isBoardHidden, useLeaderPresence, useScreenWakeLock } from './leaderPresence';

export const TEAM_NOT_FOUND_MESSAGE = 'Team not found - ask check-in';
export const RANK_HIDDEN_MESSAGE = 'Rank hidden until the winners are announced';
export const LEADER_TIP_STORAGE_KEY = 'spot-games:leader-tip-dismissed';
export const LEADER_TIP_MESSAGE = 'Keep this page open. Games appear here.';

function isLeaderTipDismissed(): boolean {
  try {
    return window.localStorage.getItem(LEADER_TIP_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveLeaderTipDismissed(): void {
  try {
    window.localStorage.setItem(LEADER_TIP_STORAGE_KEY, '1');
  } catch {
    // Ignore storage errors; component state still hides the tip for this session.
  }
}

export interface TeamPageProps {
  /** Database to use (defaults to the app-wide db). */
  db?: Db;
  eventId?: string;
}

function formatTime(at: number): string {
  if (!Number.isFinite(at)) return '';
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatPoints(points: number): string {
  return points > 0 ? '+' + points : String(points);
}

/** Public leader page /t/:code. No login; the code in the link identifies the team. */
export default function TeamPage({ db = appDb, eventId = EVENT_ID }: TeamPageProps) {
  const { code } = useParams<{ code: string }>();
  const base = 'events/' + eventId;
  const teams = useDbValue<Record<string, Team>>(db, base + '/teams');
  const guests = useDbValue<Record<string, Guest>>(db, base + '/guests');
  const leadership = useDbValue<Record<string, TeamLeadership>>(db, base + '/leadership');
  const loadedTeam = teams.loaded ? findTeamByCode(teams.value as TeamMap, code) : null;
  const ready = teams.loaded && guests.loaded && leadership.loaded;
  const state = useTeamLeadershipState(
    db,
    eventId,
    loadedTeam,
    loadedTeam ? (leadership.value?.[loadedTeam.id] ?? null) : null,
    guests.value as GuestMap,
    ready,
  );

  if (loadedTeam && (state.phoneStatus === 'loading')) {
    return (
      <section className="page team-page">
        <h1>Team page</h1>
        <LoadingMessage />
      </section>
    );
  }
  if (loadedTeam && state.phoneStatus === 'signed-out') {
    return (
      <SignedOutTeam key={eventId + ':' + loadedTeam.id} team={loadedTeam} state={state}>
        <HowToPlayGames db={db} eventId={eventId} />
      </SignedOutTeam>
    );
  }
  return <ActiveTeamPage db={db} eventId={eventId} leadershipState={state} />;
}

function ActiveTeamPage({
  db = appDb,
  eventId = EVENT_ID,
  leadershipState,
}: TeamPageProps & { leadershipState: TeamLeadershipState }) {
  const { code } = useParams<{ code: string }>();
  const base = 'events/' + eventId;
  const teams = useDbValue<Record<string, Team>>(db, base + '/teams');
  const guests = useDbValue<Record<string, Guest>>(db, base + '/guests');
  const leadership = useDbValue<Record<string, TeamLeadership>>(db, base + '/leadership');
  const scoreLog = useDbValue<Record<string, ScoreEntry>>(db, base + '/scoreLog');
  const settings = useDbValue<Settings>(db, base + '/settings');
  const display = useDbValue<unknown>(db, base + '/display');
  const tieOrder = useDbValue<unknown>(db, bonusOrderPath(eventId));
  const rankSecret = useRankSecret(db, eventId);
  const online = useOnline(db);
  const nicknames = useNicknames(db, eventId);
  const [gameOpen, setGameOpen] = useState(false);
  const [tipDismissed, setTipDismissed] = useState<boolean>(() => isLeaderTipDismissed());
  const onAnyOpenChange = useCallback((open: boolean) => setGameOpen(open), []);
  const dismissTip = () => {
    saveLeaderTipDismissed();
    setTipDismissed(true);
  };

  const loadedTeam = teams.loaded ? findTeamByCode(teams.value as TeamMap, code) : null;
  const teamLeadership = loadedTeam ? (leadership.value?.[loadedTeam.id] ?? null) : null;
  const leadershipReady = teams.loaded && guests.loaded && leadership.loaded;

  // Presence and the wake lock only apply to an active leader phone.
  const activeLeaderTeamId =
    loadedTeam && leadershipReady && !leadershipState.isViewOnly && !leadershipState.showNameForm
      ? loadedTeam.id
      : null;
  useLeaderPresence(db, eventId, activeLeaderTeamId, leadershipState.phoneRecord ?? null);
  useScreenWakeLock(activeLeaderTeamId !== null && gameOpen);

  // T94: when a game opens, the banner is fully below the top bar and the game right under it, also
  // on a phone that was scrolled. Never while the leader is typing, for example a nickname.
  const bannerRef = useRef<HTMLElement | null>(null);
  const gameFirst = activeLeaderTeamId !== null && gameOpen;
  useEffect(() => {
    if (!gameFirst || document.activeElement?.matches('input, textarea, select')) return;
    bannerRef.current?.scrollIntoView?.({ block: 'start' });
  }, [gameFirst]);

  const offlineBadge = online ? null : (
    <span className="team-offline-badge" role="status" data-testid="offline-badge">
      offline
    </span>
  );

  if (!teams.loaded) {
    return (
      <section className="page team-page">
        <h1>Team page</h1>
        <LoadingMessage />
      </section>
    );
  }

  const team = loadedTeam;
  if (!team) {
    return (
      <section className="page team-page team-not-found">
        <h1>Team page</h1>
        {offlineBadge}
        <p role="alert" className="team-not-found-message">
          {TEAM_NOT_FOUND_MESSAGE}
        </p>
      </section>
    );
  }

  const members = teamMembers(guests.value as GuestMap, team, teamLeadership);
  const standing = teamStanding(teams.value as TeamMap, scoreLog.value, team.id, tieOrder.value);
  const history = teamScoreHistory(scoreLog.value as ScoreLogMap, team.id, 10);
  const color = teamColor(settings.value?.teamColors, team.color);
  const bannerStyle = color?.hex
    ? { backgroundColor: color.hex, color: readableTextColor(color.hex) }
    : undefined;
  // "Prepare" hides the board until "End", but phones show the rank as soon as 1st place is revealed (#220).
  const rankLoaded = display.loaded && rankSecret.loaded;
  const rankHidden = rankSecret.secret || (isBoardHidden(display.value) && !rankSecret.announced);

  const canPlay = !leadershipState.isViewOnly && !leadershipState.showNameForm;

  return (
    <section
      className={'page team-page' + (canPlay && gameOpen ? ' team-page--game-first' : '')}
      data-game-open={canPlay && gameOpen ? 'true' : 'false'}
      data-view-only={leadershipState.isViewOnly ? 'true' : 'false'}
    >
      <header
        ref={bannerRef}
        className="team-banner"
        style={bannerStyle}
        data-testid="team-banner"
        data-color={team.color}
      >
        <div className="team-banner-main">
          <div className="team-banner-info">
            <div className="team-banner-top">
              <p className="team-banner-label">Your team</p>
              {offlineBadge}
            </div>
            <h1 className="team-name">
              <TeamLabel team={team} nickname={nicknames.of(team.id)} on={nicknames.on} />
            </h1>
            <p className="team-color-name">
              {[
                // With a nickname the big name is only the nickname, so the short name "Red-1"
                // shows once here, and the leader can tell staff which team they are (#200).
                nicknames.on && nicknames.of(team.id)
                  ? displayTeamName(team)
                  : typeof team.teamNumber === 'number'
                    ? 'Team number ' + team.teamNumber
                    : null,
                typeof team.packetNumber === 'number' ? 'Packet ' + team.packetNumber : null,
                color?.name,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>

          {!leadershipState.showNameForm ? (
            <div className="team-banner-stats">
              {rankLoaded && !rankHidden ? (
                <div className="team-banner-stat">
                  <span className="team-banner-stat-label">Rank</span>
                  <span className="team-banner-stat-value" data-testid="team-rank" aria-live="polite">
                    {standing.rank === null ? (
                      <strong aria-label="No rank yet">-</strong>
                    ) : (
                      <>
                        <strong>{standing.rank}</strong> <small>of {standing.teamCount}</small>
                      </>
                    )}
                  </span>
                </div>
              ) : null}
              <div className="team-banner-stat">
                <span className="team-banner-stat-label">Points</span>
                <span className="team-banner-stat-value" data-testid="team-score" aria-live="polite">
                  <strong>{standing.total}</strong>
                </span>
              </div>
            </div>
          ) : null}
        </div>

        {!leadershipState.showNameForm && rankLoaded && rankHidden ? (
          <p className="team-rank-hidden" data-testid="team-rank-hidden" aria-live="polite">
            {RANK_HIDDEN_MESSAGE}
          </p>
        ) : null}

        {/* T96: not during a game, where its height pushes Submit off a small phone. */}
        {canPlay && !tipDismissed && !gameOpen ? (
          <aside className="team-tip" role="note" data-testid="leader-tip">
            <p>{LEADER_TIP_MESSAGE}</p>
            <button type="button" className="btn btn-small" onClick={dismissTip}>
              Got it
            </button>
          </aside>
        ) : null}
      </header>

      {leadershipState.showNameForm ? (
        <PassLeadership team={team} members={members} state={leadershipState} />
      ) : (
        <>
          {leadershipState.isViewOnly ? (
            <PassLeadership team={team} members={members} state={leadershipState} />
          ) : null}

          {leadership.loaded || guests.loaded ? (
            <section className="team-section team-members-section" aria-labelledby="team-members-title">
              <h2 id="team-members-title">Team members</h2>
              {members.length === 0 ? (
                <p className="muted">No members yet.</p>
              ) : (
                <ul className="team-members">
                  {members.map((m) => (
                    <li key={m.id}>
                      <span className="team-member-name">{m.fullName}</span>
                      {m.isLeader ? <span className="team-leader-tag">Leader</span> : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {canPlay ? <PassLeadership team={team} members={members} state={leadershipState} /> : null}

          {canPlay ? (
            <>
              <GameArea team={team} eventId={eventId} db={db} onAnyOpenChange={onAnyOpenChange} />
              <HowToPlaySection db={db} eventId={eventId} />

              <section className="team-section team-history-section" aria-labelledby="team-history-title">
                <h2 id="team-history-title">Score history</h2>
                {history.length === 0 ? (
                  <p className="muted">No score entries yet.</p>
                ) : (
                  <ol className="team-history">
                    {history.map((e) => (
                      <li key={e.id} className={e.undone ? 'is-undone' : undefined}>
                        <span className={'team-history-points' + (e.points < 0 ? ' is-negative' : '')}>
                          {formatPoints(e.points)}
                        </span>
                        <span className="team-history-activity">
                          {activityLabel(settings.value?.scoring, e)}
                          {e.undone ? <span className="team-history-undone"> (undone)</span> : null}
                        </span>
                        <time className="team-history-time" dateTime={new Date(e.at).toISOString()}>
                          {formatTime(e.at)}
                        </time>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </>
          ) : null}

          {canPlay ? null : <HowToPlaySection db={db} eventId={eventId} />}

          <NicknameCard db={db} eventId={eventId} team={team} viewOnly={leadershipState.isViewOnly} />
        </>
      )}
    </section>
  );
}
