# Test plan

Numbered checklist the tester runs on the **target environment** before approving a promotion (`dev` -> `test`, and later `test` -> `main`).

## How to run

- **Target environment** (see [environments.md](environments.md)):
  - For a `dev` into `test` promotion PR, run this plan on the **dev site**.
  - For a `test` into `main` promotion PR, run this plan on the **test site**.
  - Never run this checklist against production.
  - State the target environment at the top of the tester's report.
- Use made-up test names only (for example "Test Guest A", "Test Guest B"). Never enter real guest names.
- Use the staff PIN that the owner set for the target environment. Never write the PIN in this file, in an issue, or in a PR.
- Some features are built by later tickets. If a feature in an item is not built yet, mark that item **N/A (not built yet)** and say so in the promotion comment. Any **FAIL** blocks the promotion.
- Record the result of every item on its `Result` line: PASS, FAIL, or N/A.

## 1. Smoke

1. Open `/` on the target site.
   - Expected: the home page loads with the "SPOT Games" heading and links to the other pages. There is no "DEMO MODE - data not saved" banner on the target site (the target site must use a non-production Firebase project, and dev and test may share the same one; the dev site also uses the non-production Firebase project with `VITE_EVENT_ID=dev`).
   - Result: PASS / FAIL
2. Open each route directly by typing its address: `/`, `/checkin`, `/score`, `/score/settings`, `/host`, `/settings`, `/board`, and `/t/<code>` for a team created during check-in.
   - Expected: every route loads its page (no blank page, no Netlify 404). An unknown address shows the app's "not found" page.
   - Result: PASS / FAIL
3. In a fresh browser session, open `/checkin`, `/score`, `/host` and `/settings`.
   - Expected: each page shows the staff PIN gate and no page content.
   - Result: PASS / FAIL
4. Enter a wrong PIN once, then enter the correct staff PIN.
   - Expected: the wrong PIN shows an error and does not unlock. The correct PIN unlocks the page, and the unlock lasts for the rest of the browser session.
   - Result: PASS / FAIL
5. Open `/board` and a valid `/t/<code>` without entering a PIN.
   - Expected: both pages load without asking for a PIN.
   - Result: PASS / FAIL

## 2. Check-in

Set team size to 10 on `/settings` for this section unless an item says otherwise.

6. On `/checkin`, create a team in the color Blue, then create another team in Blue.
   - Expected: the first team is named "Blue" and the second is named "Blue-2".
   - Result: PASS / FAIL
7. Check in 6 single guests one at a time, so one open team has 6 members. Then check in a group of 5 arriving together.
   - Expected: the group of 5 goes to a new team. Both teams stay open, with 6 and 5 members.
   - Result: PASS / FAIL
8. Look at a team whose member count is at or above the team size (soft cap).
   - Expected: the team is labelled "full" but can still be selected, and staff can still add a guest to it.
   - Result: PASS / FAIL
9. In the guest list, move a test guest from one team to another. Watch the team list on a second device.
   - Expected: the guest appears on the new team and is gone from the old team. The second device updates without a refresh.
   - Result: PASS / FAIL
10. Swap the leader of a team to another member of that team. Watch a second device.
    - Expected: the new member is marked as leader and the old leader is no longer marked. The team has exactly one leader. The second device updates without a refresh.
    - Result: PASS / FAIL
11. Look at the check-in page.
    - Expected: there are no score controls on `/checkin`.
    - Result: PASS / FAIL

## 3. Leader page

12. On `/checkin`, show the QR for a team that has a leader, and scan it with a phone (or open the short link).
    - Expected: the phone opens that team's page at `/t/<code>` with no login, showing the team name and color.
    - Result: PASS / FAIL
13. Look at the member list on the leader page.
    - Expected: all members of that team are listed by full name, and the leader is marked. Members of other teams are not listed.
    - Result: PASS / FAIL
14. With the leader page open, add points to that team on `/score` on another device.
    - Expected: the leader page's score (and rank) updates within 2 seconds without a refresh.
    - Result: PASS / FAIL
15. Open `/t/` followed by a code that does not exist.
    - Expected: the page shows "Team not found - ask check-in".
    - Result: PASS / FAIL

## 4. Scoring

