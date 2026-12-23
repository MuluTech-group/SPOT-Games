# Release checklist

Checklist for releasing to production (`main`) and for handling problems on event night.

## Before the release

- [ ] The `dev` -> `test` promotion is merged and the [test plan](test-plan.md) passed on the target environment of the promotion.
- [ ] The `test` -> `main` promotion PR is open, CI is green, and it has the required approvals. Only the owner merges into `main`.
- [ ] The production Netlify site has its own production Firebase variables set (see [environments.md](environments.md)).

## Event-week freeze

- Freeze date: **set by the owner** before event week and announced to the team. No date is recorded in the repo yet.
- [ ] The freeze date is known and written down by the owner.
- [ ] After the freeze date, no changes go to `main` except an approved fix that follows the full promotion chain (`dev` -> `test` -> `main`).
- [ ] Any change after the freeze is re-tested with the [test plan](test-plan.md) on the target environment of the promotion first.

## Rollback (revert the promotion PR)

Use this if a promotion to `main` breaks production.

1. Find the merged promotion PR (`test` -> `main`) that caused the problem.
2. On that PR in GitHub, use **Revert** to open a revert PR. The revert undoes the merge commit of the promotion.
3. The revert PR needs passing CI and the required approvals. The owner merges it into `main`.
4. Check that the production Netlify site redeployed from `main` and loads correctly.
5. Reverting the code does not delete event data in Firebase. Scores stay in the score log.
6. Fix the problem on a `fix/*` branch from `dev` and promote it again through `dev` -> `test` -> `main`. Do not push directly to `main`.

- [ ] Rollback steps above were followed, and the production site works again.

## Paper backup plan

Use this if the app or the network fails on event night.

Before the event:

- [ ] Print blank paper score sheets with one row per team (team name and color) and columns for points.
- [ ] Print the team list (team name, color, leader) from the check-in data.

During an outage:

- [ ] Staff write every score change on the paper sheets: team, points, activity, time, and who wrote it.
- [ ] Staff mark undone scores on paper instead of erasing them.

After the app is back:

- [ ] Export the scores (score log) and the team list from the app.
- [ ] Compare the export with the paper sheets, and enter any missing scores on `/score` with a reason.
- [ ] Check the totals on `/board` against the paper sheets before announcing winners.
