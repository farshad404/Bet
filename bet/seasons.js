/* ============================================================
   FOOTBALLIQ — SEASON & PREDICTION ACCESS CONTROL
   ------------------------------------------------------------
   Scope: betting subdomain only (loaded by /bet/index.html,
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

  // A match is "locked" (kick-off passed / finished) — borrow app.js logic.
  function matchStarted(matchId) {
    var m = getMatch(matchId);
    if (!m) return false;
    if (m.status === 'finished') return true;
    return !!(m.date && Date.now() > new Date(m.date).getTime());
  }

  // ----------------------------------------------------------
  // STRUCTURE INIT  (additive — never destroys existing data)
  // ----------------------------------------------------------
  function ensureStore() {
    if (typeof db === 'undefined') return;
    if (!db.predictions)      db.predictions = {};
    if (!db.seasonPredictions) db.seasonPredictions = {};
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
  // Who may create predictions in a given season?
  function canCreate(season) {
    if (isExpert(season)) return isAdmin();   // Ali / Farshad → admin only
    return loggedIn();                        // Users season → everyone signed in
  }
  // Who may edit / delete a specific (season, match, user) prediction set?
  function canEdit(season, matchId, userId) {
    if (isAdmin()) return true;                       // admins manage everything
    if (isExpert(season)) return false;               // experts are admin-only
    if (userId !== currentUid()) return false;        // only your own
    return !isLocked(season, matchId, userId);        // and only before submission/kick-off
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
    var date = m.date ? new Date(m.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—';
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
      ? '<div class="se-unlock-msg">Complete your predictions to unlock expert predictions.</div>'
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
    wrapGlobals();
    applyRoleFlags();
    // If we land on the predictions page already, paint the panel.
    if (typeof getCurrentPage === 'function' && getCurrentPage() === 'predictions') renderExpertPanel();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
