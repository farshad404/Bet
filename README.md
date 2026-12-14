# KDB

Betting method tracker with a Winning Eleven 3 modern theme: PS1 game-menu
identity (blue panels, yellow selection, triangle cursor, pixel titles)
with modern spacing, corners and transitions. Live at
https://predict.cdncacheflow.com.

Tabs: Dashboard, Matches, Method Lab, Team Lab, Users. Data is in
admin settings. Points predictions, expert panels and Profit Board were
removed; Rankings/Dashboard use betting profit and settled-only ROI.
User accounts, matches, bets and methods still live in each browser's
localStorage; Team Lab is the first backend-powered section.

## Method Lab

Create methods with market, entry rule, odds range, league, starting
bankroll and stake strategy (flat / % of bankroll / Kelly fraction).
Tag each bet with a method, paper/real mode, model probability, note and
closing odds. The comparison table shows sample, win rate, average odds,
breakeven rate, settled-only ROI, units, profit, max drawdown, losing
streak and current bankroll, plus a bankroll-growth chart and filters
(method, market, league, odds, date, paper/real).

## API fixture import

Matches and Dashboard have **IMPORT FROM API** beside Add Match (also inside
the Add Match modal). The picker lists upcoming fixtures for the next 7 or
14 days, with competition/scope, optional start date, and team search.
Selecting a fixture fills home/away teams, Tehran kickoff, competition,
provider ids/logos/venue, and stores the provider fixture id on the match;
the same fixture is marked **ALREADY ADDED** and duplicate saves are blocked.
Season remains optional and the user still chooses method/bet. ESPN fallback
does not prefill odds, so odds stay manual; when a keyed provider supplies
odds they are prefilled only with a clear provider/bookmaker label. Imported
upcoming matches have **Check result**; applying a finished provider score is
a separate user action and does not auto-settle bets.

## Team Lab

Search and compare two teams across all competitions, league only,
Champions League, Europe, or domestic cup. It shows home/away splits,
attack/defence, form, goals/BTTS/Over/clean sheets, first/second-half
goals, possession/shots when the provider supplies them, style labels and
radar, competition splits, matchup edges, transparent Poisson
probabilities with sample warnings, and saved signals that can create a
Method Lab method. Each team also gets an overall season profile for the
selected scope (plus all competitions when a narrower scope is chosen),
previous 15 matches with per-match provider stats when supplied. Each previous match expands on tap to fetch full match details: venue/city, attendance and referee when supplied, goals/assists, cards, substitutions, lineups/formations/bench, both-team stats, and xG only when API-Football supplies it; unavailable fields are labelled. Finished-match details are cached for seven days. It also has a
freshness panel showing source, last update in Europe/Helsinki, cache age
and next automatic refresh. REFRESH DATA manually bypasses the
schedule/analysis cache with a five-minute cooldown.

Backend: `backend/` is a dependency-free Node service deployed as the
`kdb-team-lab-api` container on the same VPS. Caddy routes same-origin
`/api/team-lab/*` to it. It caches aggressively (catalog 24h, schedules,
analysis and fixture lists 6h, finished-match stats 7d), rate-limits clients and provider calls,
validates ids/scopes, and only calls fixed provider hosts.

Data sources:

- ESPN public endpoints are the no-key fallback for the supported major
  leagues and UEFA competitions. Injuries are not in this fallback; match lineups are shown when ESPN supplies them, and xG is shown as unavailable rather than estimated.
- API-Football is the primary enrichment adapter when
  `API_FOOTBALL_KEY` is set in the server-only `backend/.env`
  (`chmod 600`, never committed). For a single mapped competition it can
  supply fixture import and labelled odds, and it is used for xG only when
  the provider returns expected-goals fixture statistics.
- football-data.org activates with `FOOTBALL_DATA_KEY` in the same server
  env file for mapped-competition fixture import/result checks when
  API-Football is not configured.

To add a free API-Football key later: create the key in your own
API-Football account, put it only in `/root/kdb-api/.env` on the server
as `API_FOOTBALL_KEY=...`, keep the file mode 600, then recreate the
`kdb-team-lab-api` container. Do not send the key in chat or commit it.

## Performance notes

- `bundle.min.css` is built from `style.css`, `auth.css`, `seasons.css`,
  `we3.css` (in that order). After editing any of them run
  `python3 tools/build-css.py` and update the `?v=` hashes in `index.html`.
  Static assets are cached for a year, so bump `?v=` on every change.
- Chart.js is self-hosted at `vendor/chart.umd.min.js` (v4.4.1) and
  lazy-loaded only when Method Lab first opens.
- Roles are admin and regular only. The first account created in a fresh
  browser becomes admin. Seasons start empty; admin creates them.
- Mobile: bottom thumb navigation (5 tabs), 48px+ tap targets,
  single-column forms, sticky modal actions and safe-area padding.