16. On `/score`, add points to a team for an activity and confirm.
    - Expected: a confirm dialog appears before saving. After confirming, the team's total goes up by those points, and the entry appears in the recent-entries list.
    - Result: PASS / FAIL
17. Press Undo on the entry from item 16 and confirm. Then try to undo the same entry again.
    - Expected: the team's total returns to what it was before item 16. The log keeps both entries (the original and the undo). Undoing the same entry a second time is blocked.
    - Result: PASS / FAIL
18. On `/score/settings`, change the point value of an activity. Then open `/score` and pick that activity.
    - Expected: the prefilled points show the new value. Totals from earlier entries for that activity do not change.
    - Result: PASS / FAIL
19. Look at the recent-entries list and the score log for the entries above.
    - Expected: every entry records who (role), when (time) and why (activity or reason). A manual adjustment cannot be saved without a reason.
    - Result: PASS / FAIL

## 5. Leaderboard

20. Open `/board` on one screen and change a team's score on `/score` on another device.
    - Expected: `/board` re-orders the teams live without a refresh. Teams are ordered by score, and tied teams share a rank.
    - Result: PASS / FAIL
21. Open `/board?top=5`, then `/board` with no option.
    - Expected: `?top=5` shows 5 teams. With no option, the top 10 are shown.
    - Result: PASS / FAIL
22. Open `/board?hide=1`.
    - Expected: no scores or ranking are shown. The page shows "Scores are hidden - winners at midnight" with the SPOT title.
    - Result: PASS / FAIL

## 6. Offline

23. On the scoring device, turn the network off (airplane mode or the browser's offline mode) for 60 seconds. While offline, add a score to a team and confirm. Write down the team and the points.
    - Expected: the app does not crash and shows that it is offline. The score is accepted on the device.
    - Result: PASS / FAIL
24. Turn the network back on and wait for the connection to return. Check the team's total on `/board` and on its `/t/<code>` page.
    - Expected: the offline score is synced. The total includes it exactly once, and no earlier data is lost.
    - Result: PASS / FAIL

## 7. Load

25. Open 30 browser tabs on `/t/<code>` pages (spread across several teams), plus one scoring device on `/score`. Add points to a team from the scoring device and watch the leader tabs for that team.
    - Expected: all 30 tabs stay loaded, and the updated score arrives on the leader tabs within 2 seconds.
    - Result: PASS / FAIL

## 8. Mobile 360px

26. Set the browser width to 360px (device toolbar) or use a phone about 360px wide. Open `/`, `/checkin`, `/score`, `/score/settings`, `/settings` and `/t/<code>`.
    - Expected: every page fits the width with no horizontal scrolling. Buttons and fields are readable and can be tapped.
    - Result: PASS / FAIL

## 9. No secrets / no real guest data

27. Read the promotion PR diff (and the files it changes).
    - Expected: no real Firebase keys or config values, no staff PIN or PIN hash, no tokens, and no real guest names or real scores. Only variable names (as in `.env.example`) and made-up test data appear.
    - Result: PASS / FAIL
28. Look at the target environment while testing.
    - Expected: guest names in the test data are made-up test names, not real guests. No secret values are visible on any page.
    - Result: PASS / FAIL

## 10. Automated full night on the Firebase emulator (T39)

29. Run `npm run test:night` (needs Java 25 or newer and `npm ci`). It starts the Firebase Realtime Database and Auth emulators with `database.rules.json` and a `demo-` project id, then plays a whole night with the app's own functions and `firebaseDb`: 300 made-up guests checked in by 3 staff clients at once, 30 teams, 30 anonymous leader clients, 5 emoji questions, 3 Family Feud questions (10, 8 and 4 answers), the scrambled verse and the winners. It also disconnects 5 leaders in the middle of a question, lets 2 host devices press the same button at the same moment, and sends one answer after the end.
    - Expected: the run finishes in under 5 minutes and ends with "All checks passed": every guest is on one team, no two teams share a name or a code, each team's total equals the points it should have, no team is scored twice, late answers are not stored, and the winners match the totals. It prints how long check-in, scoring and reveal took. The workflow "Night run (emulator)" runs the same script on every push to `dev` and on demand; it is not a required check. A bug it finds gets its own issue.
    - Result: PASS / FAIL
