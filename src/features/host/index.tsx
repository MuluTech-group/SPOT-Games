import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import type { LeadershipMap } from '../../lib/domain/leadership';
import type { ScoreEntry, Settings } from '../../lib/domain/types';
import { useDbValue } from '../board/useBoard';
import { ComebackSwitch } from '../family-feud-host/ComebackSwitch';
import { useNow } from '../../lib/db/useNow';
import type { Theme } from '../../lib/theme';
import {
  GAMES,
  availableGameFolders,
  buildOverview,
  buildScoresCsv,
  buildTeamRows,
  buildTeamsCsv,
  canUndo,
  downloadTextFile,
  feedEntries,
  gamePhase,
  gameStatusPath,
  normalizeDisplay,
  parseTopN,
  setBoardHidden,
  setBoardTopN,
  setScreenMode,
  setBigScreenTheme,
  setSideBoard,
  SCREEN_MODES,
  type ScreenMode,
  setGameOpen,
  teamSizeOf,
  undoFromHost,
  countConnectedLeaders,
  isLeaderConnected,
  type PresenceMap,
  type GuestMap,
  type ScoreLogMap,
  type TeamMap,
} from './hostData';
import { BonusCard } from '../bonus-host/BonusCard';
import { useBonusRunner } from '../bonus-host/bonusRunner';
import { NightPlanCard } from './NightPlanCard';
import { NicknameControls } from './NicknameControls';
import TeamLabel from '../../components/TeamLabel';
import { SoundBlockedNotice } from '../../components/SoundBlockedNotice';
import { JoinQrButton } from '../../components/JoinQr';
import { Icon } from '../../components/Icon';
import { useNicknames } from '../../components/useNicknames';
import { formatTeamLabel } from '../../lib/domain/nickname';
import { AutoBackupSwitch } from '../event-tools/AutoBackupSwitch';
import './host.css';

export interface HostPageProps {
  db?: Db;
  eventId?: string;
  /** Feature folders present in the build; defaults to the folders found by Vite. */
  gameFolders?: ReadonlySet<string>;
  /** Starts a file download (replaced in tests). */
  download?: (filename: string, text: string) => void;
}

