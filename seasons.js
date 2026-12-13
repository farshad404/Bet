/* ============================================================
   FOOTBALLIQ — SEASON & PREDICTION ACCESS CONTROL
   ------------------------------------------------------------
   Scope: betting subdomain only (loaded by /index.html,
   AFTER app.js + auth.js). This module is purely ADDITIVE — it
   does not rewrite any existing app.js functionality. Where it
   needs to change behaviour it WRAPS the existing global function.

   It introduces a fixed three-season prediction axis:

       Users   → regular players' own predictions
       Ali     → expert season (admin-managed)
       Farshad → expert season (admin-managed)

   Each season keeps its predictions in the spec'd shape:

       predictions[season][matchId][userId]

   Backward compatibility:
     • The "Users" season is an alias over the existing
       db.predictions store, so all legacy data and existing
       rendering keep working untouched.
     • The expert seasons live in a new db.seasonPredictions field.
     • Submission / lock state lives in a new db.predSubmissions
       field (never mutates the legacy prediction arrays).

   Permission summary enforced here:
     | Action                         | Regular | VIP | Admin |
     | Create preds (Users)           |   ✅    | ✅  |  ✅   |
     | Create preds (Ali/Farshad)     |   ❌    | ❌  |  ✅   |
     | Create matches / seasons       |   ❌    | ✅  |  ✅   |
     | Access Data section            |   ❌    | ❌  |  ✅   |
     | View Ali/Farshad predictions   | unlock  |unlk |always |
   ============================================================ */
