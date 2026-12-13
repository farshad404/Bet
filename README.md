# KDB

Betting method tracker with a Winning Eleven 3 modern theme: PS1 game-menu
identity (blue panels, yellow selection, triangle cursor, pixel titles)
with modern spacing, corners and transitions. Live at
https://predict.cdncacheflow.com. Static site, data in browser
localStorage only, no backend.

Tabs: Dashboard, Matches, Method Lab, Bet History, Users, Rankings, Data
(admin). Points predictions, expert panels and Profit Board were removed;
Rankings/Dashboard use betting profit and settled-only ROI.

## Method Lab

Create methods with market, entry rule, odds range, league, starting
bankroll and stake strategy (flat / % of bankroll / Kelly fraction).
Tag each bet with a method, paper/real mode, model probability, note and
closing odds. The comparison table shows sample, win rate, average odds,
breakeven rate, settled-only ROI, units, profit, max drawdown, losing
streak and current bankroll, plus a bankroll-growth chart and filters
(method, market, league, odds, date, paper/real).

## Performance notes

- `bundle.min.css` is built from `style.css`, `auth.css`, `seasons.css`,
  `we3.css` (in that order). After editing any of them run
  `python3 tools/build-css.py` and update the `?v=` hashes in `index.html`.
  Static assets are cached for a year, so bump `?v=` on every change.
- Chart.js is self-hosted at `vendor/chart.umd.min.js` (v4.4.1) and
  lazy-loaded only when Method Lab first opens.
- Roles are admin and regular only. The first account created in a fresh
  browser becomes admin. Seasons start empty; admin creates them.
- Mobile: bottom thumb navigation, 48px+ tap targets, single-column
  forms, sticky modal actions and safe-area padding.
