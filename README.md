# KDB

Prediction tracker with a Winning Eleven 3 modern theme: PS1 game-menu
identity (blue panels, yellow selection, triangle cursor, pixel titles)
with modern spacing, corners and transitions. Live at
https://predict.cdncacheflow.com. Static site, data in browser
localStorage only, no backend.

## Performance notes

- `bundle.min.css` is built from the readable sources `style.css`, `auth.css`,
  `seasons.css`, `we3.css` (in that order). After editing any of them run
  `python3 tools/build-css.py` and update the `?v=` hash on the bundle link in
  `index.html` (the script prints it). Same for JS files: bump their `?v=` hash
  in `index.html` when they change, static assets are cached for a year.
- Chart.js is self-hosted at `vendor/chart.umd.min.js` (v4.4.1) and lazy-loaded
  by `app.js` only when the Analytics or Profit Board tab is first opened.
- Theme: Winning Eleven 3 modern identity lives in `we3.css`, loaded last in
  the bundle. Dark is the night menu, light is the day-match variant.
- Roles are admin and regular only. The first account created in a fresh
  browser becomes admin. Expert seasons Ali and Farshad unlock after a user
  submits their own predictions for that match.
