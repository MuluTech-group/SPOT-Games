# Architecture

## Stack

- Vite
- React
- TypeScript
- Firebase Realtime Database (anonymous auth)
- Netlify (static hosting, SPA redirect)

No UI framework: plain CSS in `src/styles`.

## Environments

| Branch | Environment |
| ------ | ----------- |
| `dev`  | Development |
| `test` | Test / staging |
| `main` | Production |

Each environment has its OWN Firebase project and its OWN Netlify site. Never share data between environments.

When no Firebase env vars are set (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_DATABASE_URL`, `VITE_FIREBASE_PROJECT_ID`), the app runs in DEMO MODE with an in-memory database and shows the banner "DEMO MODE - data not saved".

## Data model

There is a single active event id in `VITE_EVENT_ID` (default `nye-2026`). All data lives under `/events/{eventId}`. Records are stored in maps keyed by id.

### `/events/{eventId}/settings`

`{ name, staffPinHash, teamColors: [{id, name, hex}], teamSize, scoring: {...}, timers: {...} }`

- `scoring` (`ScoringSettings`): `{ categories: [{ id, name, activities: [{ id, name, points }] }] }`
- `timers` (`TimerSettings`): `{ timers: [{ id, name, seconds }] }`

### `/events/{eventId}/teams/{teamId}`

`{ color, number, name, code, leaderGuestId, createdAt }`

### `/events/{eventId}/guests/{guestId}`

`{ fullName, teamId, isLeader, checkedInAt }`

### `/events/{eventId}/scoreLog/{id}`

`{ teamId, points, categoryId, activityId, reason, at, byRole, undone, undoOf }`

Team score is always computed from scoreLog entries where `undone` is false (`computeTotals` in `src/lib/domain/score.ts`). Never store a running total.

The TypeScript types are in `src/lib/domain/types.ts`.

## Rules

- Every score change is a scoreLog entry (who/role, when, why) and is undoable. An undo sets `undone: true` on the original entry and adds a new entry with `undoOf` pointing at it.
- Never delete data.
- All writes that can race (team numbering, ticket-like counters) use transactions (`Db.runTransaction`).
- The app must keep working offline and sync on reconnect.

## Team naming

The first team of a color is the color name (Blue), the next is Blue-2, then Blue-3.

## Pages and access

| Route | Page | Access |
| ----- | ---- | ------ |
| `/` | Home | - |
| `/checkin` | Check-in | Staff PIN |
| `/score` | Scoring | Staff PIN |
| `/score/settings` | Score settings | Staff PIN |
| `/host` | Host | Staff PIN |
| `/settings` | Settings (PIN, colors) | Staff PIN |
| `/board` | Projector leaderboard | Public, read-only |
| `/t/:code` | Team leader page | Public, no login |

`/checkin`, `/score`, `/host` and `/settings` require the staff PIN; they are separate pages so check-in cannot change scores. `/board` is public read-only. `/t/:code` is the leader page and needs no login.

## Data layer

`src/lib/db/` exposes one `Db` interface (`get`, `set`, `update`, `push`, `subscribe`, `runTransaction`, plus `subscribeConnection`) with two implementations:

- `firebaseDb`: Firebase Realtime Database with anonymous auth.
- `memoryDb`: in-memory, used in tests and in DEMO MODE.

`src/lib/db/index.ts` selects the implementation and exports the app-wide `db`.

Game timers and deadlines use the shared server clock: Db.now() (Firebase: Date.now() plus .info/serverTimeOffset; in-memory: Date.now() plus a test offset), and countdowns use useNow(db, everyMs) from src/lib/db/useNow.ts, so they do not depend on each phone's own clock.

## Shared contracts (owned by T1, #6)

- `src/lib/domain/types.ts`: data model types.
- `src/lib/domain/score.ts`: `computeTotals(entries)`, `rank(totals)`.
- `src/lib/domain/teams.ts`: team logic signatures (filled in by the team logic ticket).
- `src/lib/domain/seed.ts`: `seedDemoEvent(db, { teams: 30 })`.

Later tickets must not change these signatures without commenting on the ticket that owns them.

## Folder layout

- `src/lib/db`: data layer
- `src/lib/domain`: pure logic, fully unit tested
- `src/features/<page>`: one folder per page
- `src/components`: shared components (header, connection badge, demo banner)
- `src/styles`: plain CSS
- `src/routes.tsx`: all routes, registered once