/** Host page (/host), behind the staff PIN. */
export default function Page({ db = appDb, eventId = EVENT_ID, gameFolders, download }: HostPageProps) {
  return (
    <PinGate title="Host" db={db} eventId={eventId}>
      <HostContent db={db} eventId={eventId} gameFolders={gameFolders} download={download} />
    </PinGate>
  );
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function HostContent({
  db,
  eventId,
  gameFolders,
  download = downloadTextFile,
}: {
  db: Db;
  eventId: string;
  gameFolders?: ReadonlySet<string>;
  download?: (filename: string, text: string) => void;
}) {
  const id = useId();
  useBonusRunner(db, eventId);
  const teams = useDbValue<TeamMap>(db, eventPath('teams', eventId));
  const guests = useDbValue<GuestMap>(db, eventPath('guests', eventId));
  const leadership = useDbValue<LeadershipMap>(db, eventPath('leadership', eventId));
  const scoreLog = useDbValue<ScoreLogMap>(db, eventPath('scoreLog', eventId));
  const settings = useDbValue<Partial<Settings>>(db, eventPath('settings', eventId));
  const displayRaw = useDbValue<unknown>(db, eventPath('display', eventId));
  const display = normalizeDisplay(displayRaw.value);
  const presence = useDbValue<PresenceMap>(db, eventPath('presence', eventId));
  const now = useNow(db, 5000);
  const nicknames = useNicknames(db, eventId);

  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const rows = useMemo(
    () => buildTeamRows(teams.value, guests.value, scoreLog.value, settings.value?.teamColors, leadership.value),
    [teams.value, guests.value, scoreLog.value, settings.value, leadership.value],
  );
  const overview = useMemo(
    () => buildOverview(teams.value, guests.value, scoreLog.value, teamSizeOf(settings.value)),
    [teams.value, guests.value, scoreLog.value, settings.value],
  );
  const loaded = teams.loaded && guests.loaded && scoreLog.loaded && settings.loaded && displayRaw.loaded;
  const connectedLeaders = countConnectedLeaders(
    rows.map((r) => r.id),
    presence.value,
    now,
  );

  function onExport() {
    setError(null);
    try {
      download('teams.csv', buildTeamsCsv(rows.map((r) => ({ ...r, nickname: nicknames.of(r.id) ?? '' }))));
      download('scores.csv', buildScoresCsv(scoreLog.value, teams.value));
      setStatus('Downloaded teams.csv and scores.csv.');
    } catch (e) {
      setError('Could not export: ' + errText(e));
    }
  }

  return (
    <section className="page host-page" data-testid="host-page">
      <h1 className="host-title"><Icon name="microphone" size={28} /> Host</h1>
      <SoundBlockedNotice db={db} eventId={eventId} />
      <nav className="host-quick-links" aria-label="Host pages">
        <Link to="/host/ready"><Icon name="flag" size={18} /> Ready for tonight</Link>
        <Link to="/host/questions"><Icon name="help" size={18} /> Question board</Link>
        <Link to="/host/rehearsal"><Icon name="clapper" size={18} /> Rehearsal mode</Link>
        <JoinQrButton />
      </nav>
      {error ? (
        <p role="alert" className="host-error">
          {error}
        </p>
      ) : null}
      {status ? (
        <p role="status" className="host-status">
          {status}
        </p>
      ) : null}

      <BonusCard db={db} eventId={eventId} />
      <NightPlanCard db={db} eventId={eventId} />

      <DisplayControls
        db={db}
        eventId={eventId}
        hidden={display.boardHidden}
        topN={display.boardTopN}
        screen={display.screen}
        sideBoard={display.sideBoard}
        theme={display.theme}
        disabled={!loaded}
        onError={setError}
        onStatus={setStatus}
      />

      <NicknameControls db={db} eventId={eventId} teams={teams.value} />

      <section className="host-section" aria-labelledby="host-comeback-title">
        <h2 id="host-comeback-title">Comeback questions</h2>
        <ComebackSwitch db={db} eventId={eventId} settings={settings.value} />
      </section>

      <section className="host-section" aria-labelledby={id + '-overview'}>
        <h2 id={id + '-overview'}>Overview</h2>
        {!loaded ? <p className="muted">Loading…</p> : null}
        <dl className="host-cards">
          <div className="host-card">
            <dt>Guests checked in</dt>
            <dd data-testid="host-count-guests">{overview.guestsCheckedIn}</dd>
          </div>
          <div className="host-card">
            <dt>Teams</dt>
            <dd data-testid="host-count-teams">{overview.teams}</dd>
          </div>
          <div className="host-card">
            <dt>Open teams</dt>
            <dd data-testid="host-count-open">{overview.openTeams}</dd>
          </div>
          <div className="host-card">
            <dt>Score entries</dt>
            <dd data-testid="host-count-scores">{overview.scoreEntries}</dd>
          </div>
        </dl>
        <div className="host-table-wrap">
          <table className="host-table" aria-label="All teams">
            <thead>
              <tr>
                <th scope="col">Team</th>
                <th scope="col">Members</th>
                <th scope="col">Leader</th>
                <th scope="col">Score</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-testid="host-team-row" data-team={r.id}>
                  <th scope="row">
                    <span
                      className="host-chip"
                      style={r.colorHex ? { backgroundColor: r.colorHex } : undefined}
                      aria-hidden="true"
                    />
                    <TeamLabel team={teams.value?.[r.id] ?? { name: r.name }} nickname={nicknames.of(r.id)} on={nicknames.on} />
                    <span className="host-leader-page" data-testid="host-team-leader-page">
                      {isLeaderConnected(presence.value, r.id, now) ? (
                        <span className="host-leader-connected">Leader page connected</span>
                      ) : (
                        <span className="muted">Leader page not connected</span>
                      )}
                    </span>
                  </th>
                  <td data-testid="host-team-members">{r.members.length}</td>
                  <td data-testid="host-team-leader">{r.leaderName || <span className="muted">No leader</span>}</td>
                  <td data-testid="host-team-score">{r.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {loaded && rows.length === 0 ? <p className="muted">No teams yet.</p> : null}
        <p className="host-leaders-connected" data-testid="host-leaders-connected" aria-live="polite">
          {connectedLeaders} of {rows.length} leaders connected
        </p>
      </section>

      <p className="host-winners-link">
        <Link to="/host/winners"><Icon name="crown" size={18} /> Winners reveal</Link>
      </p>

      <GameControls db={db} eventId={eventId} gameFolders={gameFolders} disabled={!loaded} onError={setError} onStatus={setStatus} />

      <ScoreFeed
        db={db}
        eventId={eventId}
        log={scoreLog.value}
        teams={teams.value}
        disabled={!loaded}
        onError={setError}
        onStatus={setStatus}
      />

      <section className="host-section" aria-labelledby={id + '-export'}>
        <h2 id={id + '-export'}>Paper backup</h2>
        <p className="muted">
          Downloads teams.csv (team, member names, leader) and scores.csv (the full score log, including undone
          entries).
        </p>
        <button type="button" className="btn btn-primary" onClick={onExport} disabled={!loaded}>
          Export
        </button>
      </section>

      <AutoBackupSwitch db={db} eventId={eventId} />
    </section>
  );
}

function DisplayControls({
  db,
  eventId,
  hidden,
  topN,
  screen,
  sideBoard,
  theme,
  disabled,
  onError,
  onStatus,
}: {
  db: Db;
  eventId: string;
  hidden: boolean;
  topN: number;
  screen: ScreenMode;
  sideBoard: boolean;
  theme: Theme;
  disabled: boolean;
  onError: (m: string | null) => void;
  onStatus: (m: string | null) => void;
}) {
  const id = useId();
  const [topText, setTopText] = useState(String(topN));
  const [seenTop, setSeenTop] = useState(topN);
  const [busy, setBusy] = useState(false);
  if (seenTop !== topN) {
    setSeenTop(topN);
    setTopText(String(topN));
  }

  async function toggleHide() {
    onError(null);
    onStatus(null);
    setBusy(true);
    try {
      await setBoardHidden(db, eventId, !hidden);
      onStatus(!hidden ? 'Scores are now hidden on the board.' : 'Scores are now shown on the board.');
    } catch (e) {
      onError('Could not change the board: ' + errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function chooseScreen(mode: ScreenMode) {
    if (mode === screen) return;
    onError(null);
    onStatus(null);
    setBusy(true);
    try {
      await setScreenMode(db, eventId, mode);
      const label = SCREEN_MODES.find((m) => m.id === mode)?.label ?? mode;
      onStatus('Big screen: ' + label + '.');
    } catch (e) {
      onError('Could not change the big screen: ' + errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleSideBoard(enabled: boolean) {
    onError(null);
    onStatus(null);
    setBusy(true);
    try {
      await setSideBoard(db, eventId, enabled);
      onStatus(enabled ? 'Leaderboard beside the game: shown.' : 'Leaderboard beside the game: hidden.');
    } catch (e) {
      onError('Could not change the big screen: ' + errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function chooseTheme(next: Theme) {
    if (next === theme) return;
    onError(null);
    onStatus(null);
    setBusy(true);
    try {
      await setBigScreenTheme(db, eventId, next);
      onStatus('Big screen look: ' + (next === 'dark' ? 'Dark.' : 'Light.'));
    } catch (e) {
      onError('Could not change the big screen: ' + errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveTop() {
    onError(null);
    onStatus(null);
    const n = parseTopN(topText);
    if (n === null) {
      onError('Top N must be a whole number of 1 or more.');
      return;
    }
    setBusy(true);
    try {
      await setBoardTopN(db, eventId, n);
      onStatus('The board now shows the top ' + n + '.');
    } catch (e) {
      onError('Could not change the board: ' + errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="host-section" aria-labelledby={id + '-display'}>
      <h2 id={id + '-display'}>Display controls</h2>
      <p data-testid="host-board-state">
        Board: {hidden ? 'scores hidden' : 'scores shown'}, top {topN}
      </p>
      <button
        type="button"
        className="btn"
        aria-pressed={hidden}
        disabled={busy || disabled}
        onClick={toggleHide}
        data-testid="host-hide-toggle"
      >
        {hidden ? 'Show scores on board' : 'Hide scores on board'}
      </button>
      <form
        className="host-inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void saveTop();
        }}
      >
        <label htmlFor={id + '-top'}>Top N on board</label>
        <input
          id={id + '-top'}
          inputMode="numeric"
          value={topText}
          onChange={(e) => setTopText(e.target.value)}
        />
        <button type="submit" className="btn" disabled={busy || disabled}>
          Save top N
        </button>
      </form>
      <fieldset className="host-screen-choice" data-testid="host-screen-choice">
        <legend>Big screen</legend>
        {SCREEN_MODES.map((m) => (
          <label key={m.id} className="host-screen-option">
            <input
              type="radio"
              name={id + '-screen'}
              value={m.id}
              checked={screen === m.id}
              disabled={busy || disabled}
              onChange={() => void chooseScreen(m.id)}
            />
            {m.label}
          </label>
        ))}
        <label className="host-screen-option host-side-board-option">
          <input
            type="checkbox"
            checked={sideBoard}
            disabled={busy || disabled}
            onChange={(e) => void toggleSideBoard(e.target.checked)}
            data-testid="host-side-board-toggle"
          />
          Show leaderboard beside the game
        </label>
        <div className="host-screen-theme" role="group" aria-label="Big screen look" data-testid="host-screen-theme">
          <span className="host-screen-theme-label">Big screen look:</span>
          {(['light', 'dark'] as const).map((t) => (
            <label key={t} className="host-screen-option">
              <input
                type="radio"
                name={id + '-screen-theme'}
                value={t}
                checked={theme === t}
                disabled={busy || disabled}
                onChange={() => void chooseTheme(t)}
              />
              {t === 'light' ? 'Light' : 'Dark'}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="muted">
        A board opened with ?top=N or ?hide=1 in its address uses those values instead.
      </p>
    </section>
  );
}

function useGameStatus(db: Db, eventId: string, gameId: string) {
  return useDbValue<unknown>(db, gameStatusPath(eventId, gameId));
}

function GameControls({
  db,
  eventId,
  gameFolders,
  disabled,
  onError,
  onStatus,
}: {
  db: Db;
  eventId: string;
  gameFolders?: ReadonlySet<string>;
  disabled: boolean;
  onError: (m: string | null) => void;
  onStatus: (m: string | null) => void;
}) {
  const id = useId();
  const folders = useMemo(() => gameFolders ?? availableGameFolders(), [gameFolders]);
  return (
    <section className="host-section" aria-labelledby={id + '-games'}>
      <h2 id={id + '-games'}>Games</h2>
      <ul className="host-games" aria-label="Games">
        {GAMES.map((g) => (
          <GameRow
            key={g.id}
            db={db}
            eventId={eventId}
            game={g}
            available={folders.has(g.folder)}
            disabled={disabled}
            onError={onError}
            onStatus={onStatus}
          />
        ))}
      </ul>
    </section>
  );
}

function GameRow({
  db,
  eventId,
  game,
  available,
  disabled,
  onError,
  onStatus,
}: {
  db: Db;
  eventId: string;
  game: (typeof GAMES)[number];
  available: boolean;
  disabled: boolean;
  onError: (m: string | null) => void;
  onStatus: (m: string | null) => void;
}) {
  const stored = useGameStatus(db, eventId, game.id);
  const phase = gamePhase(stored.value);
  const open = phase !== 'closed';
  const [busy, setBusy] = useState(false);

  async function toggle() {
    onError(null);
    onStatus(null);
    setBusy(true);
    try {
      await setGameOpen(db, eventId, game.id, !open);
      onStatus(game.label + (open ? ' closed.' : ' opened.'));
    } catch (e) {
      onError('Could not update ' + game.label + ': ' + errText(e));
    } finally {
      setBusy(false);
    }
  }

  const label = phase === 'locked' ? 'Open (locked)' : phase === 'revealed' ? 'Open (revealed)' : open ? 'Open' : 'Closed';
  // Closing an emoji or Family Feud question from here while it is open or locked
  // would make it impossible to reveal, and teams would lose their points.
  const revealFirst = (game.id === 'emoji' || game.id === 'family-feud') && (phase === 'open' || phase === 'locked');

  return (
    <li className="host-game" data-testid={'host-game-' + game.id} data-available={available}>
      <div className="host-game-main">
        <strong>{game.label}</strong>
        {available ? (
          <span className="host-tag" data-testid={'host-game-status-' + game.id}>
            {label}
          </span>
        ) : (
          <span className="host-tag is-unavailable" data-testid={'host-game-status-' + game.id}>
            Not available
          </span>
        )}
      </div>
      {available ? (
        <div className="host-game-actions">
          {game.id === 'emoji' && !open ? (
            <span className="muted">Open questions from the host page so the timer starts.</span>
          ) : game.id === 'verse' ? (
            <span className="muted">Open it on its host page. It locks by itself when Game 1 starts.</span>
          ) : revealFirst ? (
            <span className="muted" data-testid={'host-game-reveal-first-' + game.id}>
              Reveal the question first <Link to={game.hostPath}>{game.hostPath}</Link>
            </span>
          ) : (
            <button type="button" className="btn" disabled={busy || disabled || !stored.loaded} onClick={toggle}>
              {open ? 'Close game' : 'Open game'}
            </button>
          )}
          <Link to={game.hostPath}>Open host page</Link>
        </div>
      ) : null}
    </li>
  );
}

function ScoreFeed({
  db,
  eventId,
  log,
  teams,
  disabled,
  onError,
  onStatus,
}: {
  db: Db;
  eventId: string;
  log: ScoreLogMap;
  teams: TeamMap;
  disabled: boolean;
  onError: (m: string | null) => void;
  onStatus: (m: string | null) => void;
}) {
  const feedNicknames = useNicknames(db, eventId);
  const id = useId();
  const feed = feedEntries(log);
  const [pendingUndo, setPendingUndo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const teamName = (tid: string) =>
    teams?.[tid] ? formatTeamLabel(teams[tid], feedNicknames.of(tid), { on: feedNicknames.on }) : tid;

  async function confirmUndo() {
    if (!pendingUndo) return;
    onError(null);
    onStatus(null);
    setBusy(true);
    try {
      await undoFromHost(db, eventId, pendingUndo);
      onStatus('Entry undone.');
    } catch (e) {
      onError('Could not undo: ' + errText(e));
    } finally {
      setBusy(false);
      setPendingUndo(null);
    }
  }

  const pendingEntry: ScoreEntry | undefined = pendingUndo ? log?.[pendingUndo] : undefined;

  return (
    <section className="host-section" aria-labelledby={id + '-feed'}>
      <h2 id={id + '-feed'}>Live score feed</h2>
      {feed.length === 0 ? <p className="muted">No score entries yet.</p> : null}
      <ul className="host-feed" aria-label="Last 20 score entries">
        {feed.map(({ id: entryId, entry }) => {
          const isUndo = entry.undoOf != null;
          const undone = !isUndo && !canUndo(log, entryId);
          return (
            <li
              key={entryId}
              className={'host-feed-row' + (undone || isUndo ? ' is-undone' : '')}
              data-testid="host-feed-row"
              data-entry={entryId}
            >
              <div className="host-feed-main">
                <strong>
                  {teamName(entry.teamId)}: {isUndo ? 'undo of ' : ''}
                  {entry.points} pts
                </strong>
                <span className="muted">
                  {new Date(entry.at).toLocaleString()} · {entry.byRole}
                  {entry.reason ? ' · ' + entry.reason : ''}
                </span>
                {undone ? <span className="host-tag">Undone</span> : null}
                {isUndo ? <span className="host-tag">Undo entry</span> : null}
              </div>
              {canUndo(log, entryId) ? (
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy || disabled}
                  aria-label={
                    'Undo ' + entry.points + ' points for ' + teamName(entry.teamId) + ' at ' + new Date(entry.at).toLocaleTimeString()
                  }
                  onClick={() => {
                    onError(null);
                    onStatus(null);
                    setPendingUndo(entryId);
                  }}
                >
                  Undo
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {pendingUndo && pendingEntry ? (
        <ConfirmUndo
          text={'Undo ' + pendingEntry.points + ' points for ' + teamName(pendingEntry.teamId) + '?'}
          busy={busy}
          onConfirm={confirmUndo}
          onCancel={() => setPendingUndo(null)}
        />
      ) : null}
    </section>
  );
}

function ConfirmUndo({
  text,
  busy,
  onConfirm,
  onCancel,
}: {
  text: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="host-dialog-backdrop">
      <div role="dialog" aria-modal="true" aria-labelledby="host-confirm-text" className="host-dialog">
        <p id="host-confirm-text">{text}</p>
        <div className="host-dialog-actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={onConfirm} autoFocus>
            Confirm
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

