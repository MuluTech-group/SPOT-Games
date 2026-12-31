import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { PinGate } from '../auth/PinGate';
import { toArray } from '../auth/settingsStore';
import { Icon } from '../../components/Icon';
import { QrCode } from '../../components/QrCode';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import {
  addGuests,
  awardEarlyArrival,
  createTeam,
  earlyArrivalClosedPath,
  displayTeamName,
  formatEarlyArrivalMessage,
  guestWithName,
  guestsSharingAName,
  nameRepeatedMessage,
  nameTakenMessage,
  NameTakenError,
  teamsWaitingForEarlyArrival,
  moveGuest,
  packetProblem,
  placeGuests,
  readPacketCount,
  removeGuest,
  renameGuest,
  repeatedNames,
  restoreGuest,
  retireBlockedReason,
  retireTeam,
  setLeader,
  setPacketNumber,
  swapLeader,
  type GuestWithId,
  type TeamWithId,
} from '../../lib/domain/teams';
import { effectiveLeaderId, leaderPhonePath, type LeaderPhone, type LeadershipMap } from '../../lib/domain/leadership';
import { useNow } from '../../lib/db/useNow';
import { isCurrentLeaderPhoneConnected } from '../team-page/leaderPresence';
import type { Guest, ScoreEntry, Settings, Team, TeamColor, TeamLeadership } from '../../lib/domain/types';
import {
  MAX_GROUP_SIZE,
  colorOf,
  guestList,
  memberCounts,
  newestTeamsFirst,
  openTeams,
  searchGuests,
  teamLink,
  teamList,
  teamSizeOf,
} from './checkinData';
import { LeaderDialog } from './LeaderDialog';
import { MemberDialog } from './MemberDialog';
import { PacketEditor } from './PacketEditor';
import { PacketGrid } from './PacketGrid';
import { PacketsContext } from './packetsContext';
import { JoinQrButton } from '../../components/JoinQr';
import { useSteadyScroll } from './useSteadyScroll';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import { formatTeamLabel } from '../../lib/domain/nickname';
import './checkin.css';

export interface CheckinPageProps {
  db?: Db;
  eventId?: string;
}

/** Check-in page (/checkin), behind the staff PIN. Contains no score controls. */
export default function Page({ db = appDb, eventId = EVENT_ID }: CheckinPageProps) {
  return (
    <PinGate title="Check-in" actions={<JoinQrButton />} db={db} eventId={eventId}>
      <CheckinContent db={db} eventId={eventId} />
    </PinGate>
  );
}

function useValue<T>(db: Db, path: string): { value: T | null; loaded: boolean } {
  const [state, setState] = useState<{ value: T | null; loaded: boolean; path: string }>({
    value: null,
    loaded: false,
    path,
  });
  useEffect(() => db.subscribe<T>(path, (value) => setState({ value, loaded: true, path })), [db, path]);
  if (state.path !== path) return { value: null, loaded: false };
  return { value: state.value, loaded: state.loaded };
}

const NEW_TEAM = '__new__';

interface QrTarget {
  teamId: string;
}

