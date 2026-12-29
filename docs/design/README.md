# Redesign: clean and modern, light and dark

The look approved by the owner on Dec 25. Every team, score and question shown is made up.

- [`src/styles/tokens.css`](../../src/styles/tokens.css): every color, radius and shadow, for both themes. `tokens.test.ts` beside it checks the contrast: 4.5:1 or better for text, 3:1 for control borders and the timer bar.
- `*.html`: open in a browser to read exact sizes, spacing and icons (the icons are inline SVG). They are pictures of a screen, not code to paste.
- `*.webp`: the same screens as images.

| Screen | Light | Dark |
|---|---|---|
| Home, 1440px | [image](home-light.webp) | [image](home-dark.webp) |
| Home, phone | [image](home-phone-light.webp) | [image](home-phone-dark.webp) |
| Big screen: leaderboard | [image](leaderboard-light.webp) | [image](leaderboard-dark.webp) |
| Big screen: question | [image](question-light.webp) | [image](question-dark.webp) |
| Team phone | [image](team-phone-light.webp) | [image](team-phone-dark.webp) |

## Rules for every redesign ticket

1. **Looks only.** No change to scoring, timers, game steps, saved data, database paths, routes, or who can see what. Keep every `data-testid`, label, button text and `aria-` attribute, unless the ticket says otherwise.
2. **Tokens only.** No fixed color in feature CSS or TSX. The only exceptions are the team colors, which come from the event settings.
3. **Team colors keep their real color in both themes**, with `--chip-ring` as an outline, so White and Black stay visible.
4. **Same information.** When a sample shows less than the app does today (status text, warnings, bonus labels, offline badge), keep what the app shows and style it. When a sample shows more, leave that out: it is a separate ticket.
5. **Font:** Plus Jakarta Sans, served by the app itself, never from Google's servers. Headings 800, buttons and names 600 to 700, numbers with `font-variant-numeric: tabular-nums`.
6. **Shapes:** white cards with a thin line and a soft shadow. Radius 22px for panels, 18px for cards, 14px for buttons and inputs. Touch targets 44px or more.
7. **Icons:** thin line icons (24px box, 2px stroke, round ends), inline SVG, `aria-hidden` when there is text beside them. No emoji as icons. No icon package.
8. **No building or church photo anywhere.** Backgrounds stay plain.
9. **Church art:** the real logo (`logo-dark` on light, `logo-light` on dark), never cropped or recolored. The Saint Paul icon is on the home page, and his head and shoulders at the right of the big screen bar (#267).
10. **Big screen:** nothing cut off, nothing scrolls at 1280x720 and 1920x1080, with the longest texts and 30 teams.
