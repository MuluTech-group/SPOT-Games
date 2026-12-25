import { useEffect, useState } from 'react';
import { eventPath } from '../../lib/db/event';
import type { Db } from '../../lib/db/types';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';
import {
  comebackPath,
  doubledTeamIds,
  hostComebackMessage,
  isComebackQuestion,
  readComebackCount,
  readComebackEnabled,
  readComebackSnapshot,
  screenComebackMessage,
  type ComebackSnapshot,
} from './comeback';
import { readStoredQuestions } from './feudData';

function useValue<T>(db: Db, path: string): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => db.subscribe<T>(path, setValue), [db, path]);
  return value;
}

function useComebackView(db: Db, eventId: string, questionId: string | null) {
  const settings = useValue<Record<string, unknown>>(db, eventPath('settings', eventId));
  const stored = useValue<unknown>(db, questionId ? comebackPath(eventId, questionId) : eventPath('games/family-feud/comeback/_none', eventId));
  const content = useValue<unknown>(db, eventPath('content/feud', eventId));
  const log = useValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const teams = useValue<Record<string, Team>>(db, eventPath('teams', eventId));
  const guests = useValue<Record<string, Guest>>(db, eventPath('guests', eventId));
  const display = useValue<{ boardHidden?: unknown }>(db, eventPath('display', eventId));
  const snapshot = readComebackSnapshot(stored);
  let view: ComebackSnapshot | null = null;
  if (questionId && snapshot) {
    view = snapshot.active ? snapshot : null;
  } else if (questionId && readComebackEnabled(settings)) {
    const questions = readStoredQuestions(content);
    if (isComebackQuestion(questionId, questions, log, readComebackCount(settings))) {
      const doubled = doubledTeamIds(teams, guests, log);
      view = {
        active: true,
        teamIds: doubled.teamIds,
        belowPlace: doubled.belowPlace,
        doubledCount: doubled.teamIds.length,
      };
    }
  }
  return { view, hidden: display?.boardHidden === true, teamIds: view?.teamIds ?? [] };
}

export function HostComebackNotice({ db, eventId, questionId }: { db: Db; eventId: string; questionId: string | null }) {
  const { view } = useComebackView(db, eventId, questionId);
  if (!view) return null;
  return (
    <p className="feud-comeback" data-testid="feud-host-comeback">
      {hostComebackMessage(view)}
    </p>
  );
}

export function ScreenComebackNotice({ db, eventId, questionId }: { db: Db; eventId: string; questionId: string | null }) {
  const { view, hidden } = useComebackView(db, eventId, questionId);
  if (!view) return null;
  return (
    <p className="feud-comeback" data-testid="feud-screen-comeback">
      {screenComebackMessage(view, hidden)}
    </p>
  );
}

export function PhoneComebackNotice({
  db,
  eventId,
  questionId,
  teamId,
}: {
  db: Db;
  eventId: string;
  questionId: string | null;
  teamId: string;
}) {
  const stored = useValue<unknown>(db, questionId ? comebackPath(eventId, questionId) : eventPath('games/family-feud/comeback/_none', eventId));
  const snapshot = readComebackSnapshot(stored);
  if (!snapshot?.active || !snapshot.teamIds.includes(teamId)) return null;
  return (
    <p className="feud-comeback" data-testid="feud-phone-comeback">
      x2 Double points for you!
    </p>
  );
}
