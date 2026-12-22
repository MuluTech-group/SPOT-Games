# SPOT Games

Game-night scoring app for SPOT Church events: team check-in, live scoring, emoji Bible puzzles, scrambled verse, Family Feud and a projector leaderboard.

Status: planning. Work is tracked as small tickets (see `CONTRIBUTING.md`).

## Environments and branches

| Branch | Environment | Purpose |
| ------ | ----------- | ------- |
| `dev`  | Development | Integration of feature work |
| `test` | Test / staging | Rehearsals and QA |
| `main` | Production | Live event. Only receives promotions from `test` |

Promotion chain: `feature/*` -> PR -> `dev` -> PR -> `test` -> PR -> `main`.

See `CONTRIBUTING.md` for the full workflow.
