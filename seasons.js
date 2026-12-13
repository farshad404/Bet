/* KDB — season management, match assignment, bet ownership and locks.
   Points predictions and expert panels were removed 2026-12-13. */
(function () {
  'use strict';

  // ----------------------------------------------------------
  // CONSTANTS
  // ----------------------------------------------------------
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
    if (!db.bets) db.bets = {};
    if (!db.seasonBets) db.seasonBets = {};
    delete db.predictions; delete db.seasonPredictions; delete db.predSubmissions;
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
    if (!season) return (db.bets || (db.bets = {}));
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

  // Match / season creation — admin only.
  function canCreateMatch()  { return isAdmin(); }
  function canCreateSeason() { return isAdmin(); }
  // Data section — admin only (unless explicitly granted).
  function canViewData() {
    if (isAdmin()) return true;
    var acc = window.Auth && Auth.current();
    return !!(acc && acc.dataAccess === true);   // optional admin-granted flag
  }

  // ==========================================================
  // SEASON ENTITIES  (default + custom, with ownership)
  // ----------------------------------------------------------
  // ==========================================================
  var DEFAULT_SEASONS = [];

  // No default seasons are seeded. Legacy default season records
  // (Users/Ali/Farshad) from older data are removed and their matches
  // become unassigned; custom seasons are left to the app migration.
  function ensureDefaultSeasons() {
    if (typeof db === 'undefined') return;
    if (!db.seasons) db.seasons = [];
    var legacyIds = ['season-users', 'season-ali', 'season-farshad'];
    var before = db.seasons.length;
    db.seasons = db.seasons.filter(function (x) {
      return legacyIds.indexOf(x.id) === -1 && !x.isDefault;
    });
    if (db.seasons.length !== before) {
      (db.matches || []).forEach(function (m) {
        if (legacyIds.indexOf(m.seasonId) !== -1) m.seasonId = null;
        if (Array.isArray(m.seasonIds))
          m.seasonIds = m.seasonIds.filter(function (id) { return legacyIds.indexOf(id) === -1; });
      });
      if (legacyIds.indexOf(db.currentSeason) !== -1)
        db.currentSeason = db.seasons.length ? db.seasons[0].id : null;
      rebuildSeasonMatches();
      if (typeof save === 'function') save();
    }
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

  // —— SEASON-LEVEL PERMISSIONS ——
  function canCreateSeason() { return isAdmin(); }
  // Admins manage every season.
  function canManageSeason(seasonId) { return isAdmin(); }
  function canEditSeason(seasonId) { return canManageSeason(seasonId); }
  // Any season can be deleted by an admin (matches become unassigned).
  function canDeleteSeason(seasonId) { return canManageSeason(seasonId); }
  // Who may add matches to a given season?
  function canAddMatchToSeason(seasonId) { return isAdmin(); }

  // May the current user edit / set results / odds / delete this match?
  // Admins only. Regular users never.
  function canManageMatch(m) { return isAdmin(); }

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

    ensureDefaultSeasons();
    var seasonIds = allSeasonIds().filter(function (sid) { return !!getSeason(sid); });
    if (!seasonIds.length) {
      // No seasons exist yet: the match stays general and joins future
      // seasons automatically via its global flag.
      m.global = true; m.seasonIds = [];
      rebuildSeasonMatches();
      return true;
    }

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
  // SEASON MANAGER  (admin only)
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
                 '';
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
    if (!(db.seasons || []).length) {
      body.innerHTML = '<div class="empty-state"><div class="es-title">No seasons</div>' +
        '<div class="es-msg">Add your first season with the button below.</div></div>';
      return;
    }
    body.innerHTML =
      '<div class="se-ed-hint">' +
        'Admin - manage every season. No seasons yet? Matches stay general until you add one.' +
      '</div>' +
      '<div class="table-wrap"><table>' +
        '<thead><tr><th>Season</th><th>Matches</th><th>Actions</th></tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>';
  }

  function openSeasonManager() {
    if (!isAdmin()) {
      if (typeof toast === 'function') toast('Only an admin can manage seasons.', 'warn');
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
        toast('Only an admin can delete seasons.', 'warn');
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
    if (!seasons.length) { box.innerHTML = '<span class="se-empty">No seasons yet — match stays general.</span>'; return; }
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
        if (name === 'data') {
          if (!canViewData()) {
            if (typeof toast === 'function') toast('Access Denied — Data settings are admin-only.', 'error');
            return _showPage('dashboard');
          }
          if (typeof openDataSettings === 'function') openDataSettings();
          return;
        }
        var r = _showPage.apply(this, arguments);
        return r;
      };
      window.showPage.__seWrapped = true;
    }

    // 5) Season CREATE — admin only.
    if (typeof window.addSeason === 'function' && !window.addSeason.__seWrapped) {
      var _addSeason = window.addSeason;
      window.addSeason = function () {
        if (!canCreateSeason()) {
          if (typeof toast === 'function') toast('Only an admin can create seasons.', 'warn');
          return;
        }
        var before = (db.seasons || []).map(function (s) { return s.id; });
        var r = _addSeason.apply(this, arguments);
        var added = (db.seasons || []).filter(function (s) { return before.indexOf(s.id) === -1; })[0];
        if (added) {
          delete added.ownerId;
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
            toast('Only an admin can delete seasons.', 'warn');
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
          if (typeof toast === 'function') toast('Only an admin can create seasons.', 'warn');
        }
        return r;
      };
      window.openModal.__seWrapped = true;
    }
    if (typeof window.editMatch === 'function' && !window.editMatch.__seWrapped) {
      var _editMatch = window.editMatch;
      window.editMatch = function (id) {
        if (!canManageMatch(getMatch(id))) {
          if (typeof toast === 'function') toast('Only an admin can edit matches.', 'warn');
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
          if (typeof toast === 'function') toast('Only an admin can delete matches.', 'warn');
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
            if (!ids.length) target.global = false;
            target.seasonIds = ids;
          }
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

    // 11) MATCH START PROTECTION — route the bet lock checks through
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
    // data layer
    getBets: getBets,
    setBets: setBets,
    // submission / lock
    // permissions
    canCreateMatch: canCreateMatch,
    canCreateSeason: canCreateSeason,
    canViewData: canViewData,
    // seasons (entities + ownership)
    DEFAULT_SEASONS: DEFAULT_SEASONS.map(function (s) { return s.name; }),
    ensureDefaultSeasons: ensureDefaultSeasons,
    isDefaultSeason: isDefaultSeason,
    seasonOwner: seasonOwner,
    canManageSeason: canManageSeason,
    canEditSeason: canEditSeason,
    canDeleteSeason: canDeleteSeason,
    canAddMatchToSeason: canAddMatchToSeason,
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
