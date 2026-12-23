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
