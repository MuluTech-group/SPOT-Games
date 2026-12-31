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
2. Open each route directly by typing its address: `/`, `/checkin`, `/score`, `/score/settings`, `/host`, `/settings`, `/board`, and `/t/<code>` for a team created during check-in. The other routes are opened in sections 10 to 21; section 23 lists every route and the items that cover it.
   - Expected: every route loads its page (no blank page, no Netlify 404). An unknown address shows the app's "not found" page.
   - Result: PASS / FAIL
3. In a fresh browser session, open `/checkin`, `/score`, `/host` and `/settings`.
   - Expected: each page shows the staff PIN gate and no page content.
   - Result: PASS / FAIL
4. Enter a wrong PIN once, then enter the correct staff PIN.
   - Expected: the wrong PIN shows an error and does not unlock. The correct PIN unlocks the page, and the unlock lasts for the rest of the browser session.
   - Result: PASS / FAIL
   - Extra check A: press the "Lock this device" button. Expected: the staff pages ask for the PIN again. Result: PASS / FAIL
   - Extra check B: turn the connection off (airplane mode) and try to sign in with the correct PIN. Expected: the page shows "No connection. Try again." and does not unlock. Turn the connection back on and sign in. Result: PASS / FAIL
5. Open `/board` and a valid `/t/<code>` without entering a PIN.
   - Expected: both pages load without asking for a PIN.
   - Result: PASS / FAIL

## 2. Check-in

Set team size to 10 on `/settings` for this section unless an item says otherwise.

6. On `/checkin`, create a team in the color Blue, then create another team in Blue.
   - Expected: both names have the next free team number, for example "Blue-1" and "Blue-2". A team in another color gets the number after that.
   - Result: PASS / FAIL
6a. Check in a guest as "Team leader" and enter a packet number. Then choose a leader for a second team and enter the same packet number.
   - Expected: the first team shows "Packet N" on `/checkin` and on the leader's phone. The second is refused with "Packet N is already with Team ...". Skipping it shows "No packet", and it can be added later in the teams list.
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
10a. Add "Test Guest", then add "test  guest" again. Then rename another guest to "Test Guest".
    - Expected: both are refused. The error stands beside the field, names the team of the guest who has the name, says how to make it different, and keeps what was typed.
    - Result: PASS / FAIL
10b. Tap "Add another", type "Test Guest B" in both fields and check in.
    - Expected: nobody is saved, and the second field says that it repeats name 1. After a change, both are saved.
    - Result: PASS / FAIL
10c. In the box of a team, tap a member. Try "Make leader", "Edit name", "Move to another team" and "Remove", and close the pop-up with Escape, the ✕ and a tap outside.
    - Expected: each member stands on their own button, and the leader has a mark. The pop-up shows the name and team. "Make leader" asks for the packet number and then opens the QR code. An error stays in the open pop-up.
    - Result: PASS / FAIL
10d. Check in two guests without a leader on a new team, and look at the box of the team.
    - Expected: it has a warning border, an icon and "No leader yet". A button above the list says "1 team has no leader" and goes to it. "Choose leader" lists the members, asks for the packet number, and then the QR code opens. The warning is gone on every check-in device. A team without members says "No members yet", without a warning.
    - Result: PASS / FAIL
10e. Create a team, then scroll down in the team list and create a team on a second device.
    - Expected: the newest team is on top, and the list scrolls inside its own section, so the form stays in reach. A team made on this device scrolls into view. A team made on the other device does not move what you are looking at.
    - Result: PASS / FAIL
10f. Look at "Packets" on `/checkin`, tap a taken packet, then tap "Add packet" for a team and tap a free number. On a laptop "Teams" is on the right of "Add guests", also with a team QR code open, and "Packets" is beside "Check-in Detail". On a phone "Packets" starts closed.
    - Expected: taken packets are crossed out, and a tap shows the team. The line above says how many are taken and free. The free number is filled in, and a taken one can't be chosen. A second check-in device shows the change by itself.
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

15a. On a leader phone at 360x640, in light and dark, open the verse, Emoji Bible Puzzles, Family Feud and the bonus round. Repeat emoji, Family Feud and the bonus round in practice. Try a White team and a Black team. Then close every game (T131).
    - Expected: while a game is open, the play area has a purple accent border and a slightly purple background. A small header names the game once. Answers, buttons and timers keep their sizes, and an open emoji or bonus question fits without scrolling. Waiting messages show centered in a card with an icon. Nothing blinks or moves. When no game is open, the play area looks like the other cards.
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

20. Open `/board` (and the leaderboard view of `/screen`) on one screen and change a team's score on `/score` on another device.
    - Expected: `/board` shows columns for Rank, Team (with its team color square and readable text), Early arrival, Unscramble the verse, Emoji, Family Feud, and Total (plus Other only when a shown team has manual/other points). Speed bonuses count in their own game column, undone entries count nowhere, the columns add up to Total, and teams re-order live without a refresh with tied teams sharing a rank.
    - Result: PASS / FAIL
21. Open `/board?top=5`, then `/board` with no option.
    - Expected: `?top=5` shows 5 teams. With no option, the top 10 are shown.
    - Result: PASS / FAIL
22. Open `/board?hide=1`.
    - Expected: no scores or ranking are shown. The page shows "Scores are hidden until the winners are announced" with the SPOT title.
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

## 10. Emoji game (`/host/emoji`, leader page)

29. Open `/host/emoji` (staff PIN). Open one emoji question, then open a team's `/t/<code>` page on a phone.
    - Expected: The leader page shows the emojis and four options A to D. The answer is not visible on any leader page. The timer counts down from the same second on the host and the phone.
    - Result: PASS / FAIL
30. Pick an answer on two leader phones (one right, one wrong), then lock the question and reveal it.
    - Expected: Only the right team gets the points for the question's level (easy, medium, hard, extreme, riddle or orthodox, from `/score/settings`). The wrong team gets none. Revealing twice does not give the points twice.
    - Result: PASS / FAIL
