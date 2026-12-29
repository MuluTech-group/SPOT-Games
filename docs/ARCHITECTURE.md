# Architecture

## Stack

- Vite
- React
- TypeScript
- Firebase Realtime Database (anonymous auth)
- Netlify (static hosting, SPA redirect)

No UI framework: plain CSS in `src/styles` using light and dark design tokens (`src/styles/tokens.css`) and self-hosted Plus Jakarta Sans.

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

`{ name, staffPinHash, teamColors: [{id, name, hex}], teamSize, packetCount, scoring: {...}, timers: {...} }`

- `scoring` (`ScoringSettings`): `{ categories: [{ id, name, activities: [{ id, name, points }] }] }`
- `timers` (`TimerSettings`): `{ timers: [{ id, name, seconds }] }`. Extreme emoji questions use the timer `emoji-extreme`, all other levels use `emoji`. The Family Feud timer (`family-feud`) defaults to 200 seconds (`DEFAULT_FEUD_TIMER_SECONDS`, also used when the saved setting is missing); the ready check (`/host/ready`) shows it and warns when it is over 300 seconds
- `feudRankPoints`: Family Feud points by rank
- `speedBonus`: extra points for the first, second and third correct team
- `earlyArrival` (`EarlyArrivalPoints`): points by the place in which a team got its first member

### `/events/{eventId}/teams/{teamId}`

`{ color, number, name, code, leaderGuestId, createdAt }`

### `/events/{eventId}/guests/{guestId}`

`{ fullName, teamId, isLeader, checkedInAt }`

### Content and games

- `content/emoji`, `content/verse`, `content/feud`: the questions staff keep on the question board.
- `wordLists/{id}`: `{ label, words }` suggestion word lists for Family Feud. `wordLists/verse` holds the suggestion words of the verse game; a Family Feud import keeps it unless the file has its own `verse` list.
- `games/{gameId}/status` (and `endsAt`, `lockedAt`, `questionId` for Family Feud): the state of each game. Leaders may read `status` only.
- `submissions/emoji/{questionId}/{teamId}`, `submissions/family-feud/{questionId}/{teamId}`, `submissions/verse/{teamId}`: what leader phones send.
- `settings/feudRankPoints`: points by rank for Family Feud. An answer's own `points` is stored only when it differs from this setting.
- `display`: what the big screen and the board show (including `display/sideBoard` and `display/theme`, which is `'light'` or `'dark'` and defaults to light).
- `presence/{teamId}`: a number written by an open leader page, or `{ at, phone, leaderPhoneAt }` for the current leader phone.
- `leaderPhones/{teamId}`: `{ phone, guestId, at }`, the one phone that plays for the team.
- `removedGuests`, `removedTeams`, `archives`: removals and Start fresh keep their data here; nothing is deleted.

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

A new team gets the next `teamNumber` across all colors (1, 2, 3 ...) and is named "Blue-7" (color, then the permanent team number). Teams saved earlier as "Team" followed by the number and color show as "Blue-7" too, without changing the saved data. Numbers of retired teams are not used again. Teams from before Dec 25, 2026 have no `teamNumber` and keep names such as Blue-2. `packetNumber` is the sealed verse packet the leader drew; two teams never have the same one.

## Pages and access

| Route | Page | Access |
| ----- | ---- | ------ |
| `/` | Home | - |
| `/checkin` | Check-in | Staff PIN |
| `/score` | Scoring | Staff PIN |
| `/score/settings` | Score settings | Staff PIN |
| `/earlybird` | Early arrival | Staff PIN |
| `/host` | Host | Staff PIN |
| `/host/ready` | Ready for tonight check page | Staff PIN |
| `/host/rehearsal` | Rehearsal mode (dev and test only) | Staff PIN |
| `/host/verse` | Unscramble the verse host | Staff PIN |
| `/host/emoji` | Emoji game host | Staff PIN |
| `/host/questions` | Question board (emoji, verse, Family Feud, word lists) | Staff PIN |
| `/host/winners` | Winners host | Staff PIN |
| `/host/family-feud` | Family Feud host | Staff PIN |
| `/settings` | Settings (PIN, colors) | Staff PIN |
| `/settings/event` | Event tools (start fresh) | Staff PIN |
| `/board` | Projector leaderboard | Public, read-only |
| `/winners` | Winners screen | Public, read-only |
| `/screen` | One big-screen page that follows the night | Public, read-only |
| `/t/:code` | Team leader page | Public, no login |
| `/join` | A leader who lost the team page signs in with the full name | Public, no login |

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
