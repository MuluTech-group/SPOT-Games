# SPOT Games

Game-night scoring app for SPOT Church events: team check-in, live scoring, emoji Bible puzzles, unscramble the verse, Family Feud and a projector leaderboard.

Status: active development. Check-in, live scoring, emoji puzzles, unscramble the verse, Family Feud, winners reveal, big-screen display, rehearsal mode, ready check, and volunteer guides are built. Work is tracked as small tickets (see `CONTRIBUTING.md`).

## Environments and branches

| Branch | Environment | Purpose |
| ------ | ----------- | ------- |
| `dev`  | Development | Integration of feature work |
| `test` | Test / staging | Rehearsals and QA |
| `main` | Production | Live event. Only receives promotions from `test` |

Promotion chain: `feature/*` -> PR -> `dev` -> PR -> `test` -> PR -> `main`.

See `CONTRIBUTING.md` for the full workflow.

## Setup

### Prerequisites

- Node.js 22
- `npm ci`

### Local development

```bash
npm ci
cp .env.example .env   # optional
npm run dev
```

Without Firebase values in `.env`, the app runs in DEMO MODE (in-memory data seeded with 30 demo teams, not saved) and shows the banner "DEMO MODE - data not saved".

Scripts: `npm run dev`, `npm run build`, `npm run lint`, `npm test`.

### Firebase

1. Create one Firebase project per environment (`dev`, `test`, `main`). Never share a project between environments.
2. Enable Realtime Database and Anonymous sign-in (Authentication > Sign-in method > Anonymous).
3. Publish the rules in `database.rules.json` (Realtime Database > Rules): read and write only when `auth != null`, and only under `/events`.
4. Register a web app and copy its config into environment variables: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_DATABASE_URL`, `VITE_FIREBASE_PROJECT_ID`. Optionally set `VITE_EVENT_ID` (default `nye-2026`).
5. Never commit real values; `.env` is git-ignored.

### Netlify

1. Create one Netlify site per environment, each linked to its branch (`dev`, `test`, `main`).
2. Build settings come from `netlify.toml`: build command `npm run build`, publish directory `dist`, SPA redirect `/* -> /index.html` (status 200).
3. Set the `VITE_FIREBASE_*` variables (and optionally `VITE_EVENT_ID`) of that environment's Firebase project in the site's environment variables.

See `docs/ARCHITECTURE.md` for the data model and folder layout.