30b. On both phones scroll to "Score history" and open every game. Look again after a Family Feud question, and after the host undoes points.
    - Expected: every played question has a row, also with 0 ("Wrong answer" or "No answer"). The points show how they were made, for example "Correct +2, speed bonus +3" or "20 + 14 + 6". Undone points are crossed out. "Total" is the same number as at the top of the page. The bonus round is apart and not in the total.
    - Result: PASS / FAIL
31. Press Undo on the emoji entries in the score log, then reveal again.
    - Expected: The points go away and are not given again.
    - Result: PASS / FAIL
32. Set a phone's answer after the timer ends (open the leader page late).
    - Expected: A late answer is refused and does not score.
    - Result: PASS / FAIL
33. Run an emoji game step by step: tap "Start game" (5-second countdown, then the first question opens by itself on /screen and on every phone, and the timer starts), end time early with "End time early" (no reveal button before time is up), tap "Reveal answer", then "Next question" (one press opens question 2 at once on /screen and on every phone, with no countdown, and the timer starts) and "End game" after the last question.
    - Expected: Phones cannot see the question or choices during the countdown, after the countdown a phone can answer without another press by the host, the host never sees "Start answers" in the normal flow, answers sent before "End time early" still score once, and nobody loses points.
    - Result: PASS / FAIL

33a. On `/score/settings` of an event that was set up before Dec 24, tap "Load the new default points and timers", read the list, and confirm.
    - Expected: Emoji gives 2, 3, 5, 7, 3 and 3 points (easy, medium, hard, extreme, riddle, orthodox). Family Feud gives 20, 16, 14, 12, 10, 8, 6, 4, 2 and 1 by rank. The emoji timer is 30 seconds, and 60 for extreme. The Family Feud timer is 150 seconds (T132; also when an older event had 600, 200 or 90 saved). The PIN, colors, team size and points already given do not change.
    - Result: PASS / FAIL
33b. Open an easy and an extreme question (after the countdown, and with "Next question").
    - Expected: 30 seconds, then 60 seconds, the same on the phone, the host page and the big screen.
    - Result: PASS / FAIL

33c. On a leader's phone, open "How to play" before the first game, during each game and between games. Do it once with a half typed Family Feud answer, and once on a signed out phone.
    - Expected: One section, always under the games, closed at first. Inside is one dropdown per game: Unscramble the verse, Emoji puzzles, Family Feud, Bonus round. One is open at a time. The game that is on says "Now" and opens first. It never opens or closes by itself, also not with a new question, and the typed answer stays.
    - Result: PASS / FAIL

33d. On a leader's phone during an emoji question, tap A, then C, then B, and press "Submit answer B". Tap A again.
    - Expected: The choice changes with every tap. After Submit the answers are locked and it says "Your answer is in."
    - Result: PASS / FAIL
33e. Let three teams submit the right answer one after the other, one team choose it without Submit, and one team submit a wrong answer first. Then reveal.
    - Expected: The big screen counted submitted teams only and showed no team's choice before the reveal. Then it names the three fastest correct teams with +3, +2 and +1. The team that did not submit gets the points without a bonus. The phone shows points and bonus separately.
    - Result: PASS / FAIL
33f. Turn off a leader phone's connection, choose and submit, reload the page, and turn the connection on again before time runs out.
    - Expected: It says "Not sent yet. Keep this page open." and then "Your answer is in."
    - Result: PASS / FAIL

## 11. Unscramble the verse (`/host/verse`, leader page)

34. Import at least 2 verses on the question board (tab "Unscramble the verse"). On `/host/verse` check that the packet table shows dots for the references, hold an eye button to see one, tap "Print this table" and "Yes, print it", then tap "Open the verse".
    - Expected: The packets go around the list in order. The print is one page with only the table. A team without a packet number sees "Ask check-in to add your packet number."
    - Result: PASS / FAIL
35. On a leader phone type "Ps" in Book, pick a chapter and a verse and press Submit. Pick another verse, reload the page, and press Submit again.
    - Expected: Chapter and Verse offer only numbers that exist. There is no box to type the verse: the page says "Your answer for the unscrambled verse is" with the book, chapter and verse. The change survives the reload. The page says "Saved. You can still edit until Game 1 starts." and never says right or wrong.
    - Result: PASS / FAIL
36. Leave one team without an answer and one with a wrong answer. Start the emoji game.
    - Expected: The host first sees which teams have not submitted, with "Wait" and "Start anyway". After "Start anyway" the verse disappears from the phones and the team pages show the result: 10 points for correct, 7 for close (right book, chapter and verse each at most 5 away), 2 for submitted but wrong, 0 for nothing, with the right reference. The result is a card with separate parts: the title "Unscramble the verse", the result in words with its points as the largest text ("Correct!", "Close!", "Not correct" or "No answer"), then "Your answer" with the reference the team sent and "Correct answer". Green for correct, amber for close, neutral for wrong and for no answer, never red. A team with no answer sees "Your answer: No answer", 0 points and no correct answer. At 360 px the two answers are below each other. The practice question does not lock the verse.
    - Result: PASS / FAIL
36a. On `/host/verse` mark the wrong answer as correct, then unlock the verse.
    - Expected: The points follow the correction, once. Unlocking takes back all verse points and teams can edit again. The next start of Game 1 scores again.
    - Result: PASS / FAIL

## 12. Family Feud (`/host/family-feud`, leader page)

37. Open a Family Feud question with 10 answer boxes. On a leader phone, fill all 10 boxes, then tap "Submit answers" and "Yes, submit".
    - Expected: The boxes save while you type. Submit asks once, then locks the boxes on every phone of that team, also after a reload. The host page and the big screen show "X of N teams submitted".
    - Result: PASS / FAIL
37a. Submit from four phones, one after the other. The first one has no right answer. Leave a fifth team with a right answer unsubmitted.
    - Expected: The fifth team gets its normal points. After the full reveal, the second, third and fourth team get +3, +2 and +1 on top of their points, and the big screen names them. Nothing shows this earlier.
    - Result: PASS / FAIL