(function () {
  'use strict';

  // ----------------------------------------------------------
  // CONSTANTS
  // ----------------------------------------------------------
  var USER_SEASON    = 'Users';
  var EXPERT_SEASONS = ['Ali', 'Farshad'];
  var ALL_SEASONS    = [USER_SEASON].concat(EXPERT_SEASONS);
  // Single canonical owner id under which each expert season stores its picks.
  var EXPERT_OWNER   = '__expert__';
  // Predictions a user must submit for a match before experts unlock.
  var REQUIRED =
    (window.Auth && Auth.REQUIRED_PREDICTIONS) ? Auth.REQUIRED_PREDICTIONS :
    (typeof MAX_PREDS_PER_MATCH !== 'undefined') ? MAX_PREDS_PER_MATCH : 3;

  // ----------------------------------------------------------
  // SMALL HELPERS
  // ----------------------------------------------------------
  function esc(s) {
    return (typeof escHtml === 'function') ? escHtml(s)
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
          return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
  }
  function isAdmin()      { return !!(window.Auth && Auth.isAdmin()); }
  function role()         { return window.Auth ? Auth.role() : null; }
  function currentUid()   { return window.Auth ? Auth.currentUserId() : null; }
  function loggedIn()     { return !window.Auth || !!Auth.current(); }
  function isExpert(season) { return EXPERT_SEASONS.indexOf(season) !== -1; }
  function getMatch(id)   { return (db.matches || []).filter(function (m) { return m.id === id; })[0] || null; }

  // A match is "locked" (kick-off passed / finished) — uses corrected real-world
  // time (Asia/Tehran via the Clock module) when available, else the device clock.
  function realNow() { return (window.Clock && Clock.now) ? Clock.now() : Date.now(); }
  function matchKo(m) {
    if (!m || !m.date) return 0;
    return (window.Clock && Clock.parseMatchDate) ? Clock.parseMatchDate(m.date) : new Date(m.date).getTime();
  }
  function matchStarted(matchId) {
    var m = getMatch(matchId);
    if (!m) return false;
    if (m.status === 'finished') return true;
    return !!(m.date && realNow() > matchKo(m));
  }

  // ----------------------------------------------------------
  // STRUCTURE INIT  (additive — never destroys existing data)
  // ----------------------------------------------------------
  function ensureStore() {
    if (typeof db === 'undefined') return;
    if (!db.predictions)      db.predictions = {};
    if (!db.seasonPredictions) db.seasonPredictions = {};
    if (!db.seasonBets)        db.seasonBets = {};
    EXPERT_SEASONS.forEach(function (s) {
      if (!db.seasonPredictions[s]) db.seasonPredictions[s] = {};
    });
    if (!db.predSubmissions) db.predSubmissions = {};
    ALL_SEASONS.forEach(function (s) {
      if (!db.predSubmissions[s]) db.predSubmissions[s] = {};
    });
  }

  // ----------------------------------------------------------
  // DATA LAYER  →  predictions[season][matchId][userId]
  //   "Users" is aliased onto the legacy db.predictions store so
  //   existing data + rendering stay fully backward compatible.
  // ----------------------------------------------------------
  function seasonRoot(season) {
    ensureStore();
    if (season === USER_SEASON) return db.predictions;
    return db.seasonPredictions[season] || (db.seasonPredictions[season] = {});
  }
  function getPredictions(season, matchId, userId) {
    var root = seasonRoot(season);
    var raw = (root[matchId] || {})[userId];
    return Array.isArray(raw) ? raw : (raw ? [raw] : []);
  }
  function getMatchPredictions(season, matchId) {
    return (seasonRoot(season)[matchId]) || {};
  }
  function setPredictions(season, matchId, userId, arr) {
    var root = seasonRoot(season);
    if (!root[matchId]) root[matchId] = {};
    if (!arr || !arr.length) delete root[matchId][userId];
    else root[matchId][userId] = arr.slice(0, REQUIRED);
    if (typeof save === 'function') save();
  }

  // Unified read-only view in the exact spec shape: predictions[season][matchId][userId]
  function snapshot() {
    ensureStore();
    var out = {};
    out[USER_SEASON] = db.predictions;
    EXPERT_SEASONS.forEach(function (s) { out[s] = db.seasonPredictions[s]; });
    return out;
  }

  // ----------------------------------------------------------
  // BETS DATA LAYER  →  bets[season][matchId][userId]
  //   Additive accessor so bets are independent per season even
  //   when a match is shared. The "Users" season aliases the
  //   legacy db.bets store (full backward compatibility); other
  //   seasons live in db.seasonBets[season]. The existing global
  //   bet-placement flow is left untouched.
  // ----------------------------------------------------------
  function betsRoot(season) {
    ensureStore();
    if (season === USER_SEASON) return (db.bets || (db.bets = {}));
    if (!db.seasonBets) db.seasonBets = {};
    return db.seasonBets[season] || (db.seasonBets[season] = {});
  }
  function getBets(season, matchId, userId) {
    var raw = (betsRoot(season)[matchId] || {})[userId];
    return Array.isArray(raw) ? raw : (raw ? [raw] : []);
  }
  function setBets(season, matchId, userId, arr) {
    var root = betsRoot(season);
    if (!root[matchId]) root[matchId] = {};
    if (!arr || !arr.length) delete root[matchId][userId];
    else root[matchId][userId] = arr;
    if (typeof save === 'function') save();
  }

  // ----------------------------------------------------------
  // SUBMISSION / LOCKING
  // ----------------------------------------------------------
  function submissionRec(season, matchId, userId) {
    ensureStore();
    return ((db.predSubmissions[season] || {})[matchId] || {})[userId] || null;
  }
  function isSubmitted(season, matchId, userId) {
    return !!submissionRec(season, matchId, userId);
  }
  function submittedAt(season, matchId, userId) {
    var r = submissionRec(season, matchId, userId);
    return r ? r.at : null;
  }
  // Mark a user's predictions for a match as submitted → permanently locked.
  function submit(season, matchId, userId) {
    ensureStore();
    if (!getPredictions(season, matchId, userId).length) {
      if (typeof toast === 'function') toast('Add at least one prediction before submitting.', 'warn');
      return false;
    }
    if (!db.predSubmissions[season]) db.predSubmissions[season] = {};
    if (!db.predSubmissions[season][matchId]) db.predSubmissions[season][matchId] = {};
    db.predSubmissions[season][matchId][userId] = { at: new Date().toISOString() };
    if (typeof save === 'function') save();
    return true;
  }
  // Admin-only override to re-open a locked prediction.
  function unlock(season, matchId, userId) {
    if (!isAdmin()) { if (typeof toast === 'function') toast('Only an admin can unlock predictions.', 'warn'); return false; }
    var s = (db.predSubmissions || {})[season];
    if (s && s[matchId] && s[matchId][userId]) {
      delete s[matchId][userId];
      if (typeof save === 'function') save();
      return true;
    }
    return false;
  }

  // A locked prediction can no longer be edited or deleted (admins excepted).
  function isLocked(season, matchId, userId) {
    if (isAdmin()) return false;
    if (matchStarted(matchId)) return true;            // kick-off passed
    return isSubmitted(season, matchId, userId);       // submitted = permanently locked
  }

  // ----------------------------------------------------------
  // PERMISSIONS
  // ----------------------------------------------------------
  // Who may create predictions in a given season? (`season` = prediction key)
  function canCreate(season) {
    if (season === USER_SEASON) return loggedIn();    // Users → everyone signed in
    if (isExpert(season)) return isAdmin();           // Ali / Farshad → admin only
    return canManageSeasonPredictions(season);        // custom → admin or owning VIP
  }
  // Who may edit / delete a specific (season, match, user) prediction set?
  function canEdit(season, matchId, userId) {
    if (isAdmin()) return true;                       // admins manage everything
    if (season === USER_SEASON) {
      if (userId !== currentUid()) return false;      // only your own
      return !isLocked(season, matchId, userId);      // and only before submission/kick-off
    }
    if (isExpert(season)) return false;               // experts are admin-only
    // Custom season: the owning VIP manages everything inside it.
    if (canManageSeasonPredictions(season)) return !isLocked(season, matchId, userId);
    return false;
  }
  function canDelete(season, matchId, userId) { return canEdit(season, matchId, userId); }

  // Match / season creation — admin or VIP only.
  function canCreateMatch()  { return isAdmin() || role() === 'vip'; }
  function canCreateSeason() { return isAdmin() || role() === 'vip'; }
  // Data section — admin only (VIPs excluded unless explicitly granted).
  function canViewData() {
    if (isAdmin()) return true;
    var acc = window.Auth && Auth.current();
    return !!(acc && acc.dataAccess === true);   // optional admin-granted flag
  }

  // ----------------------------------------------------------
  // EXPERT VISIBILITY  (per-match unlock)
  // ----------------------------------------------------------
  // Has the current viewer earned the right to see expert picks for this match?
  // Admins always; everyone else only after submitting their own Users-season
  // predictions for THAT specific match.
  function isExpertUnlocked(matchId) {
    if (isAdmin()) return true;
    if (matchStarted(matchId)) return true;            // nothing to copy once it's underway
    var uid = currentUid();
    if (!uid) return false;
    if (isSubmitted(USER_SEASON, matchId, uid)) return true;
    // Fallback: treat "all required predictions present" as submitted-equivalent
    return getPredictions(USER_SEASON, matchId, uid).length >= REQUIRED;
  }
  function userPredCount(matchId) {
    var uid = currentUid();
    return uid ? getPredictions(USER_SEASON, matchId, uid).length : 0;
  }

  // ==========================================================
  // SEASON ENTITIES  (default + custom, with ownership)
  // ----------------------------------------------------------
  //   The three prediction-track seasons are also seeded as real,
  //   protected season records in db.seasons so they appear in the
  //   season manager and match-assignment UI. Existing match-
  //   collection seasons are left untouched (backward compatible).
  // ==========================================================
  var DEFAULT_SEASONS = [
    { id: 'season-users',   name: 'Users',   predKey: 'Users',   isDefault: true },
    { id: 'season-ali',     name: 'Ali',     predKey: 'Ali',     isDefault: true, expert: true },
    { id: 'season-farshad', name: 'Farshad', predKey: 'Farshad', isDefault: true, expert: true }
  ];

  function ensureDefaultSeasons() {
    if (typeof db === 'undefined') return;
    if (!db.seasons) db.seasons = [];
    var changed = false;
    DEFAULT_SEASONS.forEach(function (def) {
      var existing = db.seasons.filter(function (s) {
        return s.id === def.id || (s.name || '').toLowerCase() === def.name.toLowerCase();
      })[0];
      if (!existing) {
        db.seasons.push({ id: def.id, name: def.name, predKey: def.predKey, isDefault: true, expert: !!def.expert });
        changed = true;
      } else {
        // Promote a matching legacy season to a protected default.
        if (!existing.isDefault) { existing.isDefault = true; changed = true; }
        if (def.expert && !existing.expert) { existing.expert = true; changed = true; }
        if (!existing.predKey) { existing.predKey = def.predKey; changed = true; }
      }
    });
    if (changed && typeof save === 'function') save();
  }

  function getSeason(seasonId) {
    return (db.seasons || []).filter(function (s) { return s.id === seasonId; })[0] || null;
  }
  function isDefaultSeason(seasonId) {
    var s = getSeason(seasonId);
    return !!(s && s.isDefault);
  }
  function seasonOwner(seasonId) {
    var s = getSeason(seasonId);
    return s ? (s.ownerId || null) : null;
  }
  // Prediction-store key for a season record (defaults use their name key).
  function predKeyOf(seasonId) {
    var s = getSeason(seasonId);
    if (s && s.predKey) return s.predKey;
    return seasonId;
  }

  // —— SEASON-LEVEL PERMISSIONS ——
  function canCreateSeason() { return isAdmin() || role() === 'vip'; }
  // Admins manage every season; a VIP manages only the seasons they created.
  function canManageSeason(seasonId) {
    if (isAdmin()) return true;
    if (role() === 'vip') {
      if (isDefaultSeason(seasonId)) return false;     // defaults are admin territory
      return seasonOwner(seasonId) === currentUid();    // only their own
    }
    return false;
  }
  function canEditSeason(seasonId) { return canManageSeason(seasonId); }
  // Default seasons are protected — they cannot be deleted accidentally.
  function canDeleteSeason(seasonId) {
    if (isDefaultSeason(seasonId)) return false;
    return canManageSeason(seasonId);
  }
  // Who may add matches to a given season?
  function canAddMatchToSeason(seasonId) {
    if (isAdmin()) return true;
    if (role() === 'vip') {
      if (seasonId === 'season-users') return true;     // VIPs may feed the Users track
      return canManageSeason(seasonId);
    }
    return false;
  }
  // Manage predictions inside a season (beyond the Users/expert tracks).
  function canManageSeasonPredictions(seasonId) { return canManageSeason(seasonId); }

  // May the current user edit / set results / odds / delete this match?
  // Admins always; VIPs for matches they created or that belong to a season
  // they own. Regular users never.
  function canManageMatch(m) {
    if (isAdmin()) return true;
    if (role() !== 'vip' || !m) return false;
    if (m.createdBy && m.createdBy === currentUid()) return true;
    return getMatchSeasons(m).some(function (sid) { return seasonOwner(sid) === currentUid(); });
  }

  // —— MULTI-SEASON MATCH ASSIGNMENT ——
  function getMatchSeasons(m) {
    if (!m) return [];
    if (Array.isArray(m.seasonIds) && m.seasonIds.length) return m.seasonIds.slice();
    return m.seasonId ? [m.seasonId] : [];
  }
  function allSeasonIds() { return (db.seasons || []).map(function (s) { return s.id; }); }

  // —— GLOBAL MATCH DISTRIBUTION + seasonMatches[seasonId] = [matchIds] index ——
  //   matches[matchId] stays the single shared record in db.matches, so result /
  //   status / kickoff / odds edits propagate to every season automatically.
  function ensureSeasonMatchesIndex() {
    if (typeof db === 'undefined') return;
    if (!db.seasonMatches) db.seasonMatches = {};
    rebuildSeasonMatches();
  }
  // Rebuild the membership index from each match's seasons (idempotent).
  function rebuildSeasonMatches() {
    var idx = {};
    (db.seasons || []).forEach(function (s) { idx[s.id] = []; });
    (db.matches || []).forEach(function (m) {
      getMatchSeasons(m).forEach(function (sid) {
        if (!idx[sid]) idx[sid] = [];
        if (idx[sid].indexOf(m.id) === -1) idx[sid].push(m.id);
      });
    });
    db.seasonMatches = idx;
  }
  function getSeasonMatchIds(seasonId) {
    ensureSeasonMatchesIndex();
    return (db.seasonMatches[seasonId] || []).slice();
  }
  function isGlobalMatch(matchId) {
    var m = getMatch(matchId);
    return !!(m && m.global);
  }
  // Assign a match to a set of seasons (replaces membership) + refresh index.
  function setMatchSeasons(matchId, seasonIds) {
    var m = getMatch(matchId);
    if (!m) return;
    var ids = (seasonIds || []).slice();
    if (m.seasonId && ids.indexOf(m.seasonId) === -1) ids.unshift(m.seasonId);
    m.seasonIds = ids;
    rebuildSeasonMatches();
  }
  // Mark a match global → member of every current season, and flagged so future
  // custom seasons pick it up automatically (see the addSeason wrap).
  // Insertion is validated, de-duplicated and atomic, with debug logging.
  function makeMatchGlobal(matchId) {
    var m = getMatch(matchId);
    if (!m) { console.error('[GlobalMatch] insertion failed — match not found:', matchId); return false; }

    // Validate season existence; auto-create the protected defaults if missing.
    ensureDefaultSeasons();
    var seasonIds = allSeasonIds().filter(function (sid) { return !!getSeason(sid); });
    if (!seasonIds.length) { console.error('[GlobalMatch] insertion failed — no seasons exist'); return false; }

    m.global = true;
    // Atomic, de-duplicated membership: the match belongs to every season exactly once.
    var unique = [];
    seasonIds.forEach(function (sid) { if (unique.indexOf(sid) === -1) unique.push(sid); });
    m.seasonIds = unique;
    console.log('[GlobalMatch] Match created:', m.id, '(' + (m.homeTeam || '?') + ' vs ' + (m.awayTeam || '?') + ')');

    // Insert matchId into every seasonMatches[seasonId] (deduped).
    rebuildSeasonMatches();
    console.log('[GlobalMatch] Seasons updated:', unique.join(', '));

    // Verify the match now appears in every season.
    var missing = unique.filter(function (sid) {
      return (db.seasonMatches[sid] || []).indexOf(m.id) === -1;
    });
    if (missing.length) {
      console.error('[GlobalMatch] synchronization error — match missing from seasons:', missing.join(', '));
      return false;
    }
    console.log('[GlobalMatch] Synchronization successful — ' + m.id + ' in ' + unique.length + ' seasons');
    return true;
  }
  // When a new season is created, every global match joins it automatically.
  function attachGlobalMatchesToSeason(seasonId) {
    var changed = false;
    (db.matches || []).forEach(function (m) {
      if (m.global) {
        var ids = getMatchSeasons(m);
        if (ids.indexOf(seasonId) === -1) { ids.push(seasonId); m.seasonIds = ids; changed = true; }
      }
    });
    rebuildSeasonMatches();
    if (changed && typeof save === 'function') save();
  }
  // Seasons the current user is allowed to assign a match to.
  function assignableSeasons() {
    return (db.seasons || []).filter(function (s) { return canAddMatchToSeason(s.id); });
  }

  // ==========================================================
  // RENDERING — EXPERT PREDICTIONS PANEL (predictions page)
  // ==========================================================
  function lockBadgeHtml(season, matchId, userId) {
    if (!isSubmitted(season, matchId, userId)) return '';
    var at = submittedAt(season, matchId, userId);
    var when = at ? new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    return '<span class="pred-locked-badge" title="Submitted ' + esc(when) + '">' +
             '🔒 Prediction Locked' +
             (when ? '<span class="pred-locked-time">' + esc(when) + '</span>' : '') +
           '</span>';
  }

  function picksInline(season, matchId, m) {
    var preds = getMatchPredictions(season, matchId);
    var owners = Object.keys(preds);
    if (!owners.length) return '<span class="se-empty">No predictions yet</span>';
    var actual = (m && m.status === 'finished' && typeof getActualOutcome === 'function') ? getActualOutcome(m) : null;
    var html = '';
    owners.forEach(function (uid) {
      var arr = getPredictions(season, matchId, uid);
      arr.forEach(function (p, i) {
        var label = (typeof mpSlotLabel === 'function') ? mpSlotLabel(p) : (p.outcome || '');
        var cls = 'se-pick';
        if (actual !== null && typeof mpEvalPred === 'function') {
          cls += mpEvalPred(p, m) ? ' se-pick-correct' : ' se-pick-wrong';
        }
        html += '<span class="' + cls + '">' + esc(label) + '</span>';
      });
    });
    return html || '<span class="se-empty">No predictions yet</span>';
  }

  function expertCardHtml(season, matchId, m, unlocked) {
    var icon = season === 'Ali' ? '🎯' : '🧠';
    var inner;
    if (unlocked) {
      inner = '<div class="se-card-picks">' + picksInline(season, matchId, m) + '</div>';
    } else {
      inner = '<div class="se-card-picks se-blur">' +
                '<span class="se-pick">? ? ?</span><span class="se-pick">? ?</span>' +
              '</div>';
    }
    var adminTools = isAdmin()
      ? '<button class="se-edit-btn" onclick="SeasonAccess.openExpertEditor(\'' + season + '\',\'' + matchId + '\')">✏️ Edit</button>'
      : '';
    return '<div class="se-card ' + (unlocked ? 'se-card-revealed' : 'se-card-locked') + '" data-season="' + season + '">' +
             '<div class="se-card-head"><span class="se-card-name">' + icon + ' ' + esc(season) + '</span>' + adminTools + '</div>' +
             (unlocked ? '' : '<div class="se-lock-overlay">🔒</div>') +
             inner +
           '</div>';
  }

  function matchRowHtml(m) {
    var unlocked = isExpertUnlocked(m.id);
    var uid = currentUid();
    var date = m.date ? new Date(matchKo(m)).toLocaleDateString('en-GB', { timeZone: 'Asia/Tehran', day: 'numeric', month: 'short' }) : '—';
    var statusChip = m.status === 'finished'
      ? '<span class="stat-chip chip-green">✓ ' + m.homeScore + '-' + m.awayScore + '</span>'
      : '<span class="stat-chip chip-blue">Upcoming</span>';

    // Current user's submit / lock state (Users season) — skip for admins (no player profile).
    var selfBar = '';
    if (!isAdmin() && uid) {
      var locked = isSubmitted(USER_SEASON, m.id, uid) || matchStarted(m.id);
      var cnt = userPredCount(m.id);
      if (isSubmitted(USER_SEASON, m.id, uid)) {
        selfBar = '<div class="se-self se-self-locked">' + lockBadgeHtml(USER_SEASON, m.id, uid) + '</div>';
      } else if (matchStarted(m.id)) {
        selfBar = '<div class="se-self">⏱️ Kick-off passed — predictions closed</div>';
      } else if (cnt > 0) {
        selfBar = '<div class="se-self">' +
            '<span class="se-self-count">' + cnt + '/' + REQUIRED + ' predictions</span>' +
            '<button class="se-submit-btn" onclick="SeasonAccess.submitMine(\'' + m.id + '\')">🔒 Submit &amp; Lock</button>' +
          '</div>';
      } else {
        selfBar = '<div class="se-self se-self-hint">Add your predictions for this match to unlock expert picks.</div>';
      }
    }

    var experts = EXPERT_SEASONS.map(function (s) { return expertCardHtml(s, m.id, m, unlocked); }).join('');

    var lockedNote = (!unlocked && !isAdmin())
      ? '<div class="se-unlock-msg">Submit your prediction to unlock expert insights.</div>'
      : '';

    return '<div class="se-match' + (unlocked ? ' se-match-unlocked' : '') + '">' +
             '<div class="se-match-head">' +
               '<div class="se-match-teams">' + (m.homeEmoji || '🟢') + ' <strong>' + esc(m.homeTeam) + '</strong> vs <strong>' + esc(m.awayTeam) + '</strong> ' + (m.awayEmoji || '🔵') + '</div>' +
               '<div class="se-match-meta">' + esc(date) + ' · ' + statusChip + '</div>' +
             '</div>' +
             selfBar +
             '<div class="se-experts">' + experts + '</div>' +
             lockedNote +
           '</div>';
  }

  function renderExpertPanel() {
    var wrap = document.getElementById('expertPredPanel');
    if (!wrap) return;
    ensureStore();
    var matches = (db.matches || []).slice().sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
    // Honour the predictions-page season filter if it's set to a match-collection season.
    var sf = (document.getElementById('predSeasonFilter') || {}).value;
    if (sf) matches = matches.filter(function (m) { return m.seasonId === sf; });

    if (!matches.length) { wrap.innerHTML = ''; return; }

    var header = '<div class="se-panel-head">' +
        '<div class="se-panel-title">🔮 Expert Predictions — Ali &amp; Farshad</div>' +
        '<div class="se-panel-sub">' +
          (isAdmin()
            ? 'Admin view — manage expert picks for every match.'
            : 'Submit your own predictions for a match to reveal the experts’ picks for it.') +
        '</div>' +
      '</div>';

    wrap.innerHTML = header + '<div class="se-match-list">' + matches.map(matchRowHtml).join('') + '</div>';
  }

  // ----------------------------------------------------------
  // PUBLIC ACTIONS used by inline handlers
  // ----------------------------------------------------------
  function submitMine(matchId) {
    var uid = currentUid();
    if (!uid) { if (typeof toast === 'function') toast('Your account is not linked to a player profile.', 'error'); return; }
    if (matchStarted(matchId)) { if (typeof toast === 'function') toast('Match has started — predictions are locked.', 'warn'); return; }
    if (typeof confirm2 === 'function') {
      confirm2('🔒', 'Submit & Lock Predictions',
        'Once submitted your predictions for this match are permanently locked and cannot be edited. Continue?',
        function () {
          if (submit(USER_SEASON, matchId, uid)) {
            if (typeof toast === 'function') toast('Predictions submitted & locked ✓ Expert picks unlocked.', 'success');
            refreshPredictionsPage();
          }
        });
    } else if (submit(USER_SEASON, matchId, uid)) {
      refreshPredictionsPage();
    }
  }

  function refreshPredictionsPage() {
    if (typeof getCurrentPage === 'function' && getCurrentPage() === 'predictions') {
      if (typeof renderPredictionTable === 'function') renderPredictionTable();
    }
  }

  // ==========================================================
  // ADMIN EXPERT EDITOR  (self-contained modal)
  // ==========================================================
  var _edSeason = null, _edMatch = null, _edSlots = [];

  function ensureEditorModal() {
    if (document.getElementById('seasonExpertModal')) return;
    var div = document.createElement('div');
    div.className = 'modal-overlay';
    div.id = 'seasonExpertModal';
    div.innerHTML =
      '<div class="modal" style="max-width:520px">' +
        '<div class="modal-header">' +
          '<div class="modal-title" id="seExpertTitle">EXPERT PREDICTION</div>' +
          '<button class="modal-close" onclick="closeModal(\'seasonExpertModal\')">✕</button>' +
        '</div>' +
        '<div class="modal-body" id="seExpertBody"></div>' +
        '<div class="modal-footer">' +
          '<button class="btn btn-secondary" onclick="closeModal(\'seasonExpertModal\')">Cancel</button>' +
          '<button class="btn btn-primary" onclick="SeasonAccess.saveExpert()">Save Predictions</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(div);
  }

  function openExpertEditor(season, matchId) {
    if (!isAdmin()) { if (typeof toast === 'function') toast('Only admins can manage expert predictions.', 'warn'); return; }
    if (!isExpert(season)) return;
    var m = getMatch(matchId);
    if (!m) return;
    ensureEditorModal();
    _edSeason = season; _edMatch = matchId;
    var existing = getPredictions(season, matchId, EXPERT_OWNER);
    _edSlots = existing.length ? JSON.parse(JSON.stringify(existing)) : [{ type: 'result' }];
    var t = document.getElementById('seExpertTitle');
    if (t) t.textContent = season.toUpperCase() + ' — ' + (m.homeTeam + ' vs ' + m.awayTeam).toUpperCase();
    renderEditor(m);
    if (typeof openModal === 'function') openModal('seasonExpertModal');
  }

  function renderEditor(m) {
    var body = document.getElementById('seExpertBody');
    if (!body) return;
    var html = _edSlots.map(function (sl, i) { return editorSlotHtml(i, sl, m); }).join('');
    var canAdd = _edSlots.length < REQUIRED;
    body.innerHTML =
      '<div class="se-ed-hint">Up to ' + REQUIRED + ' predictions for this expert.</div>' +
      '<div id="seEdSlots">' + html + '</div>' +
      (canAdd ? '<button class="mpm-add-slot" onclick="SeasonAccess.edAddSlot()">+ Add Prediction</button>' : '');
  }

  function editorSlotHtml(idx, sl, m) {
    var type = sl.type || 'result';
    var types = [['result', 'Result'], ['exact', 'Score'], ['btts', 'BTTS'], ['goals', 'O/U']];
    var tabs = types.map(function (t) {
      return '<button class="mpm-type-btn ' + (type === t[0] ? 'active' : '') + '" ' +
        'onclick="SeasonAccess.edSwitch(' + idx + ',\'' + t[0] + '\')">' + t[1] + '</button>';
    }).join('');

    var inputs = '';
    if (type === 'result') {
      var sel = sl.outcome || '';
      inputs = '<div class="mpm-outcome-btns">' +
        [['home', '🏠 ' + esc(m.homeTeam)], ['draw', '🤝 Draw'], ['away', '✈️ ' + esc(m.awayTeam)]].map(function (o) {
          return '<button class="mpm-ob ' + (sel === o[0] ? 'sel-' + o[0] : '') + '" onclick="SeasonAccess.edSet(' + idx + ',\'outcome\',\'' + o[0] + '\')">' + o[1] + '</button>';
        }).join('') + '</div>';
    } else if (type === 'exact') {
      inputs = '<div class="mpm-score-row">' +
        '<input class="mpm-score-in" type="number" min="0" max="20" value="' + (sl.homeGoals == null ? 0 : sl.homeGoals) + '" oninput="SeasonAccess.edScore(' + idx + ',\'homeGoals\',this.value)">' +
        '<span class="mpm-dash">–</span>' +
        '<input class="mpm-score-in" type="number" min="0" max="20" value="' + (sl.awayGoals == null ? 0 : sl.awayGoals) + '" oninput="SeasonAccess.edScore(' + idx + ',\'awayGoals\',this.value)"></div>';
    } else if (type === 'btts') {
      var bv = sl.value || '';
      inputs = '<div class="mpm-outcome-btns">' +
        '<button class="mpm-ob ' + (bv === 'yes' ? 'sel-yes' : '') + '" onclick="SeasonAccess.edSet(' + idx + ',\'value\',\'yes\')">✅ Yes</button>' +
        '<button class="mpm-ob ' + (bv === 'no' ? 'sel-no' : '') + '" onclick="SeasonAccess.edSet(' + idx + ',\'value\',\'no\')">❌ No</button></div>';
    } else if (type === 'goals') {
      var gv = sl.value || '', gl = sl.goalLine || 2.5;
      inputs = '<div class="mpm-outcome-btns">' +
        '<button class="mpm-ob ' + (gv === 'over' ? 'sel-over' : '') + '" onclick="SeasonAccess.edSet(' + idx + ',\'value\',\'over\')">📈 Over ' + gl + '</button>' +
        '<button class="mpm-ob ' + (gv === 'under' ? 'sel-under' : '') + '" onclick="SeasonAccess.edSet(' + idx + ',\'value\',\'under\')">📉 Under ' + gl + '</button></div>' +
        '<select class="form-control" style="width:auto;margin-top:6px;font-size:12px" onchange="SeasonAccess.edGL(' + idx + ',this.value)">' +
        [0.5, 1.5, 2.5, 3.5, 4.5].map(function (g) { return '<option value="' + g + '" ' + (g === gl ? 'selected' : '') + '>' + g + ' Goals</option>'; }).join('') +
        '</select>';
    }

    return '<div class="mpm-slot">' +
        '<div class="mpm-slot-header">' +
          '<span class="mpm-slot-label">Prediction #' + (idx + 1) + '</span>' +
          '<div style="display:flex;align-items:center;gap:6px">' +
            '<div class="mpm-slot-type-tabs">' + tabs + '</div>' +
            '<button class="mpm-del-slot" onclick="SeasonAccess.edRemove(' + idx + ')" title="Delete">✕</button>' +
          '</div>' +
        '</div>' +
        '<div class="mpm-slot-inputs">' + inputs + '</div>' +
      '</div>';
  }

  function edReRender() { var m = getMatch(_edMatch); if (m) renderEditor(m); }
  function edSwitch(idx, type) { _edSlots[idx] = { type: type, goalLine: _edSlots[idx] && _edSlots[idx].goalLine || 2.5 }; edReRender(); }
  function edSet(idx, key, val) { if (_edSlots[idx]) { _edSlots[idx][key] = val; edReRender(); } }
  function edScore(idx, key, val) { if (_edSlots[idx]) _edSlots[idx][key] = parseInt(val) || 0; }
  function edGL(idx, val) { if (_edSlots[idx]) { _edSlots[idx].goalLine = parseFloat(val); edReRender(); } }
  function edAddSlot() { if (_edSlots.length < REQUIRED) { _edSlots.push({ type: 'result' }); edReRender(); } }
  function edRemove(idx) { _edSlots.splice(idx, 1); if (!_edSlots.length) _edSlots.push({ type: 'result' }); edReRender(); }

  function saveExpert() {
    if (!isAdmin() || !_edSeason || !_edMatch) return;
    var clean = _edSlots.filter(function (sl) {
      var t = sl.type || 'result';
      if (t === 'result') return !!sl.outcome;
      if (t === 'exact')  return sl.homeGoals != null && sl.awayGoals != null;
      return !!sl.value;
    }).map(function (sl, i) {
      sl.id = 'ex' + i + '_' + Date.now();
      sl.savedAt = new Date().toISOString();
      return sl;
    });
    setPredictions(_edSeason, _edMatch, EXPERT_OWNER, clean);
    if (typeof closeModal === 'function') closeModal('seasonExpertModal');
    if (typeof toast === 'function') toast(_edSeason + ' predictions saved ✓', 'success');
    renderExpertPanel();
  }

  // ==========================================================
  // SEASON MANAGER  (admin: all seasons · VIP: their own)
  //   Lives outside the admin-only Data section so VIPs can
  //   manage the seasons they create.
  // ==========================================================
  function ensureSeasonManagerModal() {
    if (document.getElementById('seasonManagerModal')) return;
    var div = document.createElement('div');
    div.className = 'modal-overlay';
    div.id = 'seasonManagerModal';
    div.innerHTML =
      '<div class="modal" style="max-width:560px">' +
        '<div class="modal-header">' +
          '<div class="modal-title">MANAGE SEASONS</div>' +
          '<button class="modal-close" onclick="closeModal(\'seasonManagerModal\')">✕</button>' +
        '</div>' +
        '<div class="modal-body" id="seasonManagerBody"></div>' +
        '<div class="modal-footer">' +
          '<button class="btn btn-secondary" onclick="closeModal(\'seasonManagerModal\')">Close</button>' +
          '<button class="btn btn-primary creator-only" onclick="closeModal(\'seasonManagerModal\');openModal(\'addSeasonModal\')">+ New Season</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(div);
  }

  function renderSeasonManager() {
    var body = document.getElementById('seasonManagerBody');
    if (!body) return;
    var rows = (db.seasons || []).map(function (s) {
      var cnt = (db.matches || []).filter(function (m) { return getMatchSeasons(m).indexOf(s.id) !== -1; }).length;
      var tags = (s.isDefault ? '<span class="se-tag se-tag-default">Default</span>' : '') +
                 (s.expert ? '<span class="se-tag se-tag-expert">Expert</span>' : '') +
                 (s.ownerId ? '<span class="se-tag">VIP-owned</span>' : '');
      var canEd = canEditSeason(s.id);
      var canDel = canDeleteSeason(s.id);
      var actions =
        (canEd ? '<button class="btn btn-sm btn-secondary" onclick="SeasonAccess.renameSeason(\'' + s.id + '\')">Rename</button>' : '') +
        (canDel ? '<button class="btn btn-sm btn-danger" onclick="SeasonAccess.removeSeason(\'' + s.id + '\')">Delete</button>'
                : '<span class="se-protected" title="' + (isDefaultSeason(s.id) ? 'Protected default season' : 'Not your season') + '">🔒</span>');
      return '<tr>' +
          '<td><strong>' + esc(s.name) + '</strong> ' + tags + '</td>' +
          '<td>' + cnt + '</td>' +
          '<td><div class="flex gap-8">' + (actions || '<span class="se-empty">—</span>') + '</div></td>' +
        '</tr>';
    }).join('');
    body.innerHTML =
      '<div class="se-ed-hint">' +
        (isAdmin() ? 'Admin — manage every season. Default seasons (Users, Ali, Farshad) are protected.'
                   : 'You can manage the seasons you create. Default & others are read-only.') +
      '</div>' +
      '<div class="table-wrap"><table>' +
        '<thead><tr><th>Season</th><th>Matches</th><th>Actions</th></tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>';
  }

  function openSeasonManager() {
    if (!isAdmin() && role() !== 'vip') {
      if (typeof toast === 'function') toast('Only Admins and VIPs can manage seasons.', 'warn');
      return;
    }
    ensureDefaultSeasons();
    ensureSeasonManagerModal();
    renderSeasonManager();
    if (typeof openModal === 'function') openModal('seasonManagerModal');
  }

  function renameSeason(seasonId) {
    if (!canEditSeason(seasonId)) { if (typeof toast === 'function') toast('You cannot edit this season.', 'warn'); return; }
    var s = getSeason(seasonId);
    if (!s) return;
    var name = window.prompt('Rename season', s.name);
    if (name == null) return;
    name = String(name).trim();
    if (!name) { if (typeof toast === 'function') toast('Season name cannot be empty.', 'warn'); return; }
    s.name = name;
    if (typeof save === 'function') save();
    if (typeof toast === 'function') toast('Season renamed ✓', 'success');
    refreshSeasonUI();
    renderSeasonManager();
  }

  function removeSeason(seasonId) {
    if (!canDeleteSeason(seasonId)) {
      if (typeof toast === 'function') {
        toast(isDefaultSeason(seasonId) ? 'Default seasons are protected and cannot be deleted.'
                                        : 'You can only delete seasons you created.', 'warn');
      }
      return;
    }
    // Delegate to the app's own deleteSeason (handles confirm + current-season fixup),
    // then refresh our manager view.
    if (typeof window.deleteSeason === 'function') {
      window.deleteSeason(seasonId);
      setTimeout(function () { if (document.getElementById('seasonManagerModal')) renderSeasonManager(); }, 0);
    }
  }

  function refreshSeasonUI() {
    if (typeof populateSeasonSelects === 'function') populateSeasonSelects();
    if (typeof renderSeasonBadges === 'function') renderSeasonBadges();
  }

  // ==========================================================
  // MULTI-SEASON MATCH ASSIGNMENT  (inject into the match modal)
  // ==========================================================
  function ensureMatchSeasonChecklist() {
    if (document.getElementById('matchSeasonsMultiWrap')) return;
    var single = document.getElementById('matchSeason');
    if (!single) return;
    var grp = single.closest ? single.closest('.form-group') : single.parentNode;
    if (!grp || !grp.parentNode) return;
    var wrap = document.createElement('div');
    wrap.className = 'form-group';
    wrap.id = 'matchSeasonsMultiWrap';
    wrap.innerHTML =
      '<label class="form-label">Also assign to seasons <span style="font-size:11px;color:var(--text-muted);font-weight:400">(one or more)</span></label>' +
      '<div class="se-season-checks" id="matchSeasonsMulti"></div>';
    grp.parentNode.insertBefore(wrap, grp.nextSibling);
  }

  function buildMatchSeasonChecklist() {
    ensureMatchSeasonChecklist();
    var box = document.getElementById('matchSeasonsMulti');
    if (!box) return;
    var editId = (document.getElementById('editMatchId') || {}).value || '';
    var m = editId ? getMatch(editId) : null;
    var current = m ? getMatchSeasons(m) : [];
    // Sync the "all seasons" checkbox with the match being edited.
    var allBox = document.getElementById('matchAllSeasons');
    if (allBox) allBox.checked = !!(m && m.global);
    var seasons = assignableSeasons();
    if (!seasons.length) { box.innerHTML = '<span class="se-empty">No assignable seasons.</span>'; return; }
    box.innerHTML = seasons.map(function (s) {
      var checked = current.indexOf(s.id) !== -1 ? 'checked' : '';
      return '<label class="se-check"><input type="checkbox" value="' + s.id + '" ' + checked + '> ' + esc(s.name) +
             (s.expert ? ' <span class="se-tag se-tag-expert">Expert</span>' : '') + '</label>';
    }).join('');
    onToggleAllSeasons();   // reflect enabled/disabled state of the checklist
  }

  // When "Add to all seasons" is ticked, the manual season checklist is redundant
  // — disable it so the intent is unambiguous.
  function onToggleAllSeasons() {
    var allBox = document.getElementById('matchAllSeasons');
    var wrap = document.getElementById('matchSeasonsMultiWrap');
    if (!wrap) return;
    var on = !!(allBox && allBox.checked);
    wrap.style.opacity = on ? '0.45' : '';
    wrap.style.pointerEvents = on ? 'none' : '';
  }

  function readCheckedSeasons() {
    var box = document.getElementById('matchSeasonsMulti');
    if (!box) return null;
    var ids = [];
    box.querySelectorAll('input[type="checkbox"]:checked').forEach(function (cb) { ids.push(cb.value); });
    return ids;
  }

  // ==========================================================
  // MATCH TIME UI  (countdown · live · finished · lock badge)
  // ==========================================================
  function phaseOf(m) {
    if (window.Clock && Clock.matchPhase) return Clock.matchPhase(m);
    // device-clock fallback
    if (!m) return { phase: 'pre', ms: 0, text: '' };
    if (m.status === 'finished') return { phase: 'finished', ms: 0, text: 'Finished' };
    var ko = matchKo(m);
    if (!ko) return { phase: 'pre', ms: 0, text: '' };
    var diff = ko - realNow();
    return diff <= 0 ? { phase: 'live', ms: diff, text: 'LIVE' } : { phase: 'pre', ms: diff, text: '' };
  }

  function timeBlockHtml(m) {
    var p = phaseOf(m);
    var koTehran = (window.Clock && Clock.tehran && m.date) ? Clock.tehran(m.date) : '';
    if (p.phase === 'finished') {
      return '<div class="se-mt-bar"><span class="se-mt se-mt-finished">✓ Finished</span></div>';
    }
    if (p.phase === 'live') {
      return '<div class="se-mt-bar" data-se-kickoff="' + esc(m.date || '') + '">' +
               '<span class="se-mt se-mt-live"><span class="se-live-dot"></span>LIVE</span>' +
               '<span class="se-mt-lock">🔒 Locked</span>' +
             '</div>';
    }
    // pre-match countdown
    return '<div class="se-mt-bar" data-se-kickoff="' + esc(m.date || '') + '">' +
             '<span class="se-mt se-mt-pre">⏱ <span class="se-cd">' + esc(p.text || '—') + '</span></span>' +
             (koTehran ? '<span class="se-mt-time">KO ' + esc(koTehran) + '</span>' : '') +
           '</div>';
  }

  // Insert the time bar just before the match body (stable anchor in every card).
  function injectMatchTimeUI(html, m) {
    if (!m || typeof html !== 'string') return html;
    var block = timeBlockHtml(m);
    var anchor = '<div class="match-body">';
    var i = html.indexOf(anchor);
    if (i === -1) return html + block;
    return html.slice(0, i) + block + html.slice(i);
  }

  // One shared 1s ticker keeps every visible countdown live and flips cards to
  // LIVE/locked the instant real-world kickoff is reached.
  var _tickerStarted = false;
  function startCountdownTicker() {
    if (_tickerStarted) return;
    _tickerStarted = true;
    setInterval(function () {
      var bars = document.querySelectorAll('.se-mt-bar[data-se-kickoff]');
      if (!bars.length) return;
      var nowMs = realNow();
      bars.forEach(function (bar) {
        var ko = new Date(bar.getAttribute('data-se-kickoff')).getTime();
        if (!ko) return;
        var diff = ko - nowMs;
        var cd = bar.querySelector('.se-cd');
        if (diff <= 0) {
          // Reached kickoff → show LIVE + lock if not already.
          if (!bar.querySelector('.se-mt-live')) {
            bar.innerHTML = '<span class="se-mt se-mt-live"><span class="se-live-dot"></span>LIVE</span>' +
                            '<span class="se-mt-lock">🔒 Locked</span>';
          }
        } else if (cd && window.Clock && Clock.countdownText) {
          cd.textContent = Clock.countdownText(diff);
        }
      });
    }, 1000);
  }

  // ==========================================================
  // WRAPPING EXISTING GLOBALS  (no rewrites — guard + delegate)
  // ==========================================================
  function wrapGlobals() {
    // 1) Data-section access control on navigation.
    if (typeof window.showPage === 'function' && !window.showPage.__seWrapped) {
      var _showPage = window.showPage;
      window.showPage = function (name) {
        if (name === 'data' && !canViewData()) {
          if (typeof toast === 'function') toast('Access Denied — the Data section is admin-only.', 'error');
          return _showPage('dashboard');
        }
        var r = _showPage.apply(this, arguments);
        if (name === 'predictions') renderExpertPanel();
        return r;
      };
      window.showPage.__seWrapped = true;
    }

    // 2) Re-render the expert panel whenever the predictions table re-renders.
    if (typeof window.renderPredictionTable === 'function' && !window.renderPredictionTable.__seWrapped) {
      var _rpt = window.renderPredictionTable;
      window.renderPredictionTable = function () {
        var r = _rpt.apply(this, arguments);
        renderExpertPanel();
        return r;
      };
      window.renderPredictionTable.__seWrapped = true;
    }

    // 3) Block editing of locked / submitted predictions (Users season).
    if (typeof window.openMultiPredModal === 'function' && !window.openMultiPredModal.__seWrapped) {
      var _omp = window.openMultiPredModal;
      window.openMultiPredModal = function (matchId, userId) {
        if (!isAdmin()) {
          var uid = currentUid();
          if (uid && isSubmitted(USER_SEASON, matchId, uid)) {
            if (typeof toast === 'function') toast('Your predictions for this match are locked. Ask an admin to unlock them.', 'warn');
            return;
          }
        }
        return _omp.apply(this, arguments);
      };
      window.openMultiPredModal.__seWrapped = true;
    }

    // 4) Defence in depth: never persist over a locked submission.
    if (typeof window.saveMultiPredictions === 'function' && !window.saveMultiPredictions.__seWrapped) {
      var _smp = window.saveMultiPredictions;
      window.saveMultiPredictions = function () {
        if (!isAdmin()) {
          var uid = currentUid();
          var mid = (typeof _mpMatchId !== 'undefined') ? _mpMatchId : null;
          if (uid && mid && isSubmitted(USER_SEASON, mid, uid)) {
            if (typeof toast === 'function') toast('These predictions are locked.', 'warn');
            if (typeof closeModal === 'function') closeModal('multiPredModal');
            return;
          }
        }
        return _smp.apply(this, arguments);
      };
      window.saveMultiPredictions.__seWrapped = true;
    }

    // 5) Season CREATE — gate to admin/VIP and stamp ownership.
    if (typeof window.addSeason === 'function' && !window.addSeason.__seWrapped) {
      var _addSeason = window.addSeason;
      window.addSeason = function () {
        if (!canCreateSeason()) {
          if (typeof toast === 'function') toast('Only Admins and VIPs can create seasons.', 'warn');
          return;
        }
        var before = (db.seasons || []).map(function (s) { return s.id; });
        var r = _addSeason.apply(this, arguments);
        // Stamp the newly-created season with its VIP owner (admins leave it unowned).
        var added = (db.seasons || []).filter(function (s) { return before.indexOf(s.id) === -1; })[0];
        if (added) {
          if (!isAdmin() && role() === 'vip') added.ownerId = currentUid();
          // Global matches automatically join any newly created season.
          attachGlobalMatchesToSeason(added.id);
          if (typeof save === 'function') save();
        }
        return r;
      };
      window.addSeason.__seWrapped = true;
    }

    // 6) Season DELETE — protect defaults and enforce ownership.
    if (typeof window.deleteSeason === 'function' && !window.deleteSeason.__seWrapped) {
      var _delSeason = window.deleteSeason;
      window.deleteSeason = function (id) {
        if (!canDeleteSeason(id)) {
          if (typeof toast === 'function') {
            toast(isDefaultSeason(id) ? 'Default seasons (Users, Ali, Farshad) are protected and cannot be deleted.'
                                      : 'You can only delete seasons you created.', 'warn');
          }
          return;
        }
        return _delSeason.apply(this, arguments);
      };
      window.deleteSeason.__seWrapped = true;
    }

    // 7) Match modal — build the multi-season checklist when it opens / on edit.
    if (typeof window.openModal === 'function' && !window.openModal.__seWrapped) {
      var _openModal = window.openModal;
      window.openModal = function (id) {
        var r = _openModal.apply(this, arguments);
        if (id === 'addMatchModal') buildMatchSeasonChecklist();
        if (id === 'addSeasonModal' && !canCreateSeason()) {
          if (typeof closeModal === 'function') closeModal('addSeasonModal');
          if (typeof toast === 'function') toast('Only Admins and VIPs can create seasons.', 'warn');
        }
        return r;
      };
      window.openModal.__seWrapped = true;
    }
    if (typeof window.editMatch === 'function' && !window.editMatch.__seWrapped) {
      var _editMatch = window.editMatch;
      window.editMatch = function (id) {
        if (!canManageMatch(getMatch(id))) {
          if (typeof toast === 'function') toast('You can only edit matches in your own seasons.', 'warn');
          return;
        }
        var r = _editMatch.apply(this, arguments);
        buildMatchSeasonChecklist();
        return r;
      };
      window.editMatch.__seWrapped = true;
    }
    if (typeof window.deleteMatch === 'function' && !window.deleteMatch.__seWrapped) {
      var _deleteMatch = window.deleteMatch;
      window.deleteMatch = function (id) {
        if (!canManageMatch(getMatch(id))) {
          if (typeof toast === 'function') toast('You can only delete matches in your own seasons.', 'warn');
          return;
        }
        return _deleteMatch.apply(this, arguments);
      };
      window.deleteMatch.__seWrapped = true;
    }

    // 8) Match SAVE — persist multi-season assignment (additive field seasonIds).
    if (typeof window.saveMatch === 'function' && !window.saveMatch.__seWrapped) {
      var _saveMatch = window.saveMatch;
      window.saveMatch = function () {
        var editId = (document.getElementById('editMatchId') || {}).value || '';
        var picked = readCheckedSeasons();
        var allBox = document.getElementById('matchAllSeasons');
        var allSeasons = !!(allBox && allBox.checked && isAdmin());
        var before = (db.matches || []).map(function (m) { return m.id; });
        var r = _saveMatch.apply(this, arguments);
        var target = editId ? getMatch(editId)
          : (db.matches || []).filter(function (m) { return before.indexOf(m.id) === -1; })[0];
        if (target) {
          var didGlobal = false;
          if (allSeasons) {
            // Global distribution: shared across every season (now + future).
            didGlobal = makeMatchGlobal(target.id);
          } else if (picked) {
            var ids = picked.slice();
            if (target.seasonId && ids.indexOf(target.seasonId) === -1) ids.unshift(target.seasonId);
            target.seasonIds = ids;
          }
          // Stamp creator on brand-new matches so VIP owners retain edit rights.
          if (!editId && !target.createdBy && currentUid()) target.createdBy = currentUid();
          rebuildSeasonMatches();
          // Save LocalStorage with the finalized membership.
          if (typeof save === 'function') save();
          // The original saveMatch already rendered BEFORE this membership was
          // applied, so re-render now to reflect the global/multi-season state.
          if (typeof renderPage === 'function' && typeof getCurrentPage === 'function') {
            renderPage(getCurrentPage());
          }
          if (allSeasons) {
            if (didGlobal && typeof toast === 'function') toast('Match added to all seasons ✓', 'success');
            else if (!didGlobal && typeof toast === 'function') toast('Could not add match to all seasons — see console.', 'error');
          }
        }
        return r;
      };
      window.saveMatch.__seWrapped = true;
    }

    // 9) BUG 2 — auto-unlock expert predictions when a user completes their
    //    required Users-season predictions for a match. Toasts the unlock.
    if (typeof window.saveMultiPredictions === 'function' && !window.saveMultiPredictions.__seUnlockWrapped) {
      var _smp2 = window.saveMultiPredictions;
      window.saveMultiPredictions = function () {
        var uid = currentUid();
        var mid = (typeof _mpMatchId !== 'undefined') ? _mpMatchId : null;
        var wasUnlocked = (uid && mid) ? isExpertUnlocked(mid) : true;
        var r = _smp2.apply(this, arguments);
        if (!isAdmin() && uid && mid && !wasUnlocked && isExpertUnlocked(mid)) {
          if (typeof toast === 'function') toast('Expert predictions unlocked.', 'success');
          renderExpertPanel();   // instant blur removal + reveal animation
        }
        return r;
      };
      window.saveMultiPredictions.__seUnlockWrapped = true;
    }

    // 10) BUG 1 — bet ownership. Regular users may only place / edit / delete
    //     bets for THEIR OWN account. We scope the multi-bet flow to the
    //     current user so other users' bets and wallets are never touched.
    if (typeof window._doOpenBetModal === 'function' && !window._doOpenBetModal.__seWrapped) {
      var _openBet = window._doOpenBetModal;
      window._doOpenBetModal = function () {
        if (isAdmin()) return _openBet.apply(this, arguments);
        return runOwnUsersOnly(_openBet, this, arguments, false);
      };
      window._doOpenBetModal.__seWrapped = true;
    }
    if (typeof window._renderMbBody === 'function' && !window._renderMbBody.__seWrapped) {
      var _rmb = window._renderMbBody;
      window._renderMbBody = function () {
        if (isAdmin()) return _rmb.apply(this, arguments);
        return runOwnUsersOnly(_rmb, this, arguments, false);
      };
      window._renderMbBody.__seWrapped = true;
    }
    if (typeof window.confirmAllBets === 'function' && !window.confirmAllBets.__seWrapped) {
      var _confirmBets = window.confirmAllBets;
      window.confirmAllBets = function () {
        if (isAdmin()) return _confirmBets.apply(this, arguments);
        var uid = currentUid();
        if (!uid) {
          console.warn('[BetOwnership] Unauthorized — no player profile for current account.');
          if (typeof toast === 'function') toast('Unauthorized action', 'error');
          return;
        }
        // Flag (and log) any attempt to stake on another user's behalf.
        if (typeof _mbState === 'object' && _mbState) {
          var foreign = Object.keys(_mbState).some(function (k) {
            return k !== uid && (_mbState[k] || []).some(function (sl) { return sl && sl.selection && parseFloat(sl.stake) > 0; });
          });
          if (foreign) {
            console.warn('[BetOwnership] Unauthorized — attempt to place bets for another user blocked. actor=' + uid);
            if (typeof toast === 'function') toast('Unauthorized action — you can only bet for yourself.', 'error');
          }
        }
        var r = runOwnUsersOnly(_confirmBets, this, arguments, false);
        // The wrapped save rendered with the narrowed roster; repaint in full.
        if (typeof renderPage === 'function' && typeof getCurrentPage === 'function') renderPage(getCurrentPage());
        return r;
      };
      window.confirmAllBets.__seWrapped = true;
    }

    // 11) MATCH START PROTECTION — route the bet/prediction lock checks through
    //     real-world time, and let admins override locks.
    if (typeof window.mbIsMatchLocked === 'function' && !window.mbIsMatchLocked.__seWrapped) {
      var _mbLock = window.mbIsMatchLocked;
      window.mbIsMatchLocked = function (matchOrId) {
        if (isAdmin()) return false;                     // admin override
        var m = (typeof matchOrId === 'object') ? matchOrId : getMatch(matchOrId);
        if (!m) return _mbLock.apply(this, arguments);
        if (m.status === 'finished') return true;
        return !!(m.date && realNow() > matchKo(m));
      };
      window.mbIsMatchLocked.__seWrapped = true;
    }
    if (typeof window.mpIsMatchLocked === 'function' && !window.mpIsMatchLocked.__seWrapped) {
      var _mpLock = window.mpIsMatchLocked;
      window.mpIsMatchLocked = function (matchOrId) {
        if (isAdmin()) return false;                     // admin override
        var m = (typeof matchOrId === 'object') ? matchOrId : getMatch(matchOrId);
        if (!m) return _mpLock.apply(this, arguments);
        if (m.status === 'finished') return true;
        return !!(m.date && realNow() > matchKo(m));
      };
      window.mpIsMatchLocked.__seWrapped = true;
    }
    // Non-admins cannot bypass a kicked-off match via the "allow anyway" prompt.
    if (typeof window.openBetModal === 'function' && !window.openBetModal.__seWrapped) {
      var _openBetModal = window.openBetModal;
      window.openBetModal = function (matchId) {
        if (!isAdmin() && matchStarted(matchId)) {
          if (typeof toast === 'function') toast('🔒 Match has started — betting is locked.', 'warn');
          return;
        }
        return _openBetModal.apply(this, arguments);
      };
      window.openBetModal.__seWrapped = true;
    }

    // 12) WALLET PROTECTION — only admins may reset wallets.
    if (typeof window.confirmResetWallets === 'function' && !window.confirmResetWallets.__seWrapped) {
      var _resetW = window.confirmResetWallets;
      window.confirmResetWallets = function () {
        if (!isAdmin()) {
          console.warn('[WalletGuard] Unauthorized wallet reset blocked.');
          if (typeof toast === 'function') toast('Unauthorized action', 'error');
          return;
        }
        return _resetW.apply(this, arguments);
      };
      window.confirmResetWallets.__seWrapped = true;
    }

    // 13) MATCH CARD time UI — countdown / live / finished / lock badges.
    if (typeof window.renderMatchCard === 'function' && !window.renderMatchCard.__seWrapped) {
      var _renderCard = window.renderMatchCard;
      window.renderMatchCard = function (m) {
        var html = _renderCard.apply(this, arguments);
        try { html = injectMatchTimeUI(html, m); } catch (e) { /* never break a card */ }
        return html;
      };
      window.renderMatchCard.__seWrapped = true;
    }
  }

  // Run a function with db.users temporarily narrowed to the current user, so
  // the existing multi-user bet flow can only ever affect the actor's own data.
  function runOwnUsersOnly(fn, thisArg, args, rerender) {
    var uid = currentUid();
    var all = db.users;
    var me = (all || []).filter(function (u) { return u.id === uid; });
    if (!me.length) {
      console.warn('[BetOwnership] Unauthorized — current account has no player profile.');
      if (typeof toast === 'function') toast('Unauthorized action', 'error');
      return;
    }
    db.users = me;
    try { return fn.apply(thisArg, args); }
    finally {
      db.users = all;
      if (rerender && typeof renderPage === 'function' && typeof getCurrentPage === 'function') renderPage(getCurrentPage());
    }
  }

  // Apply role-driven body attributes for CSS gating (extends auth.js's data-role).
  function applyRoleFlags() {
    var b = document.body;
    b.classList.toggle('se-can-create', canCreateMatch());
    b.classList.toggle('se-can-data', canViewData());
  }
  // Re-apply whenever auth state changes.
  if (window.Auth && typeof Auth.applyRoleUI === 'function' && !Auth.applyRoleUI.__seWrapped) {
    var _aru = Auth.applyRoleUI;
    Auth.applyRoleUI = function () { var r = _aru.apply(this, arguments); applyRoleFlags(); return r; };
    Auth.applyRoleUI.__seWrapped = true;
  }

  // ----------------------------------------------------------
  // PUBLIC API
  // ----------------------------------------------------------
  window.SeasonAccess = {
    SEASONS: ALL_SEASONS,
    USER_SEASON: USER_SEASON,
    EXPERT_SEASONS: EXPERT_SEASONS,
    REQUIRED: REQUIRED,
    // data layer
    snapshot: snapshot,
    getPredictions: getPredictions,
    getMatchPredictions: getMatchPredictions,
    setPredictions: setPredictions,
    getBets: getBets,
    setBets: setBets,
    // submission / lock
    isSubmitted: isSubmitted,
    submittedAt: submittedAt,
    submit: submit,
    unlock: unlock,
    isLocked: isLocked,
    // permissions
    canCreate: canCreate,
    canEdit: canEdit,
    canDelete: canDelete,
    canCreateMatch: canCreateMatch,
    canCreateSeason: canCreateSeason,
    canViewData: canViewData,
    // seasons (entities + ownership)
    DEFAULT_SEASONS: DEFAULT_SEASONS.map(function (s) { return s.name; }),
    ensureDefaultSeasons: ensureDefaultSeasons,
    isDefaultSeason: isDefaultSeason,
    seasonOwner: seasonOwner,
    predKeyOf: predKeyOf,
    canManageSeason: canManageSeason,
    canEditSeason: canEditSeason,
    canDeleteSeason: canDeleteSeason,
    canAddMatchToSeason: canAddMatchToSeason,
    canManageSeasonPredictions: canManageSeasonPredictions,
    canManageMatch: canManageMatch,
    getMatchSeasons: getMatchSeasons,
    assignableSeasons: assignableSeasons,
    // global match distribution + seasonMatches index
    getSeasonMatchIds: getSeasonMatchIds,
    isGlobalMatch: isGlobalMatch,
    makeMatchGlobal: makeMatchGlobal,
    setMatchSeasons: setMatchSeasons,
    rebuildSeasonMatches: rebuildSeasonMatches,
    onToggleAllSeasons: onToggleAllSeasons,
    openSeasonManager: openSeasonManager,
    renameSeason: renameSeason,
    removeSeason: removeSeason,
    // visibility
    isExpertUnlocked: isExpertUnlocked,
    // ui actions
    renderExpertPanel: renderExpertPanel,
    submitMine: submitMine,
    openExpertEditor: openExpertEditor,
    saveExpert: saveExpert,
    edSwitch: edSwitch, edSet: edSet, edScore: edScore, edGL: edGL,
    edAddSlot: edAddSlot, edRemove: edRemove
  };

  // ----------------------------------------------------------
  // BOOT
  // ----------------------------------------------------------
  function init() {
    ensureStore();
    ensureDefaultSeasons();
    ensureSeasonMatchesIndex();
    wrapGlobals();
    applyRoleFlags();
    refreshSeasonUI();
    startCountdownTicker();
    // Once the real-world clock resolves, repaint so locks/countdowns reflect it.
    if (window.Clock && Clock.sync) {
      Clock.sync().then(function () {
        if (typeof renderPage === 'function' && typeof getCurrentPage === 'function') renderPage(getCurrentPage());
      });
    }
    // If we land on the predictions page already, paint the panel.
    if (typeof getCurrentPage === 'function' && getCurrentPage() === 'predictions') renderExpertPanel();
  }

  // Seed protected default seasons immediately (db exists once app.js has run),
  // so they're present before the first page render.
  ensureStore();
  ensureDefaultSeasons();
  ensureSeasonMatchesIndex();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