function CheckinContent({ db, eventId }: { db: Db; eventId: string }) {
  const placeNicknames = useNicknames(db, eventId);
  const uid = useId();
  const settingsRes = useValue<Partial<Settings>>(db, eventPath('settings', eventId));
  const teamsRaw = useValue<Record<string, Team>>(db, eventPath('teams', eventId));
  const guestsRes = useValue<Record<string, Guest>>(db, eventPath('guests', eventId));
  const leadershipRaw = useValue<Record<string, TeamLeadership>>(db, eventPath('leadership', eventId)).value;
  const scoreLogRes = useValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const closedRes = useValue<number>(db, earlyArrivalClosedPath(eventId));
  const [online, setOnline] = useState(true);
  useEffect(() => db.subscribeConnection(setOnline), [db]);
  const settings = settingsRes.value;
  const guestsRaw = guestsRes.value;
  const scoreLog = scoreLogRes.value;
  const dataLoaded = settingsRes.loaded && teamsRaw.loaded && guestsRes.loaded && scoreLogRes.loaded;

  const colors = useMemo(() => toArray<TeamColor>(settings?.teamColors), [settings?.teamColors]);
  const teamSize = teamSizeOf(settings);
  const teams = useMemo(() => teamList(teamsRaw.value), [teamsRaw.value]);
  const guests = useMemo(() => guestList(guestsRaw), [guestsRaw]);
  const counts = useMemo(() => memberCounts(guestsRaw), [guestsRaw]);
  const teamsById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);

  // Add-guest form state
  const [names, setNames] = useState<string[]>(['']);
  const [leaderIndex, setLeaderIndex] = useState<number | null>(null);
  const [packetDraft, setPacketDraft] = useState('');
  const [packetError, setPacketError] = useState<string | null>(null);
  const packetInput = useRef<HTMLInputElement>(null);
  const [colorId, setColorId] = useState<string>('');
  const [choice, setChoice] = useState<string | null>(null); // null = follow suggestion
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [qr, setQr] = useState<QrTarget | null>(null);
  /** The member whose pop-up is open. */
  const [createdTeam, setCreatedTeam] = useState<string | null>(null);
  // On a phone the grid would push the form far down, so it starts closed there.
  const [packetsOpen, setPacketsOpen] = useState(() => window.matchMedia?.('(max-width: 719px)').matches !== true);
  const [memberId, setMemberId] = useState<string | null>(null);
  /** The team without a leader whose pop-up is open. */
  const [leaderFor, setLeaderFor] = useState<string | null>(null);
  // The last removal is kept in sessionStorage so "Undo removal of ..." survives
  // leaving /checkin and coming back (client-side navigation or reload).
  const undoKey = 'spot-checkin-last-removed:' + eventId;
  const [lastRemoved, setLastRemovedState] = useState<{ id: string; name: string } | null>(() => readLastRemoved(undoKey));
  function setLastRemoved(value: { id: string; name: string } | null) {
    setLastRemovedState(value);
    writeLastRemoved(undoKey, value);
  }
  const syncingEarly = useRef(false);
  const resyncEarly = useRef(false);
  const inFlightMutations = useRef(0);
  const mounted = useRef(true);
  const [earlySyncTick, setEarlySyncTick] = useState(0);
  const latestEarlyState = useRef({ online, closed: closedRes.value != null, db, eventId, nicknames: placeNicknames });

  useEffect(() => {
    latestEarlyState.current = { online, closed: closedRes.value != null, db, eventId, nicknames: placeNicknames };
  }, [online, closedRes.value, db, eventId, placeNicknames]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function finishMutation() {
    inFlightMutations.current -= 1;
    if (inFlightMutations.current === 0 && resyncEarly.current && mounted.current) {
      resyncEarly.current = false;
      setEarlySyncTick((n) => n + 1);
    }
  }

  async function runMutation<T>(fn: () => Promise<T>): Promise<T> {
    inFlightMutations.current += 1;
    try {
      return await fn();
    } finally {
      finishMutation();
    }
  }

  // When online (including after reconnecting from offline), award early arrival
  // points for any team with a member that does not yet have its fixed early-{teamId} entry.
  // Skip while an in-page check-in/move/restore mutation is running so it does not
  // steal the early-arrival transaction and have its notice overwritten by the form.
  useEffect(() => {
    if (!online || !dataLoaded || !closedRes.loaded || closedRes.value != null) {
      return;
    }
    const pending = teamsWaitingForEarlyArrival(teamsRaw.value, guestsRaw, scoreLog)
      .map((teamId) => teamsById.get(teamId))
      .filter((t) => t !== undefined);
    if (pending.length === 0) return;
    if (syncingEarly.current || inFlightMutations.current > 0) {
      resyncEarly.current = true;
      return;
    }
    syncingEarly.current = true;
    resyncEarly.current = false;
    void (async () => {
      try {
        for (const t of pending) {
          const cur = latestEarlyState.current;
          if (!mounted.current || !cur.online || cur.closed || cur.db !== db || cur.eventId !== eventId) break;
          if (inFlightMutations.current > 0) {
            resyncEarly.current = true;
            break;
          }
          const award = await awardEarlyArrival(db, t.id, eventId);
          if (
            award &&
            mounted.current &&
            latestEarlyState.current.db === db &&
            latestEarlyState.current.eventId === eventId
          ) {
            const earlyNick = latestEarlyState.current.nicknames;
            setNotice(formatEarlyArrivalMessage(formatTeamLabel(t, earlyNick.of(t.id), { on: earlyNick.on }), award) + '.');
          }
        }
      } finally {
        syncingEarly.current = false;
        if (resyncEarly.current && mounted.current) {
          resyncEarly.current = false;
          setEarlySyncTick((n) => n + 1);
        }
      }
    })();
  }, [online, dataLoaded, closedRes.loaded, closedRes.value, scoreLog, teamsRaw.value, guestsRaw, teamsById, db, eventId, earlySyncTick]);

  /** The error beside a name field, or null when the name is free. */
  function nameProblem(name: string, exceptGuestId?: string): string | null {
    const other = guestWithName(name, guestsRaw, exceptGuestId);
    if (!other) return null;
    const team = teamsById.get(other.teamId);
    const label = team ? formatTeamLabel(team, placeNicknames.of(team.id), { on: placeNicknames.on }) : null;
    return nameTakenMessage(name, label);
  }

  const repeats = repeatedNames(names);
  /** The error beside each name field of the group. */
  const problems = names.map((name, i) => {
    const repeated = repeats[i];
    return nameProblem(name) ?? (repeated === null ? null : nameRepeatedMessage(name, repeated + 1));
  });

  const selectedColor = colors.find((c) => c.id === colorId) ?? colors[0];

  const filledNames = names.map((n) => n.trim()).filter((n) => n !== '');
  const groupSize = Math.max(1, filledNames.length);
  const suggestion = placeGuests(openTeams(teams, counts, teamSize), groupSize, teamSize);
  const suggested = 'teamId' in suggestion ? suggestion.teamId : NEW_TEAM;
  const effectiveChoice = choice !== null && (choice === NEW_TEAM || teamsById.has(choice)) ? choice : suggested;

  const choiceTeam = effectiveChoice === NEW_TEAM ? undefined : teamsById.get(effectiveChoice);
  // The packet belongs to the team, so it is only asked for when the team has none yet,
  // and not after Game 1 started, when it no longer counts.
  const packetsLocked = useValue<unknown>(db, eventPath('games/verse/status', eventId)).value === 'locked';
  const packets = {
    count: readPacketCount(settings?.packetCount),
    teams,
    labelOf: (t: TeamWithId) => formatTeamLabel(t, placeNicknames.of(t.id), { on: placeNicknames.on }),
  };
  const askPacket = leaderIndex !== null && choiceTeam?.packetNumber == null && !packetsLocked;

  const openCount = teams.filter((t) => (counts[t.id] ?? 0) < teamSize).length;

  function updateName(index: number, value: string) {
    setNames((prev) => prev.map((n, i) => (i === index ? value : n)));
  }

  function addNameField() {
    setNames((prev) => (prev.length < MAX_GROUP_SIZE ? [...prev, ''] : prev));
  }

  function removeNameField(index: number) {
    setNames((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
    setLeaderIndex((prev) => (prev === null ? null : prev === index ? null : prev > index ? prev - 1 : prev));
  }

  async function makeLeader(teamId: string, guestId: string) {
    const team = await db.get<Team>(eventPath('teams/' + teamId, eventId));
    if (team?.leaderGuestId && team.leaderGuestId !== guestId) await swapLeader(db, teamId, guestId);
    else await setLeader(db, teamId, guestId);
  }

  async function placeGroup(teamId: string | null) {
    if (!dataLoaded) return;
    const entries = names
      .map((n, i) => ({ name: n.trim(), index: i }))
      .filter((e) => e.name !== '');
    if (entries.length === 0) {
      setError('Enter at least one full name.');
      return;
    }
    const taken = entries.find((e) => problems[e.index] !== null);
    if (taken) {
      // The reason stands beside the field. The button is far below it on a phone.
      document.getElementById(uid + '-name-' + taken.index)?.focus();
      return;
    }
    const packet = askPacket && packetDraft.trim() !== '' ? Number(packetDraft) : null;
    if (packet !== null) {
      const problem = packetProblem(packet, teamId, teamsRaw.value, readPacketCount(settings?.packetCount));
      if (problem) {
        // Shown at the box, and focused, because the button is far below it on a phone.
        setPacketError(problem);
        packetInput.current?.focus();
        return;
      }
    }
    setPacketError(null);
    setBusy(true);
    setError(null);
    setNotice(null);
    inFlightMutations.current += 1;
    try {
      let targetId = teamId;
      const targetTeam = targetId ? teamsById.get(targetId) : undefined;
      let targetName = targetTeam
        ? formatTeamLabel(targetTeam, placeNicknames.of(targetTeam.id), { on: placeNicknames.on })
        : '';
      if (targetId === null) {
        if (!selectedColor) throw new Error('Choose a team color first.');
        const created = await createTeam(db, selectedColor, eventId);
        targetId = created.teamId;
        setCreatedTeam(created.teamId);
        targetName = displayTeamName(created.team);
      }
      // Only a team that the page suggested itself may not go over the team size.
      const maxSize = teamId !== null && choice !== teamId ? Math.max(teamSize, 1) : undefined;
      const { guestIds, earlyArrival: award } = await addGuests(db, entries.map((e) => e.name), targetId, eventId, maxSize).catch((err) => {
        // Another device was faster with the name. A team made for this group waits for it.
        if (err instanceof NameTakenError && teamId === null) setChoice(targetId);
        throw err;
      });
      const leaderGuest = guestIds[entries.findIndex((e) => e.index === leaderIndex)] ?? null;
      if (leaderGuest) await makeLeader(targetId, leaderGuest);
      const newWarnings: string[] = [];
      if (leaderGuest && packet !== null) {
        try {
          await setPacketNumber(db, targetId, packet, eventId);
        } catch (err) {
          // The guests are checked in already, so only the packet has to be entered again.
          newWarnings.push((err instanceof Error ? err.message : String(err)) + ' Add the packet again for ' + targetName + '.');
        }
      }
      setWarnings(newWarnings);
      const baseNotice =
        'Checked in ' + entries.length + (entries.length === 1 ? ' guest' : ' guests') +
          ' on ' + targetName + '.';
      setNotice(award ? baseNotice + ' ' + formatEarlyArrivalMessage(targetName, award) + '.' : baseNotice);
      const team = await db.get<Team>(eventPath('teams/' + targetId, eventId));
      if (team?.leaderGuestId) setQr({ teamId: targetId });
      setNames(['']);
      setLeaderIndex(null);
      setPacketDraft('');
      setChoice(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      finishMutation();
      setBusy(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    await placeGroup(effectiveChoice === NEW_TEAM ? null : effectiveChoice);
  }

  async function onCreateTeam() {
    if (busy || !dataLoaded || !selectedColor) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createTeam(db, selectedColor, eventId);
      setChoice(created.teamId);
      setCreatedTeam(created.teamId);
      setNotice('Created team ' + displayTeamName(created.team) + '.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const qrTeam = qr ? teamsById.get(qr.teamId) : undefined;

  function printCard() {
    window.print();
  }

  return (
    <PacketsContext value={packets}>
    <section className="page checkin">
      <h1>Check-in</h1>
      {!dataLoaded ? <p className="muted">Loading…</p> : null}

      <div className="checkin-top">
        <section className="checkin-card checkin-detail" aria-labelledby={uid + '-detail'}>
          <h2 id={uid + '-detail'}>Check-in Detail</h2>
          <dl className="checkin-counters" aria-label="Check-in counters">
            <div>
              <dt>Guests checked in</dt>
              <dd data-testid="count-guests">{guests.length}</dd>
            </div>
            <div>
              <dt>Teams</dt>
              <dd data-testid="count-teams">{teams.length}</dd>
            </div>
            <div>
              <dt>Open teams</dt>
              <dd data-testid="count-open">{openCount}</dd>
            </div>
          </dl>
        </section>
        <details className="checkin-card checkin-packets" open={packetsOpen} onToggle={(e) => setPacketsOpen(e.currentTarget.open)}>
          <summary>Packets</summary>
          <PacketGrid />
        </details>
      </div>

      {notice ? (
        <p role="status" className="checkin-notice">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="checkin-error">
          {error}
        </p>
      ) : null}
      {warnings.map((w) => (
        <p role="alert" className="checkin-warning" key={w}>
          {w}
        </p>
      ))}

      <form className="checkin-card" onSubmit={onSubmit} aria-labelledby={uid + '-add'}>
        <h2 id={uid + '-add'}><Icon name="check-in" size={20} /> Add guests</h2>
        <ol className="checkin-names">
          {names.map((name, i) => {
            const problem = problems[i];
            return (
            <li key={i}>
              <label htmlFor={uid + '-name-' + i}>{i === 0 ? 'Full name' : 'Full name ' + (i + 1)}</label>
              <div className="checkin-name-row">
                <input
                  id={uid + '-name-' + i}
                  type="text"
                  autoComplete="off"
                  value={name}
                  onChange={(e) => updateName(i, e.target.value)}
                  aria-invalid={problem !== null}
                  aria-describedby={problem ? uid + '-name-error-' + i : undefined}
                />
                {names.length > 1 ? (
                  <button type="button" className="btn-small" onClick={() => removeNameField(i)} aria-label={'Remove name ' + (i + 1)}>
                    Remove
                  </button>
                ) : null}
              </div>
              <label className="checkin-leader-check">
                <input
                  type="checkbox"
                  checked={leaderIndex === i}
                  onChange={(e) => setLeaderIndex(e.target.checked ? i : null)}
                />{' '}
                Team leader
              </label>
              {problem ? (
                <p className="checkin-error" role="alert" id={uid + '-name-error-' + i}>
                  {problem}
                </p>
              ) : null}
            </li>
            );
          })}
        </ol>
        {askPacket ? (
          <div className="checkin-packet-new">
            <label htmlFor={uid + '-packet'}>Packet number the leader drew (optional)</label>
            <input
              id={uid + '-packet'}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              ref={packetInput}
              value={packetDraft}
              onChange={(e) => {
                setPacketDraft(e.target.value);
                setPacketError(null);
              }}
              aria-invalid={packetError !== null}
              aria-describedby={packetError ? uid + '-packet-error' : undefined}
            />
            {packetError ? (
              <p className="checkin-warning" role="alert" id={uid + '-packet-error'}>
                {packetError}
              </p>
            ) : null}
            <PacketGrid
              onPick={(n) => {
                setPacketDraft(String(n));
                setPacketError(null);
              }}
            />
          </div>
        ) : null}
        <button type="button" onClick={addNameField} disabled={names.length >= MAX_GROUP_SIZE}>
          Add another
        </button>
        {names.length >= MAX_GROUP_SIZE ? <p className="muted">A group can have up to {MAX_GROUP_SIZE} guests.</p> : null}

        <fieldset className="checkin-colors">
          <legend>Team color</legend>
          <div className="checkin-color-list">
            {colors.map((c) => (
              <label key={c.id} className={'checkin-color' + (selectedColor?.id === c.id ? ' is-selected' : '')}>
                <input
                  type="radio"
                  name={uid + '-color'}
                  value={c.id}
                  checked={selectedColor?.id === c.id}
                  onChange={() => setColorId(c.id)}
                />
                <span className="checkin-swatch" style={{ backgroundColor: c.hex }} aria-hidden="true" />
                {c.name}
              </label>
            ))}
          </div>
        </fieldset>

        <button type="button" onClick={onCreateTeam} disabled={busy || !dataLoaded || !selectedColor}>
          Create new team in this color
        </button>

        <fieldset className="checkin-placement">
          <legend>Place on team</legend>
          <p className="checkin-suggestion" data-testid="suggestion">
            Suggested:{' '}
            {suggested === NEW_TEAM ? 'new team' : labelFor(teamsById.get(suggested), counts, teamSize, placeNicknames)}
          </p>
          <ul className="checkin-team-options">
            {teams.map((t) => {
              const count = counts[t.id] ?? 0;
              const full = count >= teamSize;
              const color = colorOf(colors, t.color);
              return (
                <li key={t.id}>
                  <label>
                    <input
                      type="radio"
                      name={uid + '-place'}
                      checked={effectiveChoice === t.id}
                      onChange={() => setChoice(t.id)}
                    />
                    <span className="checkin-swatch" style={{ backgroundColor: color?.hex ?? 'var(--surface-soft)' }} aria-hidden="true" />
                    <span>
                      <TeamLabel team={t} nickname={placeNicknames.of(t.id)} on={placeNicknames.on} /> {count}/{teamSize}
                      {full ? ' (full)' : ''}
                      {suggested === t.id ? ' - suggested' : ''}
                    </span>
                  </label>
                </li>
              );
            })}
            <li>
              <label>
                <input
                  type="radio"
                  name={uid + '-place'}
                  checked={effectiveChoice === NEW_TEAM}
                  onChange={() => setChoice(NEW_TEAM)}
                  // Already selected as the suggestion, a click makes no change event. Keep it as a choice.
                  onClick={() => setChoice(NEW_TEAM)}
                />
                <span>
                  New team{selectedColor ? ' (' + selectedColor.name + ')' : ''}
                  {suggested === NEW_TEAM ? ' - suggested' : ''}
                </span>
              </label>
            </li>
          </ul>
        </fieldset>

        <button type="submit" className="btn-primary" disabled={busy || !dataLoaded}>
          Check in
        </button>
      </form>

      <div className="checkin-side">
        {qrTeam ? (
          <TeamQrPanel
            db={db}
            eventId={eventId}
            target={qr}
            team={qrTeam}
            leadership={leadershipRaw?.[qrTeam.id] ?? null}
            guestsRaw={guestsRaw}
            colors={colors}
            count={counts[qrTeam.id] ?? 0}
            teamSize={teamSize}
            onPrint={printCard}
            onClose={() => setQr(null)}
          />
        ) : null}

        <TeamsOverview
          db={db}
          eventId={eventId}
          teams={teams}
          guests={guests}
          guestsRaw={guestsRaw}
          leadership={leadershipRaw}
          counts={counts}
          teamSize={teamSize}
          colors={colors}
          scoreLog={scoreLog}
          onShowQr={(teamId) => setQr({ teamId })}
          onMember={setMemberId}
          onChooseLeader={setLeaderFor}
          createdTeam={createdTeam}
        />
      </div>

      <GuestList
        db={db}
        eventId={eventId}
        guests={guests}
        guestsRaw={guestsRaw}
        leadership={leadershipRaw}
        teams={teams}
        teamsById={teamsById}
        counts={counts}
        teamSize={teamSize}
        onShowQr={(teamId) => setQr({ teamId })}
        onLeader={makeLeader}
        onError={setError}
        runMutation={runMutation}
        nameProblem={nameProblem}
        lastRemoved={lastRemoved}
        setLastRemoved={setLastRemoved}
      />

      {leaderFor && teamsById.has(leaderFor) ? (
        <LeaderDialog
          key={leaderFor}
          db={db}
          eventId={eventId}
          team={teamsById.get(leaderFor)!}
          teamLabel={formatTeamLabel(teamsById.get(leaderFor), placeNicknames.of(leaderFor), { on: placeNicknames.on })}
          members={guests.filter((g) => g.teamId === leaderFor)}
          packetsLocked={packetsLocked}
          onLeader={makeLeader}
          onShowQr={(teamId) => setQr({ teamId })}
          onClose={(message) => {
            setLeaderFor(null);
            if (message) setNotice(message);
          }}
        />
      ) : null}
      {memberId ? (
        <MemberDialog
          key={memberId}
          db={db}
          eventId={eventId}
          guestId={memberId}
          guestsRaw={guestsRaw}
          leadership={leadershipRaw}
          teams={teams}
          counts={counts}
          teamSize={teamSize}
          packetsLocked={packetsLocked}
          nicknames={placeNicknames}
          nameProblem={nameProblem}
          onLeader={makeLeader}
          onShowQr={(teamId) => setQr({ teamId })}
          onRemoved={setLastRemoved}
          runMutation={runMutation}
          onClose={(message) => {
            // An action that ends late must not close the pop-up of the next member.
            setMemberId((open) => (open === memberId ? null : open));
            if (message) setNotice(message);
          }}
        />
      ) : null}
    </section>
    </PacketsContext>
  );
}

function labelFor(
  team: TeamWithId | undefined,
  counts: Record<string, number>,
  teamSize: number,
  nicknames: { of: (teamId: string) => string | null; on: boolean },
): string {
  if (!team) return 'new team';
  return formatTeamLabel(team, nicknames.of(team.id), { on: nicknames.on }) + ' ' + (counts[team.id] ?? 0) + '/' + teamSize;
}

function TeamQrPanel({
  db,
  eventId,
  target,
  team,
  leadership,
  guestsRaw,
  colors,
  count,
  teamSize,
  onPrint,
  onClose,
}: {
  db: Db;
  eventId: string;
  /** A new object each time the QR code is asked for. */
  target: QrTarget | null;
  team: TeamWithId;
  leadership: TeamLeadership | null;
  guestsRaw: Record<string, Guest> | null;
  colors: TeamColor[];
  count: number;
  teamSize: number;
  onPrint: () => void;
  onClose: () => void;
}) {
  const qrNicknames = useNicknames(db, eventId);
  const panel = useRef<HTMLElement>(null);
  // It is often asked for far down the page.
  useEffect(() => {
    panel.current?.scrollIntoView?.({ block: 'nearest' });
  }, [target]);
  const link = teamLink(team.code);
  const color = colorOf(colors, team.color);
  const hasLeader = Boolean(effectiveLeaderId(team, leadership, guestsRaw));
  const qrTeamLabel = formatTeamLabel(team, qrNicknames.of(team.id), { on: qrNicknames.on });
  return (
    <section ref={panel} className="checkin-card checkin-qr" aria-label={'Team QR for ' + qrTeamLabel} data-testid="qr-panel">
      <h2>
        <TeamLabel team={team} nickname={qrNicknames.of(team.id)} on={qrNicknames.on} /> {count}/{teamSize}
      </h2>
      {color ? (
        <p className="checkin-qr-color">
          <span className="checkin-swatch" style={{ backgroundColor: color.hex }} aria-hidden="true" /> {color.name}
        </p>
      ) : null}
      <PacketEditor key={team.id} db={db} eventId={eventId} team={team} showTeamName={Boolean(qrNicknames.on && qrNicknames.of(team.id))} />
      {hasLeader ? (
        <div className="print-card" data-testid="print-card">
          <p className="print-card-title">SPOT Games</p>
          <p className="print-card-team"><TeamLabel team={team} nickname={qrNicknames.of(team.id)} on={qrNicknames.on} /></p>
          {color ? (
            <p className="print-card-color">
              <span className="checkin-swatch" style={{ backgroundColor: color.hex }} aria-hidden="true" /> Color: {color.name}
            </p>
          ) : null}
          <QrCode value={link} size={220} label={'QR code for team ' + qrTeamLabel} />
          <p className="print-card-code">
            Code: <strong data-testid="team-code">{team.code}</strong>
          </p>
          <p className="print-card-link">
            <a href={link}>{link}</a>
          </p>
        </div>
      ) : (
        <p className="muted">This team has no leader yet. The QR appears once a leader is chosen.</p>
      )}
      <div className="checkin-actions">
        <button
          type="button"
          onClick={(e) => {
            const card = e.currentTarget.closest('section')?.querySelector('.print-card');
            card?.scrollIntoView?.({ block: 'center' });
          }}
        >
          Show QR again
        </button>
        <button type="button" className="btn-primary" onClick={onPrint} disabled={!hasLeader}>
          Print card
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </section>
  );
}

function TeamsOverview({
  db,
  eventId,
  teams,
  guests,
  guestsRaw,
  leadership,
  counts,
  teamSize,
  colors,
  scoreLog,
  onShowQr,
  onMember,
  onChooseLeader,
  createdTeam,
}: {
  db: Db;
  eventId: string;
  scoreLog: Record<string, ScoreEntry> | null;
  teams: TeamWithId[];
  guests: GuestWithId[];
  guestsRaw: Record<string, Guest> | null;
  leadership: LeadershipMap;
  counts: Record<string, number>;
  teamSize: number;
  colors: TeamColor[];
  onShowQr: (teamId: string) => void;
  /** Opens the pop-up of one member. */
  onMember: (guestId: string) => void;
  /** Opens the pop-up that chooses the leader of a team without one. */
  onChooseLeader: (teamId: string) => void;
  /** The last team this device created. It is scrolled into view. */
  createdTeam: string | null;
}) {
  const overviewNicknames = useNicknames(db, eventId);
  const presence = useValue<Record<string, unknown>>(db, eventPath('presence', eventId)).value;
  const leaderPhones = useValue<Record<string, LeaderPhone>>(db, leaderPhonePath(eventId)).value;
  const now = useNow(db, 5000);
  const [confirmRetire, setConfirmRetire] = useState<string | null>(null);
  const [retireMessage, setRetireMessage] = useState<string | null>(null);
  const { list, remember: rememberScroll } = useSteadyScroll<HTMLUListElement>();
  const newestFirst = useMemo(() => newestTeamsFirst(teams), [teams]);
  const createdIsHere = createdTeam !== null && teams.some((t) => t.id === createdTeam);
  useEffect(() => {
    // Only this section scrolls: the form stays where it is.
    if (!createdIsHere) return;
    list.current?.scrollTo?.(0, 0);
    rememberScroll();
  }, [createdTeam, createdIsHere, list, rememberScroll]);
  const withoutLeader = newestFirst.filter(
    (t) => (counts[t.id] ?? 0) > 0 && !effectiveLeaderId(t, leadership?.[t.id], guestsRaw),
  );

  function goToFirstWithoutLeader() {
    const button = list.current?.querySelector<HTMLElement>('.checkin-choose-leader');
    button?.closest('li')?.scrollIntoView?.({ block: 'center' });
    rememberScroll();
    button?.focus({ preventScroll: true });
  }

  async function retire(t: TeamWithId) {
    try {
      await retireTeam(db, t.id, eventId);
      setRetireMessage(formatTeamLabel(t, overviewNicknames.of(t.id), { on: overviewNicknames.on }) + ' was retired.');
    } catch (err) {
      setRetireMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setConfirmRetire(null);
    }
  }

  return (
    <section className="checkin-card" aria-labelledby="checkin-teams-title">
      <h2 id="checkin-teams-title"><Icon name="users" size={20} /> Teams</h2>
      {retireMessage ? <p role="status">{retireMessage}</p> : null}
      {withoutLeader.length > 0 ? (
        <button type="button" className="checkin-no-leader-count" onClick={goToFirstWithoutLeader}>
          <Icon name="alert" size={18} />{' '}
          {withoutLeader.length === 1 ? '1 team has no leader' : withoutLeader.length + ' teams have no leader'}
        </button>
      ) : null}
      {teams.length === 0 ? (
        <p className="muted">No teams yet.</p>
      ) : (
        <ul
          className="checkin-teams checkin-teams-scroll"
          data-testid="team-list"
          ref={list}
          onScroll={rememberScroll}
          aria-label="Teams, newest first"
          // Keyboards can only scroll a section that takes the focus.
          tabIndex={0}
        >
          {newestFirst.map((t) => {
            const members = guests.filter((g) => g.teamId === t.id);
            const leaderId = effectiveLeaderId(t, leadership?.[t.id], guestsRaw);
            const leader = members.find((g) => g.id === leaderId);
            const color = colorOf(colors, t.color);
            const count = counts[t.id] ?? 0;
            const noLeader = members.length > 0 && !leaderId;
            const teamLabel = formatTeamLabel(t, overviewNicknames.of(t.id), { on: overviewNicknames.on });
            return (
              <li key={t.id} data-testid={'team-' + t.name} className={noLeader ? 'has-no-leader' : undefined}>
                <div className="checkin-team-head">
                  <span className="checkin-swatch" style={{ backgroundColor: color?.hex ?? 'var(--surface-soft)' }} aria-hidden="true" />
                  <strong><TeamLabel team={t} nickname={overviewNicknames.of(t.id)} on={overviewNicknames.on} /></strong> {count}/{teamSize}
                  {count >= teamSize ? ' (full)' : ''}
                </div>
                {noLeader ? (
                  <div className="checkin-no-leader">
                    <strong>
                      <Icon name="alert" size={18} /> No leader yet
                    </strong>
                    <button
                      type="button"
                      className="btn-small btn-primary checkin-choose-leader"
                      aria-haspopup="dialog"
                      aria-label={'Choose leader for ' + teamLabel}
                      onClick={() => onChooseLeader(t.id)}
                    >
                      Choose leader
                    </button>
                  </div>
                ) : (
                  <div className="muted">{members.length === 0 ? 'No members yet' : 'Leader: ' + (leader?.fullName ?? 'none')}</div>
                )}
                {leader ? (
                  <div className="muted" data-testid="leader-phone-status">
                    {isCurrentLeaderPhoneConnected(presence?.[t.id], leaderPhones?.[t.id], leaderId, now)
                      ? 'Leader phone connected'
                      : 'not connected'}
                  </div>
                ) : null}
                <PacketEditor db={db} eventId={eventId} team={t} showTeamName={Boolean(overviewNicknames.on && overviewNicknames.of(t.id))} />
                {members.length > 0 ? (
                  <ul className="checkin-members" aria-label={'Members of ' + teamLabel}>
                    {members.map((m) => (
                      <li key={m.id}>
                        <button type="button" aria-haspopup="dialog" onClick={() => onMember(m.id)}>
                          <span>{m.fullName}</span>
                          {m.id === leaderId ? <span className="checkin-leader-tag">Leader</span> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {leaderId ? (
                  <button type="button" className="btn-small" onClick={() => onShowQr(t.id)}>
                    Show QR for {teamLabel}
                  </button>
                ) : null}
                {retireBlockedReason(t.id, Object.fromEntries(guests.map((g) => [g.id, g])), scoreLog) === null ? (
                  confirmRetire === t.id ? (
                    <span className="checkin-confirm" role="group" aria-label={'Retire ' + teamLabel + '?'}>
                      Retire {teamLabel}?{' '}
                      <button type="button" className="btn-small btn-danger" onClick={() => retire(t)}>
                        Yes, retire
                      </button>{' '}
                      <button type="button" className="btn-small" onClick={() => setConfirmRetire(null)}>
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="btn-small btn-danger" onClick={() => setConfirmRetire(t.id)}>
                      Retire empty team {teamLabel}
                    </button>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const GUEST_LIST_LIMIT = 50;

function readLastRemoved(key: string): { id: string; name: string } | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: unknown; name?: unknown };
    return typeof parsed?.id === 'string' && typeof parsed?.name === 'string' ? { id: parsed.id, name: parsed.name } : null;
  } catch {
    return null;
  }
}

function writeLastRemoved(key: string, value: { id: string; name: string } | null): void {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    // Storage unavailable: undo still works until the page is left.
  }
}

function GuestList({
  db,
  eventId,
  guests,
  guestsRaw,
  leadership,
  teams,
  teamsById,
  counts,
  teamSize,
  onShowQr,
  onLeader,
  onError,
  runMutation,
  nameProblem,
  lastRemoved,
  setLastRemoved,
}: {
  db: Db;
  eventId: string;
  guests: GuestWithId[];
  guestsRaw: Record<string, Guest> | null;
  leadership: LeadershipMap;
  teams: TeamWithId[];
  teamsById: Map<string, TeamWithId>;
  counts: Record<string, number>;
  teamSize: number;
  onShowQr: (teamId: string) => void;
  onLeader: (teamId: string, guestId: string) => Promise<void>;
  onError: (msg: string | null) => void;
  runMutation: <T>(fn: () => Promise<T>) => Promise<T>;
  /** Why a guest can't have this name, or null when the name is free. */
  nameProblem: (name: string, exceptGuestId?: string) => string | null;
  lastRemoved: { id: string; name: string } | null;
  setLastRemoved: (value: { id: string; name: string } | null) => void;
}) {
  const uid = useId();
  const [query, setQuery] = useState('');
  const { list, remember: rememberScroll } = useSteadyScroll<HTMLUListElement>();
  useLayoutEffect(() => {
    // The results of a new search start at the top.
    list.current?.scrollTo?.(0, 0);
    rememberScroll();
  }, [query, list, rememberScroll]);
  const [moveTo, setMoveTo] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  /** Guest who was just made leader of a team without a packet: ask for the number they drew. */
  const [packetFor, setPacketFor] = useState<string | null>(null);
  const packetsLocked = useValue<unknown>(db, eventPath('games/verse/status', eventId)).value === 'locked';
  const removedGuests = useValue<Record<string, unknown>>(db, eventPath('removedGuests', eventId));
  // Only offer undo while the removed guest record still exists in removedGuests.
  const undoTarget =
    lastRemoved && removedGuests.loaded && removedGuests.value != null && lastRemoved.id in removedGuests.value
      ? lastRemoved
      : null;
  /** A new name for the removed guest, asked for when someone else got the old one. */
  const [undoName, setUndoName] = useState<string | null>(null);
  const undoProblem = undoTarget ? nameProblem(undoName ?? undoTarget.name, undoTarget.id) : null;
  const sameName = useMemo(() => guestsSharingAName(guests), [guests]);
  const sameNameIds = new Set(sameName.flat().map((g) => g.id));
  const [message, setMessage] = useState<string | null>(null);
  const guestNicknames = useNicknames(db, eventId);
  const matches = searchGuests(
    guests,
    query,
    (id) => (guestNicknames.on ? guestNicknames.of(id) : null),
    (id) => teamsById.get(id),
  );
  const limited = !query.trim() && !showAll && matches.length > GUEST_LIST_LIMIT;
  const shown = limited ? matches.slice(0, GUEST_LIST_LIMIT) : matches;

  async function saveRename(g: GuestWithId) {
    if (!editing) return;
    try {
      onError(null);
      await renameGuest(db, g.id, editing.name, eventId);
      setMessage('Renamed to ' + editing.name.trim() + '.');
      setEditing(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }

  async function remove(g: GuestWithId) {
    try {
      onError(null);
      const r = await removeGuest(db, g.id, eventId);
      setLastRemoved({ id: g.id, name: g.fullName });
      setUndoName(null);
      const team = teamsById.get(r.teamId);
      setMessage(
        g.fullName + ' was removed.' + (r.wasLeader ? ' They were the leader of ' + (team ? formatTeamLabel(team, guestNicknames.of(team.id), { on: guestNicknames.on }) : 'their team') + ': a new leader is needed.' : ''),
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setConfirmRemove(null);
    }
  }

  async function undoRemove() {
    if (!undoTarget) return;
    const lastRemoved = { ...undoTarget, name: undoName?.trim() || undoTarget.name };
    try {
      onError(null);
      const r = await runMutation(() => restoreGuest(db, lastRemoved.id, eventId, lastRemoved.name));
      // A former leader comes back as a normal member; when they are back on
      // their team, staff are reminded they can choose the leader again.
      const baseMsg =
        r.wasLeader && r.teamId
          ? lastRemoved.name + ' was put back. Choose the leader again if needed.'
          : lastRemoved.name + ' was put back.';
      const restoredTeamObj = r.teamId ? teamsById.get(r.teamId) : undefined;
      const restoredTeam = restoredTeamObj
        ? formatTeamLabel(restoredTeamObj, guestNicknames.of(restoredTeamObj.id), { on: guestNicknames.on })
        : undefined;
      setMessage(
        r.earlyArrival && restoredTeam ? baseMsg + ' ' + formatEarlyArrivalMessage(restoredTeam, r.earlyArrival) + '.' : baseMsg,
      );
      setLastRemoved(null);
      setUndoName(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }

  async function move(g: GuestWithId) {
    const target = moveTo[g.id];
    if (!target || target === g.teamId) return;
    try {
      onError(null);
      const moved = await runMutation(() => moveGuest(db, g.id, target, eventId));
      if (moved.earlyArrival) {
        const targetTeam = teamsById.get(target);
        const targetName = targetTeam
          ? formatTeamLabel(targetTeam, guestNicknames.of(targetTeam.id), { on: guestNicknames.on })
          : 'Team';
        setMessage(formatEarlyArrivalMessage(targetName, moved.earlyArrival) + '.');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }

  async function leader(g: GuestWithId) {
    try {
      onError(null);
      await onLeader(g.teamId, g.id);
      setPacketFor(!packetsLocked && teamsById.get(g.teamId)?.packetNumber == null ? g.id : null);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="checkin-card checkin-guest-section" aria-labelledby={uid + '-guests'}>
      <h2 id={uid + '-guests'}>Guests</h2>
      <label htmlFor={uid + '-search'}>Search guests</label>
      <input id={uid + '-search'} type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
      {message ? <p role="status">{message}</p> : null}
      {undoTarget && undoProblem === null && undoName === null ? (
        <p>
          <button type="button" className="btn-small" onClick={undoRemove}>
            Undo removal of {undoTarget.name}
          </button>
        </p>
      ) : null}
      {undoTarget && (undoProblem !== null || undoName !== null) ? (
        <form
          className="checkin-rename"
          onSubmit={(e) => {
            e.preventDefault();
            if (undoProblem === null) void undoRemove();
          }}
        >
          <label htmlFor={uid + '-undo-name'}>To undo the removal of {undoTarget.name}, enter a different name</label>
          <input
            id={uid + '-undo-name'}
            autoComplete="off"
            value={undoName ?? undoTarget.name}
            onChange={(e) => setUndoName(e.target.value)}
            aria-invalid={undoProblem !== null}
            aria-describedby={undoProblem ? uid + '-undo-error' : undefined}
          />
          <button type="submit" className="btn-small" disabled={undoProblem !== null || undoName?.trim() === ''}>
            Put back
          </button>
          {undoProblem ? (
            <p className="checkin-error" role="alert" id={uid + '-undo-error'}>
              {undoProblem}
            </p>
          ) : null}
        </form>
      ) : null}
      {sameName.length > 0 ? (
        <p className="checkin-warning" data-testid="same-names">
          <strong>Same name, please edit:</strong> {sameName.map((group) => group[0].fullName + ' (' + group.length + ' guests)').join(', ')}
        </p>
      ) : null}
      {limited ? (
        <p className="muted" data-testid="guest-list-limit">
          Showing {GUEST_LIST_LIMIT} of {matches.length} guests. Search, or{' '}
          <button type="button" className="btn-small" onClick={() => setShowAll(true)}>
            Show all
          </button>
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="muted">{guests.length === 0 ? 'No guests checked in yet.' : 'No guests match.'}</p>
      ) : (
        <ul
          className="checkin-guests checkin-guests-scroll"
          data-testid="guest-list"
          ref={list}
          onScroll={rememberScroll}
          aria-label="Guests"
          // Keyboards can only scroll a section that takes the focus.
          tabIndex={0}
        >
          {shown.map((g) => {
            const team = teamsById.get(g.teamId);
            const isLeader = team ? effectiveLeaderId(team, leadership?.[team.id], guestsRaw) === g.id : false;
            const editProblem = editing?.id === g.id ? nameProblem(editing.name, g.id) : null;
            return (
              <li key={g.id} data-testid={'guest-' + g.id}>
                <div className="checkin-guest-name">
                  {editing?.id === g.id ? (
                    <form
                      className="checkin-rename"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveRename(g);
                      }}
                    >
                      <label className="sr-only" htmlFor={uid + '-rename-' + g.id}>
                        New name for {g.fullName}
                      </label>
                      <input
                        id={uid + '-rename-' + g.id}
                        value={editing.name}
                        aria-invalid={editProblem !== null}
                        aria-describedby={editProblem ? uid + '-rename-error' : undefined}
                        onChange={(e) => setEditing({ id: g.id, name: e.target.value })}
                      />
                      <button type="submit" className="btn-small" disabled={!editing.name.trim() || editProblem !== null}>
                        Save name
                      </button>
                      <button type="button" className="btn-small" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                      {editProblem ? (
                        <p className="checkin-error" role="alert" id={uid + '-rename-error'}>
                          {editProblem}
                        </p>
                      ) : null}
                    </form>
                  ) : (
                    <>
                      <strong>{g.fullName}</strong> <span className="muted">{team ? <TeamLabel team={team} nickname={guestNicknames.of(team.id)} on={guestNicknames.on} /> : 'no team'}</span>
                      {isLeader ? <span className="checkin-leader-tag">Leader</span> : null}
                      {sameNameIds.has(g.id) ? <span className="checkin-same-name">Same name, please edit</span> : null}
                    </>
                  )}
                </div>
                {packetFor === g.id && isLeader && team ? (
                  <PacketEditor db={db} eventId={eventId} team={team} startOpen onDone={() => setPacketFor(null)} />
                ) : null}
                <div className="checkin-guest-actions">
                  <label className="sr-only" htmlFor={uid + '-move-' + g.id}>
                    Move {g.fullName} to team
                  </label>
                  <select
                    id={uid + '-move-' + g.id}
                    value={moveTo[g.id] ?? ''}
                    onChange={(e) => setMoveTo((prev) => ({ ...prev, [g.id]: e.target.value }))}
                  >
                    <option value="">Move to…</option>
                    {teams
                      .filter((t) => t.id !== g.teamId)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {formatTeamLabel(t, guestNicknames.of(t.id), { on: guestNicknames.on })} ({counts[t.id] ?? 0}/{teamSize})
                        </option>
                      ))}
                  </select>
                  <button type="button" className="btn-small" onClick={() => move(g)} disabled={!moveTo[g.id]}>
                    Move
                  </button>
                  {!isLeader ? (
                    <button type="button" className="btn-small" onClick={() => leader(g)}>
                      Make leader
                    </button>
                  ) : null}
                  {team ? (
                    <button type="button" className="btn-small" onClick={() => onShowQr(team.id)}>
                      Show QR
                    </button>
                  ) : null}
                  {editing?.id !== g.id ? (
                    <button type="button" className="btn-small" onClick={() => setEditing({ id: g.id, name: g.fullName })}>
                      Rename
                    </button>
                  ) : null}
                  {confirmRemove === g.id ? (
                    <span className="checkin-confirm" role="group" aria-label={'Remove ' + g.fullName + '?'}>
                      Remove?{' '}
                      <button type="button" className="btn-small btn-danger" onClick={() => remove(g)}>
                        Yes, remove
                      </button>{' '}
                      <button type="button" className="btn-small" onClick={() => setConfirmRemove(null)}>
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="btn-small btn-danger" onClick={() => setConfirmRemove(g.id)}>
                      Remove
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
