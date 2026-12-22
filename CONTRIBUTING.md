# Contributing

## Branch model

- `main` is production. Never commit to it directly.
- `test` is staging. Only receives PRs from `dev`.
- `dev` is integration. Receives PRs from feature branches.
- Feature branches: `feature/<ticket-id>-short-name`; fixes: `fix/<ticket-id>-short-name`.

## Promotion chain

1. Branch from `dev`, open a PR into `dev`.
2. When `dev` is verified, open a PR `dev` -> `test`.
3. After the test checklist passes, open a PR `test` -> `main`.

Every PR into `dev`, `test` or `main` needs:
- passing CI checks,
- **2 approving reviews**,
- all review conversations resolved,
- a branch that is up to date with its base.

Hotfixes follow the same chain. Do not skip environments.

## Commits and PRs

- One ticket per PR. Keep PRs small.
- Use the PR template and tick the "done when" items from the ticket.
- No secrets in the repo. Use environment variables (`.env.example` lists the names).

## Event freeze

No changes to `main` after the freeze date set for the event.