37b. After the reveal, count the first team's answer with "Count as...".
    - Expected: The bonus moves to the right teams, once.
    - Result: PASS / FAIL
38. Open a question with 8 answers (8 boxes on the board).
    - Expected: The leader phone shows only as many boxes as the question has answers (8), not 10.
    - Result: PASS / FAIL
39. Type the same answers in a different order of boxes on one phone and in the board's order on another.
    - Expected: Both teams get the same points. The order of the boxes never matters.
    - Result: PASS / FAIL
40. Type a misspelled answer (one or two letters wrong) in a box.
    - Expected: It is matched to the right answer and scores like the correct spelling. A word that is clearly different is not matched.
    - Result: PASS / FAIL
41. Type the same answer in two boxes (once with other capitals or spaces), leave the box, and tap "Submit answers". Then let the time run out in another round with a repeat still there.
    - Expected: The second box says "You already wrote this in box 1." Submit is refused and names the boxes. Suggestions leave out what another box has. After a fix, Submit works. When the time runs out, the repeat is sent, counts once and shows "Already counted" after the reveal.
    - Result: PASS / FAIL
42. Type answers and let the timer run out.
    - Expected: The last typed words are still counted (grace of 3 seconds after time runs out). Teams that typed nothing get 0.
    - Result: PASS / FAIL
43. Refresh the leader phone in the middle of the round.
    - Expected: The boxes show what was typed before the refresh. Nothing is lost.
    - Result: PASS / FAIL
