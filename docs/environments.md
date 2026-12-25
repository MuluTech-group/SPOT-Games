# Environments

How `dev`, `test` and production (`main`) map to Firebase projects and Netlify sites, which environment variables each needs, and how the owner sets them.

This file lists variable **names** only. Never write real values here or anywhere in the repo.

## Mapping

| Branch | Environment | Firebase project | Netlify site |
| ------ | ----------- | ---------------- | ------------ |
| `dev` | Development | The shared non-production Firebase project (shared with `test`, kept apart by `VITE_EVENT_ID=dev`) | Its own `dev` Netlify site, deployed from `dev` |
| `test` | Test / staging | The shared non-production Firebase project (shared with `dev`, kept apart by `VITE_EVENT_ID=test`) | Its own `test` Netlify site, deployed from `test` |
| `main` | Production | Its own `main` (production) Firebase project | Its own production Netlify site, deployed from `main` |

Rules:

- Dev and test share one non-production Firebase project and are kept apart by `VITE_EVENT_ID` (`dev` and `test`). Production uses its own Firebase project.
- Each environment has its OWN Netlify site.
- Each Netlify site is linked to its branch and gets the variables of that environment's Firebase project.
- Promotion order: `feature/*` -> PR -> `dev` -> PR -> `test` -> PR -> `main`.

## Environment table

| Environment | Branch | Firebase project | `VITE_EVENT_ID` | Site URL | Used for |
| ----------- | ------ | ---------------- | --------------- | -------- | -------- |
| dev | `dev` | Non-production Firebase | `dev` | https://spot-games-<branch>.netlify.app/ | Integration of feature work; target site for the test plan on a `dev` into `test` promotion |
| test | `test` | Non-production Firebase | `test` | https://spot-games-<branch>.netlify.app/ | Rehearsals and QA; target site for the test plan on a `test` into `main` promotion |
| production | `main` | Production Firebase | default (`nye-2026`) | (owner will fill in) | Live event |

## Environment variables

Do not write the full test site address in the repo: Netlify's secret scan matches it with a Firebase setting and stops the build.

Each environment needs these variables. The names are also listed in `.env.example`.

| Variable | Required | Purpose |
| -------- | -------- | ------- |
| `VITE_FIREBASE_API_KEY` | Yes | Web API key of that environment's Firebase web app |
| `VITE_FIREBASE_AUTH_DOMAIN` | Yes | Auth domain of that environment's Firebase project |
| `VITE_FIREBASE_DATABASE_URL` | Yes | Realtime Database URL of that environment's Firebase project |
| `VITE_FIREBASE_PROJECT_ID` | Yes | Project id of that environment's Firebase project |
| `VITE_EVENT_ID` | No | Single active event id (default `nye-2026`) |

If `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_DATABASE_URL` or `VITE_FIREBASE_PROJECT_ID` is empty, the app runs in DEMO MODE (in-memory data, not saved) and shows the banner "DEMO MODE - data not saved". The `test` and production sites must not show this banner.

## How the owner sets them

### Firebase

1. Create one non-production Firebase project shared by dev and test, and one separate production Firebase project for production.
2. Enable Realtime Database.
3. Enable Anonymous sign-in (Authentication > Sign-in method > Anonymous).
4. Publish the rules in `database.rules.json` (Realtime Database > Rules).
5. Register a web app in the project and copy its config values into the variables above for that environment only.

### Netlify (once per environment)

1. Create one Netlify site for the environment and link it to its branch (`dev`, `test` or `main`).
2. Build settings come from `netlify.toml`: build command `npm run build`, publish directory `dist`, SPA redirect `/* -> /index.html`.
3. In the site's environment variables, set the `VITE_FIREBASE_*` variables (and optionally `VITE_EVENT_ID`) to the values of that environment's Firebase project.
4. Trigger a new deploy of the site so the build picks up the variables (Vite reads them at build time).

### Local development

1. Copy `.env.example` to `.env` and fill in the `dev` values, or leave them empty to run in DEMO MODE.
2. `.env` is git-ignored. Never commit it.

## Checking an environment

- The site loads and does not show the "DEMO MODE - data not saved" banner.
- Data entered on one environment's site does not appear on another environment's site.

## Staff sign-in and strict database rules (T18)

The rules in `database.rules.json` let only staff read `content` and change scores, teams,
settings and game state. Staff means signed in to the shared staff account with email and
password (not anonymous). Leaders and the board stay anonymous.

Until the owner does the steps below, leave `VITE_STAFF_EMAIL` empty. The PIN gate then works
as before, so this change is safe to deploy before anything changes in Firebase.

The rules are NOT published automatically by a deploy. The owner publishes them by hand.

### Turn it on (once per Firebase project)

1. In the Firebase console, open Authentication > Sign-in method and turn on Email/Password.
2. In Authentication > Users, add the one shared staff user with an email address and a password
   of at least 6 characters. The password is the staff PIN. Do not write the email or password in the repo.
   The staff password must be new and must not be the old PIN: the hash of the old PIN stays readable in
   `settings` (anyone signed in, even anonymously, can read it), so reusing the old PIN would let
   someone work it out. The app removes the stored PIN hash (`settings/staffPinHash`) when a staff
   member signs in for the first time in staff mode.
3. In the Netlify site for that environment, set `VITE_STAFF_EMAIL` to the staff user's email.
   Dev and test share one Firebase project, so they use the same staff user.
4. Redeploy that Netlify site so the build picks up `VITE_STAFF_EMAIL` (Vite reads it at build time).
   Check that a staff page asks for the PIN and unlocks with the staff password, and that
   "Lock this device" signs out.
5. Publish the rules: in the Firebase console open Realtime Database > Rules, paste the contents of
   `database.rules.json`, and click Publish. Do this only after step 4 works, because with the new
   rules a staff page that is still anonymous cannot change scores, teams or settings.
6. Check on a leader phone and on the board that check-in results, scores and games still show.

### Go back

1. In Realtime Database > Rules, publish the previous rules (read and write under `/events` when
   `auth != null`), or use the rules history in the console.
2. Remove `VITE_STAFF_EMAIL` from the Netlify site and redeploy it. The PIN gate works as before.
3. Optional: turn off Email/Password in Authentication > Sign-in method.

Note: each team has one verse answer at `submissions/verse/{teamId}`, and `content/verse` is a
numbered list. Verses and answers saved by an earlier version are not read: import the verses again,
and publish the current `database.rules.json` where the rules are in use.

## Free Firebase plan (Spark) limits

Keep these two limits of the free Firebase Spark plan in mind during testing and on event night:

- **100 new accounts per hour per IP address (Authentication):** Firebase limits new account creation — including anonymous sign-in — to 100 per hour from a single IP address. Every fresh browser profile (incognito window, cleared storage, or automated browser context without a persisted profile) creates a new anonymous account. If you hit this limit, anonymous sign-in fails and the app shows "Cannot reach the event data. Trying again..." until the limit resets.
  - **Testing tip:** Automated or manual tests that open a live site should reuse one signed-in browser profile where possible so they do not use up the 100 accounts/hour quota.
  - **Event night tip:** Guests who only view the projector do not open the app on their phones. Only team leaders (about 30) and staff devices sign in.
- **100 simultaneous connections (Realtime Database):** The free Spark plan allows at most 100 simultaneous connections to Realtime Database per database instance. Every open tab or device connected to the event (staff phones, team leader phones, projector `/board` or `/screen`) counts toward this limit. If more than 100 devices need to be connected at once, upgrade the Firebase project to the Blaze plan before the event.