44. Run a Family Feud round step by step ("Start game" -> 5s countdown -> the first question opens by itself on /screen and on every phone -> "End time early" or 0:00 -> "Next question" opens the next question at once). Reveal a few answers in mixed order (for example #7, #2) and then tap "Reveal all the rest". Look at the score log and leader phones.
    - Expected: No reveal buttons exist before time is up. Each revealed answer shows its points and team count ("No team", "1 team", "N teams"). Points are written once only when the last answer is revealed (within 1 second for 30 teams). Pressing reveal a second time or from two host pages does not add points again.
    - Result: PASS / FAIL
44b. On /settings and /host, turn on "Comeback questions" (off by default). Play the last Family Feud questions.
    - Expected: The host page says "Comeback question: N teams get double points". The big screen says double points for teams below the halfway place, and does not name teams. When scores are hidden it says "double points for some teams". A doubled team's phone shows "x2 Double points for you!" and the doubled points. The speed bonus is not doubled. A question multiplier of 2 is not doubled again. The doubled teams stay the same after a rescore or refresh.
    - Result: PASS / FAIL
45. Open a question with a 2x multiplier and edit the points of one answer on the question board before the round.
    - Expected: The edited answer is worth its own points and the multiplier applies to it. Answers that were not edited follow the points-by-rank setting.
    - Result: PASS / FAIL

## 13. Question board and suggestions (`/host/questions`)

46. Open `/host/questions` (staff PIN). Add, edit, move, duplicate and delete a question in each tab (emoji, verse, Family Feud).
    - Expected: Each change is saved and shown at once. A question that is live in a game cannot be changed and says so. Use made-up questions only.
    - Result: PASS / FAIL
47. Export a tab, then import the file back. Try a file with a bad level or an empty question list.
    - Expected: The good file imports and the data is the same. The bad file is refused with a clear message and nothing is changed.
    - Result: PASS / FAIL
48. In the emoji tab, use the level filter. Look at the count line for each level.
    - Expected: The list shows only the chosen level. Each level shows a line like "Medium: 7 of 11 selected" that matches the list.
    - Result: PASS / FAIL
49. In the Family Feud tab, open Word lists. Add a list, import a lists file and export the lists.
    - Expected: The lists are saved, the import adds lists without erasing others, and a file without questions still imports lists.
    - Result: PASS / FAIL
49b. On the verse tab, import a verse file with `wordLists.verse`. On the Family Feud tab, import a file with its own `wordLists`. Repeat in the other order.
    - Expected: In both orders, the verse list and the new Family Feud lists are saved. Old Family Feud lists that are not in the new file are removed. If the Family Feud file itself has a list `verse`, that list replaces the saved verse list.
    - Result: PASS / FAIL
50. Use the suggestion word lists on a Family Feud question.
    - Expected: Words from the list are added to "Not on the board". Words that match a real answer ask for confirmation first.
    - Result: PASS / FAIL

## 14. Winners (`/host/winners` and `/winners`)

51. Open `/host/winners` (staff PIN) after the teams have scores. Open `/winners` on the projector.
    - Expected: The host page shows the top teams. `/winners` shows nothing about the result until the host reveals it.
    - Result: PASS / FAIL
52. Reveal the winners step by step on the host page.
    - Expected: `/winners` follows the host: the order is fixed: Prepare, 3rd, 2nd, 1st, then the top 10. Before the reveal it shows "Winners coming soon..." or "And the winners are...". "No scores yet" is expected only when no team has any points.
    - Result: PASS / FAIL
53. Tie two teams for a place.
    - Expected: Both teams show the same rank and the page does not hide either.
    - Result: PASS / FAIL

## 15. Big screen (`/screen`)

54. Open `/screen` on a second device. On the host page, change what the night is showing (leaderboard, a game, winners).
    - Expected: The big screen follows the host without a refresh and shows the leaderboard, the current game or the winners.
    - Result: PASS / FAIL
55. Open the screen page of a game with `?view=screen` (for example `/host/family-feud?view=screen`) on the projector.
    - Expected: The projector view shows the game without staff controls, and the answers are not shown before the reveal.
    - Result: PASS / FAIL
56. Look at `/screen` on a staff-mode device.
    - Expected: There is no "Lock this device" button on the projector.
    - Result: PASS / FAIL

## 16. Rehearsal mode (`/host/rehearsal`)

57. Open `/host/rehearsal` on the dev or test site. Add 30 pretend teams.
    - Expected: 30 teams are created with made-up "Test Team" members and a leader each. A double tap does not add twice.
    - Result: PASS / FAIL
58. Switch Play along on and run an emoji question and a Family Feud question.
    - Expected: The pretend teams answer after a random delay. The host only presses buttons. The page shows "X of N teams submitted" (only teams that pressed Submit count). Pretend teams get a team number and a packet number, have 10 members and get early arrival points for their place, and press Submit in Emoji and Family Feud.
    - Result: PASS / FAIL
59. Check by reading the code (or the automated test, if there is one) that `/host/rehearsal` shows "Not available" and writes nothing when the event id is production. Do not open it on production.
    - Expected: The code refuses production. Mark PASS only when you have read it.
    - Result: PASS / FAIL

## 17. Event reset and tools (`/settings/event`)

60. Open `/settings/event` (staff PIN). Run Start fresh after reading what it says.
    - Expected: It asks for confirmation. After it, teams, guests and scores are cleared for the event, the old data is kept in an archive, and the staff PIN settings stay.
    - Result: PASS / FAIL
61. Press Start fresh twice quickly, or on a site where it is not allowed.
    - Expected: It does not run twice, and it is refused where the page says it is not allowed.
    - Result: PASS / FAIL

## 18. Check-in corrections (`/checkin`)

62. Rename a guest on `/checkin` (teams cannot be renamed).
    - Expected: The new name shows on `/checkin` and in the member list on the team's leader page, without a refresh. (`/board` lists team names only, so it is not checked here.)
    - Result: PASS / FAIL
63. Remove a guest who was checked in by mistake. If the guest was the leader, check who becomes leader.
    - Expected: The guest is gone from the list. The team has a valid leader or none, never two. The removal is kept in the removed-guests record.
    - Result: PASS / FAIL
64. Retire an empty team. Try to retire a team that still has members or points.
    - Expected: An empty team can be retired. A team with members, or with points other than early arrival, is refused with a message.
    - Result: PASS / FAIL

## 19. Leader presence

65. Open a leader page, then close it. Watch `/host`.
    - Expected: A leader with the page open shows as connected. After closing, the leader shows as not connected within about 90 seconds. Only `/host` shows this, not the check-in list.
    - Result: PASS / FAIL
66. Open the same team's page on two phones.
    - Expected: Both work, and the team is shown once as connected.
    - Result: PASS / FAIL

## 20. Phones with a wrong clock

67. Set one phone's clock 10 minutes ahead and another 10 minutes behind (turn off automatic time). Run an emoji question and a Family Feud round on both.
    - Expected: Both phones show the same countdown as the host. Answers are accepted and refused at the same moment for every phone. Nobody gets extra time or loses time because of a wrong clock.
    - Result: PASS / FAIL

## 21. Early arrival (`/earlybird`)

68. Create a team without members, then check in its first member and open `/earlybird` (staff PIN). Add more members, remove all of them and add one again. Then start Game 1 (Emoji) for real and check in the first member of another team.
    - Expected: The empty team has no points. With its first member, check-in shows a short message with the place and points (e.g. "Early arrival for Blue-7: place 4, +5 points"). `/earlybird` shows a read-only list of teams with a place (place, team, time of the first member, points) and teams without one. More members, or a new first member, change nothing. Early arrival closes when Game 1 starts for real (not practice), so the later team gets nothing. Every entry is in `/score` and can be undone (and an undone entry is not given again).
    - Result: PASS / FAIL

## 21b. Ready for tonight (`/host/ready`)

69. Open `/host/ready` (staff PIN), read the "Before guests arrive" and "During the event" checks, then press "Check again".
    - Expected: each check shows a clear status and the page shows a summary and a "Last checked" time. The page checks the new rules: "Unscramble the verse" is green only with 10 verses (red with fewer or more); "Packet numbers" is green when every team with a leader has a packet number and red when one is missing; "New points loaded" is green when the new points are loaded and red when a point value is old; "Timers of 30 and 60 seconds" is green when emoji is 30 and extreme emoji is 60, and red otherwise; "Comeback questions" says whether Comeback is on or off. Pressing "Check again" refreshes the checks. "Back to Host" returns to `/host`. Nothing on this page changes scores or event data.
    - Result: PASS / FAIL

## 22. Full rehearsal of the night

Run this once, in order, on the target site with made-up names only. Mark each step on its own line. It is one pass from check-in to winners.

- [ ] Step 1. Check-in: create teams and check in about 30 test guests. Result: PASS / FAIL
- [ ] Step 2. Check-in corrections: rename one guest, remove one guest, retire one empty team. Result: PASS / FAIL
- [ ] Step 3. Early arrival: check in the first member of a team, check the notice, and verify the read-only list on `/earlybird`. Result: PASS / FAIL
- [ ] Step 4. Open the leader pages for several teams from the QR codes and keep them open. Result: PASS / FAIL
- [ ] Step 5. Rehearsal mode: on the dev or test site add pretend teams and switch Play along on. Result: PASS / FAIL
- [ ] Step 6. Emoji game: run one question of each level you have, with a reveal and an undo. Result: PASS / FAIL
- [ ] Step 7. Unscramble the verse: open it before the emoji game, submit from several phones, start Game 1 and check the points. Result: PASS / FAIL
- [ ] Step 8. Family Feud: run a round and reveal. Check the 3 second grace for last typed words. Result: PASS / FAIL
- [ ] Step 9. Scoring: add one manual adjustment with a reason and undo one entry. Result: PASS / FAIL
- [ ] Step 10. Offline: turn one scoring device offline for 60 seconds, add a score, reconnect. Result: PASS / FAIL
- [ ] Step 11. Big screen: show the leaderboard, a game and the winners on `/screen` and `/winners`. Result: PASS / FAIL
- [ ] Step 12. Winners: reveal the winners from `/host/winners`. Result: PASS / FAIL
- [ ] Step 13. Paper backup: export from `/host` and check it matches the scores on `/board`. Result: PASS / FAIL
- [ ] Step 14. Event reset: run Start fresh on the dev or test site and check the old data is archived. Result: PASS / FAIL

## 12b. Family Feud fun fact and team results (T37)

Use made-up questions, facts and team names only.

70. On `/host/questions`, Family Feud tab, edit a question and fill in "Fun fact" and "Fact source". Save it, export the tab and import the export again. Also import a file with older questions that have no fact or source.
    - Expected: The fact and source are saved and are still there after the export and import. Older questions without them import and play as before.
    - Result: PASS / FAIL
71. Open that question on `/host/family-feud` and look at the projector (`/host/family-feud?view=screen` or `/screen`) before the reveal.
    - Expected: The projector shows the question and numbered empty slots. No answer, fact or source is shown before the reveal.
    - Result: PASS / FAIL
72. Reveal the board and look at the projector. Then, on the host page, tap "Show fun fact and top teams" and look at the projector again. Tap "Show the board on the projector".
    - Expected: Right after the reveal the projector shows the revealed board only, with no fact, source or teams below it. After the host tap, the projector shows the fact, the source in small print, and "Best this round" with the top 3 teams and their points for this question instead of the board. Tied teams share a place (for example 1, 1, 3). The second tap brings the board back. With "Reveal one by one", the host button appears only when every answer is shown. Next clears the stage, so the next reveal starts with the board.
    - Result: PASS / FAIL
73. Hide the scores (board hidden), reveal a question and tap "Show fun fact and top teams".
    - Expected: The fact and source are shown, but "Best this round" and the team names are not.
    - Result: PASS / FAIL
74. On the host page, tick "Reveal one by one" and reveal a question. Tap "Reveal next" a few times, then "Show all". Refresh the host page.
    - Expected: The reveal shows only the last rank first. Each tap on "Reveal next" shows the next answer up, and "Show all" shows the rest. The projector never shows an answer that is not shown yet. The choice is still ticked after the refresh. Teams are scored at the reveal, not when every answer is shown. The choice works at 360px wide.
    - Result: PASS / FAIL
75. Show the revealed board with 10 answers and a two-line fact on `/screen` and on `/host/family-feud?view=screen` at 1280x720 and at 1920x1080, then tap "Show fun fact and top teams" on the host page.
    - Expected: After the reveal the projector shows the 10 answers exactly as the board alone does: the fact, the source and "Best this round" are not added below the board, so they do not push any answer off the screen. On the fun fact and top teams stage, the fact, the source and "Best this round" fit on the screen and are readable, with no scrolling and nothing cut off. The host button works at 360px wide.
    - Result: PASS / FAIL

## 22b. Pass leadership from the phone (T46)

76. Open a team's `/t/:code` page on Phone A (the leader), tap "Pass leadership", pick another team member, and tap "Confirm".
    - Expected: Phone A shows the team QR code with "Ask the new leader to scan this" and "Cancel". Phone A can still answer open games until the new leader accepts.
    - Result: PASS / FAIL
77. Open the `/t/:code` link on Phone B (a second browser context / phone).
    - Expected: Phone B asks "Type your full name to become the team leader." without showing or hinting who was picked, and hides the member list. Typing a different name or only the first name is refused with "That name does not match. Check with your team leader.".
    - Result: PASS / FAIL
78. Type the chosen member's full name on Phone B (ignoring case, extra spaces, accents, and punctuation) and submit.
    - Expected: Phone B becomes the active leader page, the "Leader" tag moves to the new leader on the team page, check-in, host page, and CSV export. Phone A shows "You passed leadership to <name>", shows only score, rank, and members, and cannot answer in any game.
    - Result: PASS / FAIL
79. Pass leadership back from Phone B to the original leader on Phone A, then test "Cancel" and the 10-minute expiry limit.
    - Expected: Phone A sees the name form, types their full name, and becomes active leader again while Phone B becomes view-only. Cancelling a pass or waiting 10 minutes ends the pending pass without changing the leader.
    - Result: PASS / FAIL
80. On `/checkin`, tap "Make leader" for a member of that team; also test scanning a team QR on a new phone when no pass is pending (dead/lost phone).
    - Expected: "Make leader" at check-in cancels any pending pass, clears the leadership record, and makes every phone of that team active again. With no pending pass, scanning the QR opens the active leader page immediately as before.
    - Result: PASS / FAIL
81. Check the pass-leadership picker, QR code, and name form at 360px wide.
    - Expected: Everything fits cleanly with no horizontal overflow and all buttons are at least 44px tall.
    - Result: PASS / FAIL

## 22d. Points in this game and still to win (T61)

89. With fake questions, start each game (Unscramble the verse, Emoji Bible Puzzles, Family Feud) and look at the top of the game on `/screen` and on a team phone `/t/<code>`.
    - Expected: Two boxes at the top, "Points in this game" and "Still to win", with the small text "plus speed bonuses" under them. Both show what one team can earn: emoji, the points of all selected questions; Family Feud, the full board of every ready question with its multiplier; the verse, 10. At the start both numbers are the same.
    - Result: PASS / FAIL
90. Play each game step by step and watch the boxes after a question opens, after the time ends, after a partial Family Feud reveal, after the full reveal, and after the last question.
    - Expected: "Still to win" does not change when a question opens or when only some Family Feud answers are revealed. It goes down by the points of the question only after the full reveal, when its points are given. It includes the question on screen until then, and it is 0 at the end of the game. Speed bonuses do not change it.
    - Result: PASS / FAIL
90a. With fake data, let three teams answer an emoji question and a Family Feud question right, and reveal it.
    - Expected: `/screen` shows a small card "Fastest teams" at the top right of the question, with place, team color, name and bonus. It covers nothing, and the emojis and choices do not move. In practice there is no bonus. When no team was right there is no card.
    - Result: PASS / FAIL
90b. Use a fake emoji question with 11 emojis and signs, with spaces between them.
    - Expected: It is one line in the order it was typed, on `/screen` (with and without the side leaderboard) and on a phone of 360 px. Nothing is cut off, and it does not move on the reveal.
    - Result: PASS / FAIL
90c. Open `/screen`, sign in, and run a question to the end. Then reload `/screen` and touch nothing there. Then switch "Timer sound on the big screen" off on `/settings`.
    - Expected: The big screen shows no sound button. It ticks in the last 5 seconds and gives one tone at the end. After the reload, if the browser blocks the sound, the emoji and Family Feud host pages say "The big screen has no sound yet. Click once on the big screen." until somebody clicks there. When it is switched off, the big screen is silent without a reload. Host pages and phones never make a sound.
    - Result: PASS / FAIL
91. Refresh the host page and open a second host device during a game. Then play the practice question.
    - Expected: The two numbers stay the same after the refresh and on the second host device. Practice does not change them.
    - Result: PASS / FAIL
92. During a game, change the question list on `/host/questions` (for example select one more emoji question).
    - Expected: The boxes do not change at once. They follow the new list at the next host step.
    - Result: PASS / FAIL
92c. On `/host/questions`, Family Feud tab, import a question with a "stat" on some answers (fake, for example `"stat": "1064"`), then play it and reveal one answer at a time.
    - Expected: the number appears on `/screen` together with its answer, under it, in grey beside the points. An answer without one shows nothing extra. Phones show it in their own rows after all answers are revealed. A stat of 21 characters, or one that is not text, refuses the file and names the question and the answer.
    - Result: PASS / FAIL
92d. Close a leader's team page. Scan the QR code on the welcome screen of `/screen`, or the one that the small button "Lost page QR code" on `/screen` opens (it never appears by itself on the leaderboard or the side leaderboard) with another phone, and sign in with the leader's full name. Then try a member who is no leader, a first name alone, and 5 wrong names in a row.
    - Expected: The leader is on the team page at once and can answer, and the old phone is signed out. The others read "Only team leaders sign in here...", without a hint whether the name is a guest. After 5 wrong names the page waits 30 seconds. `/checkin` and `/host` show the same QR code in full size with "QR code for lost pages". On the next visit to `/join`, the leader phone goes to its team by itself.
    - Result: PASS / FAIL
93. On a team phone, check what the phone can read (for example with `npm run test:rules`).
    - Expected: The phone can read `games/{gameId}/points`, which holds only the two numbers `inGame` and `stillToWin`. It cannot read the questions, and nothing about a coming question (its points, level or number of answers) is stored there. Phones cannot write the points.
    - Result: PASS / FAIL
94. Between games, show the leaderboard on `/screen`. Then show the longest question with the timer at 1280x720, 1920x1080 and on a 360px wide phone.
    - Expected: The leaderboard view shows the next game that is not finished, for example "Next: Family Feud, up to 840 points", and nothing when every game is finished. The boxes fit with the timer and the longest question, with nothing cut off or scrolling.
    - Result: PASS / FAIL

## 22c. Side leaderboard beside the game on the big screen (T49)

Use made-up questions, answers and team names only.

82. Open `/screen` at 1280x720 and 1920x1080 while each game is open: Emoji Bible Puzzles (6 emojis, 4 long choices, open and revealed), Family Feud (10 answers, open and revealed) and Unscramble the verse.
    - Expected: The game takes about 72% of the width on the left and the side leaderboard takes about 28% on the right. Nothing is cut off, covered or scrolling; the corner logo, timer and offline badge stay clear; side leaderboard text is at least 20px tall at 1280x720. The leaderboard, Welcome, Blank and winners views stay full width, and `?view=screen` pages stay full width without the side panel.
    - Result: PASS / FAIL
83. Check the side leaderboard with 6, 10, 11 and 30 teams.
    - Expected: Teams are sorted by points with ties sharing a rank, matching `/board`. Up to 10 teams fit in one column with no page indicator. With 11 or 30 teams, pages of up to 10 rotate every 8 seconds with "1 of 2" or "1 of 3" at the bottom, without scrolling. A long nickname uses two lines and gets smaller only as far as needed to stay fully readable.
    - Expected: The side table has three columns: team (with its team color square and outline beside the name), this game (header "Emoji", "Feud" or "Verse", matching the game on screen) and Total, with a thin rank in front. All text in the side table is at least 20px tall at 1280x720.
    - Result: PASS / FAIL
84. Watch the side leaderboard during the last 10 seconds of an open Emoji or Family Feud countdown timer when there are more than 10 teams.
    - Expected: The page does not switch during the last 10 seconds of the timer, then resumes normal rotation once the timer ends.
    - Result: PASS / FAIL
85. With 30 teams on page 2, award points to a team (for example +3) while a game is on `/screen`.
    - Expected: Within 1 second the side leaderboard jumps back to page 1, updates the team's score, highlights that team for 2 seconds and shows "+3". With "Reduce motion" enabled, rows change without sliding.
    - Result: PASS / FAIL
86. Hide scores on `/host` while a game is on `/screen`.
    - Expected: The side leaderboard shows "Scores are hidden until the winners are announced" and lists teams in wristband color order with no points in either column (this game and Total), no ranks and no score-based order.
    - Result: PASS / FAIL
88. Check the "this game" and Total columns during each game. With fake data, give teams points from different games: emoji level points and the emoji speed bonus, Family Feud points and the Family Feud speed bonus, verse points (10 for correct, 7 for close, 2 for submitted but wrong, 0 for nothing submitted), early arrival and a manual adjustment. Then undo one entry of the game on screen. Open `/screen` while the emoji game, Family Feud and Unscramble the verse are on screen, one after the other.
    - Expected: The header of the middle column reads "Emoji", "Feud" or "Verse" for the game on screen. The middle column shows only that team's points from that game, including its speed bonus, and Total shows all of the team's points. The undone entry counts in neither column. Early arrival and manual adjustments count only in Total.
    - Result: PASS / FAIL
87. Toggle "Show leaderboard beside the game" off and back on inside the Big screen control on `/host`.
    - Expected: The switch is on by default and updates `/screen` at once; `/board` looks and behaves as before.
    - Result: PASS / FAIL

## 23. Route coverage

Every route in `src/routes.tsx` and the items that test it. When a route is added to `src/routes.tsx`, add it here and give it numbered items above.

| Route | Items |
| ----- | ----- |
| `/` | 1, 2, 5, 26 |
| `/checkin` | 2, 3, 6-11, 62-64, 80 |
| `/score` | 2, 3, 16-19, section 22 (steps 9, 10) |
| `/score/settings` | 2, 18, 30 |
| `/earlybird` | 68 |
| `/host` | 2, 3, 65, 86-87 |
| `/host/ready` | 69 |
| `/host/rehearsal` | 57-59 |
| `/host/verse` | 34-36 |
| `/host/emoji` | 29-33 |
| `/host/questions` | 46-50, 70 |
| `/host/bonus` | Bonus round section |
| `/host/winners` | 51-53, Bonus round section |
| `/winners` | 51-53 |
| `/host/family-feud` | 37-45, 71-75 |
| `/settings` | 2, 3, 26 |
| `/settings/event` | 60-61 |
| `/board` | 2, 5, 20-22 |
| `/screen` | 54-56, 82-87 |
| `/join` | 92d |
| `/t/:code` | 2, 5, 12-15, 29-45, 65-67, 76-81 |
| any unknown address | 2 |

## 10b. Automated full night on the Firebase emulator (T39)

29a. Run `npm run test:night` (needs Java 25 or newer and `npm ci`). It starts the Firebase Realtime Database and Auth emulators with `database.rules.json` and a `demo-` project id, then plays a whole night with the app's own functions and `firebaseDb`: 300 made-up guests checked in by 3 staff clients at once, 30 teams, 30 anonymous leader clients, 5 emoji questions, 3 Family Feud questions (10, 8 and 4 answers), the verse (one packet per team, locked by Game 1) and the winners. It also disconnects 5 leaders in the middle of a question, lets 2 host devices press the same button at the same moment, and sends one answer after the end.
    - Expected: the run finishes in under 5 minutes and ends with "All checks passed": every guest is on one team, no two teams share a name or a code, each team's total equals the points it should have, no team is scored twice, late answers are not stored, and the winners match the totals. After Family Feud it makes 2 teams share place 1 and 3 teams share place 3, plays the bonus round with late answers, and checks that the order inside each tie changes while every total and the score log stay the same. It prints how long check-in, scoring and reveal took. The workflow "Full night" runs the same script on every push to `dev` and on demand; it is not a required check. A bug it finds gets its own issue.
    - Result: PASS / FAIL


## End to end tests (T53, #125)

Run locally with `npm run test:e2e` (needs Java for the Firebase emulators and `npx playwright install chromium`). The tests start the local Auth and Realtime Database emulators with `database.rules.json` and a `demo-` project id. They never use the shared dev or test database. Each test gets its own event id and seeds made-up teams and questions.

| Ticket item | Covered by |
| --- | --- |
| Check-in: a group of 5, a new team, the QR link opens the team page, a second scan | covered by e2e (`tests/e2e/checkin.spec.ts`) |
| Emoji: start, countdown, shown, answers, lock, reveal, points, next question | covered by e2e (`tests/e2e/emoji.spec.ts`) |
| Family Feud: same steps, answers revealed in a mixed order | covered by e2e (`tests/e2e/family-feud.spec.ts`) |
| Unscramble the verse: open, submit with book, chapter and verse, locked and scored when Game 1 starts, points once | covered by e2e (`tests/e2e/verse.spec.ts`) |
| Verse result card on the leader phone at 360x740, light and dark (T125) | covered by e2e (`tests/e2e/verse-result-t125.spec.ts`) |
| Family Feud import keeps the verse word list in both import orders (T128) | covered by e2e (`tests/e2e/feud-import-t128.spec.ts`) |
| Verse result card hides while another game or practice is open and comes back after it (T129) | covered by e2e (`tests/e2e/verse-result-hides-t129.spec.ts`) and unit tests (`src/features/team-page/gameAreaT129.test.tsx`) |
| Play area on the leader phone stands out for all four games and practice, with one game name and waiting cards, at 360x640, light and dark (T131) | covered by e2e (`tests/e2e/play-area-t131.spec.ts`) and unit tests (`src/features/team-page/gameAreaT131.test.tsx`) |
| No spoilers before the reveal | covered by e2e (`tests/e2e/no-spoilers.spec.ts`) |
| Phone offline, back, reload, keeps its answer | covered by e2e (`tests/e2e/offline.spec.ts`) |
| Refused sign-in shows the error, then recovers | covered by e2e (`tests/e2e/refused-sign-in.spec.ts`) |
| Pass leadership | covered by e2e (`tests/e2e/pass-leadership.spec.ts`) |
| Bonus round: a tie after Family Feud, two phones play, the big screen moves, the winners page has the new order | covered by e2e (`tests/e2e/bonus.spec.ts`) |
| Bonus round and practice: "All done!", "Time!" and "Your bonus score" cards at 360x640, light and dark (T130) | covered by e2e (`tests/e2e/bonus-done-t130.spec.ts`) |
| Scores hidden, then winners revealed | covered by e2e (`tests/e2e/winners.spec.ts`) |
| Every page: no browser errors, no sideways scrolling, projector overflow | covered by e2e (`tests/e2e/layout.spec.ts`) |

The other numbered items in this plan stay **by hand** until an end to end test covers them.

## Team nicknames (T47, #112)

Use made-up nicknames only.

1. On a leader page, find the "Team nickname" card. Type a nickname of 2 to 20 characters and tap Save.
   - Expected: a pop-up asks "Save "Lions" as your team name? You can't change it later.". After confirming, the nickname is saved and the text box goes away. The leader cannot change or remove it.
   - Result: PASS / FAIL
2. Try a nickname shorter than 2 or longer than 20 characters, a name that looks like a team name ("Blue", "Blue-2", "Team 7"), and a nickname another team already has (ignoring case, spaces and accents).
   - Expected: each is refused with a clear message. A taken name says "Team name is already taken. Please pick another name."
   - Result: PASS / FAIL
3. On a phone that is view only after passing leadership, open the team page.
   - Expected: that phone cannot set or change the nickname.
   - Result: PASS / FAIL
4. With a nickname saved, look at the leaderboard, the big screen and the winners screen.
   - Expected: the team shows as only its nickname, "Lions", with its team color square beside it. A team without a nickname shows "Blue-7". Saving or removing a nickname updates these screens without a reload.
   - Result: PASS / FAIL
5. Look at check-in, Score, Early arrival and the Host team list.
   - Expected: staff see only the nickname, "Lions" (with "Blue-7" shown as a separate small detail next to the packet number on check-in). Searching on Score and check-in finds the nickname, and also "Blue-7", "blue 7" and "7".
   - Result: PASS / FAIL
6. On `/host`, turn the "Nicknames" switch off, then on.
   - Expected: it is on by default. When off, every page hides nicknames at once and teams look as before.
   - Result: PASS / FAIL
7. On `/host`, tap "Remove nickname" for a team, then "Allow again".
   - Expected: the nickname disappears everywhere, the name is free for another team, and that team cannot set a new nickname until the host taps "Allow again".
   - Result: PASS / FAIL
8. On `/host`, tap Export.
   - Expected: teams.csv has a nickname column.
   - Result: PASS / FAIL
9. Start fresh, and back up and restore the event.
   - Expected: nicknames, nickname blocks and the nickname index are archived and cleared by Start fresh, and are included in backup and restore.
   - Result: PASS / FAIL

## Light and dark mode (T75, T76)

1. Open staff pages (`/host`, `/checkin`) and a leader phone (`/t/<code>`). Tap the sun/moon theme button in the top menu bar, then reload.
   - Expected: pages follow the device preference when no choice is saved, switch immediately between light and dark when toggled, keep the chosen theme after a reload, and always print in light mode.
   - Result: PASS / FAIL
2. Open `/screen`, `/board`, and `/winners` on a device set to dark mode, then switch "Big screen look" between Light and Dark on `/host`.
   - Expected: big-screen routes stay light by default regardless of device theme, switch immediately when the host changes "Big screen look", and keep White, Black, and Yellow team color squares clearly outlined and readable in both themes.
   - Result: PASS / FAIL

## Bonus round (T79 to T83, #208 to #212)

Use made-up questions only. Import at least 20 on `/host/questions`, tab "Bonus round". To make a tie, use `/score` to give two teams the same total for place 1.

1. End Family Feud with two teams tied for one of the top 5 places. Look at `/host`, the phones of the tied teams and the phone of another team.
   - Expected: `/host` shows the Bonus round card with the tied teams and the place. The tied phones say "Your team is tied for a top place!" and never which place, and they show no rank until 1st place is revealed. The other phone says "Bonus round: watch the big screen!". With no tie, none of this appears.
   - Result: PASS / FAIL
2. Correct a score so the tie is gone, then make it again. Then make a tie for 4th place only, and switch "Bonus round places" on `/settings` between Top 5 and Top 3.
   - Expected: the call goes away and comes back by itself. The 4th place tie is called with Top 5 and not with Top 3.
   - Result: PASS / FAIL
3. Tap "Skip", then "Undo skip".
   - Expected: after Skip the teams share the place as before. Undo calls them again.
   - Result: PASS / FAIL
4. Tap "Open bonus round", tap "We're ready" on both phones, then "Start".
   - Expected: the big screen shows the teams and who is ready, a 5 second countdown, then a large 60 second countdown and the live race. It never shows a question, the tied place or a total.
   - Result: PASS / FAIL
5. Answer on both phones, some right and some wrong. Double tap once.
   - Expected: one tap colors the button and brings the next question. A double tap does not answer the next question. The phone never says right or wrong. On the big screen the rows change order, with +3 in green and -1 in red. A score can go below 0.
   - Result: PASS / FAIL
6. Turn one phone offline in the middle of the round, answer 3 questions, and turn it back on. Reload the other phone.
   - Expected: the offline answers count. The reloaded phone goes on at the first question it has not answered.
   - Result: PASS / FAIL
7. Wait for 0:00.
   - Expected: phones say "Time!", the big screen shows "Time!" and keeps the rows for about 5 seconds, then the final order with right and wrong counts, never "1st place". Totals and the score log are the same as before the round.
   - Result: PASS / FAIL
8. On `/host/winners`, tap "Prepare".
   - Expected: the tied teams have separate places in the order of the round, the points are the same, and "tie breaker" is beside them in the table, the reveal and the top 10. `/board`, the big screen and the team pages show the same places.
   - Result: PASS / FAIL
9. Make a tie, do not play or skip the round, and tap "Prepare".
   - Expected: the page asks "Teams are tied. Play the bonus round?" with "Go to the bonus round" and "Share the place".
   - Result: PASS / FAIL
10. Play the round, then change the score of one of the teams.
    - Expected: the winners page says that a score changed after the bonus round, and the places follow the totals.
    - Result: PASS / FAIL
11. On `/host/bonus`, run "Practice round" with any 2 teams.
    - Expected: phones and the big screen say "Practice, no points". After "End practice" everything is as before.
    - Result: PASS / FAIL
12. Look at the phone question at 360x640 and at the race at 1280x720 and 1920x1080, in light and dark.
    - Expected: nothing is cut off and nothing scrolls.
    - Result: PASS / FAIL
13. Start a bonus round and answer every question on one phone before time is up. Turn another phone offline before its last answer, then bring it back online. Wait for the end of the round. Repeat with "Practice round", at 360x640 in light and dark.
    - Expected: after the last answer the phone shows the "All done!" card with a check icon, the time left in large digits and "Your answers are in. Watch the big screen." The time shows only in the card. An unsent answer shows "Sending your last answers. Keep this page open.", which changes by itself when all answers are sent. At 0 the card says "Time!", then "Your bonus score", and the cards keep their size. No right or wrong answers show before the end. Practice keeps the "Practice, no points" label. The cards fit without scrolling, and a screen reader hears each title once, not every second.
    - Result: PASS / FAIL
