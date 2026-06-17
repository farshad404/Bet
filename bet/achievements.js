/* ============================================================
   FOOTBALLIQ — PART 3
   ACHIEVEMENTS & USER PROGRESSION
   ------------------------------------------------------------
   Loads last (after app.js, auth.js, onboarding.js). Fully
   ADDITIVE: it reads existing data (db.users / predictions /
   bets / wallets) and stores its own unlock ledger in a
   dedicated localStorage key — nothing existing is mutated.

   Design goals:
     • A declarative ACHIEVEMENTS registry → new achievements
       are added by pushing one object (no other code changes).
     • A single context builder feeds every achievement's
       progress() function, so they stay tiny and pure.
     • Non-invasive integration via light wrappers around a few
       global functions (openUserProfile, renderPage, and the
       action handlers that can unlock something).
   ============================================================ */
(function () {
  'use strict';

  var STORE_KEY = 'footballiq_achievements';

  // ----------------------------------------------------------
  // RARITY TIERS
  // ----------------------------------------------------------
  var RARITY = {
    common:    { label: 'Common',    order: 0, color: '#8890aa', glow: 'rgba(136,144,170,0.45)' },
    rare:      { label: 'Rare',      order: 1, color: '#4fc3f7', glow: 'rgba(79,195,247,0.55)' },
    epic:      { label: 'Epic',      order: 2, color: '#b06bff', glow: 'rgba(176,107,255,0.55)' },
    legendary: { label: 'Legendary', order: 3, color: '#ffd700', glow: 'rgba(255,215,0,0.6)' }
  };

  // ----------------------------------------------------------
  // ACHIEVEMENT REGISTRY
  //   Each entry:
  //     id      unique key (used for persistence — never reuse)
  //     name    display title
  //     desc    short description / unlock hint
  //     icon    emoji badge
  //     rarity  common | rare | epic | legendary
  //     hidden  (optional) only revealed once unlocked
  //     progress(ctx) -> { cur, target }
  //        cur >= target  ⇒ unlocked. Booleans use target = 1.
  //
  //   To add a new achievement later: append one object here.
  //   Nothing else needs to change.
  // ----------------------------------------------------------
  var ACHIEVEMENTS = [
    // ---- Onboarding / identity ----
    { id: 'welcome', name: 'Welcome Aboard', icon: '🎉', rarity: 'common',
      desc: 'Complete onboarding by picking a country and a player.',
      progress: function (c) { return { cur: (c.user.favoriteCountry && c.user.favoritePlayer) ? 1 : 0, target: 1 }; } },
    { id: 'patriot', name: 'Patriot', icon: '🌍', rarity: 'common',
      desc: 'Choose your favorite FIFA World Cup nation.',
      progress: function (c) { return { cur: c.user.favoriteCountry ? 1 : 0, target: 1 }; } },

    // ---- Prediction milestones ----
    { id: 'first_prediction', name: 'First Prediction', icon: '✍️', rarity: 'common',
      desc: 'Submit your very first prediction.',
      progress: function (c) { return { cur: Math.min(c.predictionsMade, 1), target: 1 }; } },
    { id: 'first_win', name: 'First Win', icon: '🎯', rarity: 'common',
      desc: 'Get your first correct prediction.',
      progress: function (c) { return { cur: Math.min(c.mp.correctSlots, 1), target: 1 }; } },
    { id: 'streak_3', name: '3 Wins in a Row', icon: '🔥', rarity: 'rare',
      desc: 'Win 3 predictions in a row.',
      progress: function (c) { return { cur: c.stats.maxWinStreak, target: 3 }; } },
    { id: 'streak_5', name: 'On Fire', icon: '🌋', rarity: 'epic',
      desc: 'Win 5 predictions in a row.',
      progress: function (c) { return { cur: c.stats.maxWinStreak, target: 5 }; } },
    { id: 'correct_10', name: '10 Correct Predictions', icon: '✅', rarity: 'rare',
      desc: 'Land 10 correct predictions in total.',
      progress: function (c) { return { cur: c.mp.correctSlots, target: 10 }; } },
    { id: 'pred_master', name: 'Prediction Master', icon: '🧠', rarity: 'legendary',
      desc: 'Reach 50 correct predictions.',
      progress: function (c) { return { cur: c.mp.correctSlots, target: 50 }; } },
    { id: 'exact_expert', name: 'Exact Score Expert', icon: '🎱', rarity: 'epic',
      desc: 'Nail 10 exact scorelines.',
      progress: function (c) { return { cur: c.stats.exactWins, target: 10 }; } },
    { id: 'sharpshooter', name: 'Sharpshooter', icon: '🏹', rarity: 'legendary',
      desc: 'Nail 25 exact scorelines.',
      progress: function (c) { return { cur: c.stats.exactWins, target: 25 }; } },
    { id: 'centurion', name: 'Centurion', icon: '💯', rarity: 'legendary',
      desc: 'Accumulate 100 prediction points.',
      progress: function (c) { return { cur: c.stats.points, target: 100 }; } },

    // ---- Betting milestones ----
    { id: 'first_bet', name: 'First Bet', icon: '🎰', rarity: 'common',
      desc: 'Place your first bet.',
      progress: function (c) { return { cur: Math.min(c.bet.total, 1), target: 1 }; } },
    { id: 'bets_100', name: '100 Bets Placed', icon: '📊', rarity: 'epic',
      desc: 'Place 100 bets across all markets.',
      progress: function (c) { return { cur: c.bet.total, target: 100 }; } },
    { id: 'positive_roi', name: 'Positive ROI', icon: '📈', rarity: 'rare',
      desc: 'Finish in profit with a positive ROI (min. 5 settled bets).',
      progress: function (c) { return { cur: (c.bet.settled >= 5 && c.bet.roi > 0) ? 1 : 0, target: 1 }; } },
    { id: 'high_roller', name: 'High Roller', icon: '💎', rarity: 'epic',
      desc: 'Place a single bet of $100 or more.',
      progress: function (c) { return { cur: c.maxStake, target: 100 }; } },
    { id: 'big_bankroll', name: 'Big Bankroll', icon: '🏦', rarity: 'epic',
      desc: 'Grow your wallet to $300 or more.',
      progress: function (c) { return { cur: Math.floor(c.balance), target: 300 }; } },

    // ---- Status ----
    { id: 'vip_member', name: 'VIP Member', icon: '⭐', rarity: 'epic',
      desc: 'Be granted VIP status by an admin.',
      progress: function (c) { return { cur: c.user.role === 'vip' ? 1 : 0, target: 1 }; } },

    // ---- Favorite-player fan badges ----
    { id: 'fan_messi', name: 'Messi Fan', icon: '🐐', rarity: 'rare',
      desc: 'Pick Lionel Messi as your favorite player.',
      progress: function (c) { return { cur: c.favPlayerId === 'messi' ? 1 : 0, target: 1 }; } },
    { id: 'fan_ronaldo', name: 'Ronaldo Fan', icon: '🚀', rarity: 'rare',
      desc: 'Pick Cristiano Ronaldo as your favorite player.',
      progress: function (c) { return { cur: c.favPlayerId === 'ronaldo' ? 1 : 0, target: 1 }; } },
    { id: 'future_star', name: 'Future Star', icon: '🌠', rarity: 'rare',
      desc: 'Pick a wonderkid — Lamine Yamal or Arda Güler.',
      progress: function (c) { return { cur: (c.favPlayerId === 'yamal' || c.favPlayerId === 'guler') ? 1 : 0, target: 1 }; } },
    { id: 'midfield_maestro', name: 'Midfield Maestro', icon: '🎼', rarity: 'rare',
      desc: 'Pick a playmaker — Luka Modrić or Kevin De Bruyne.',
      progress: function (c) { return { cur: (c.favPlayerId === 'modric' || c.favPlayerId === 'debruyne') ? 1 : 0, target: 1 }; } }
  ];

  // ----------------------------------------------------------
  // SMALL HELPERS
  // ----------------------------------------------------------
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return (typeof escHtml === 'function')
      ? escHtml(s)
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
          return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
        });
  }
  function readJSON(key, fb) {
    try { var r = localStorage.getItem(key); return r ? JSON.parse(r) : fb; }
    catch (e) { return fb; }
  }
  function writeJSON(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {}
  }
  function clamp01(x) { return Math.max(0, Math.min(1, x)); }

  // ----------------------------------------------------------
  // RAW COUNTERS (over the existing data store — read only)
  // ----------------------------------------------------------
  function countPredictionsMade(uid) {
    var n = 0, preds = (typeof db !== 'undefined' && db.predictions) ? db.predictions : {};
    for (var mid in preds) {
      var raw = preds[mid][uid];
      if (Array.isArray(raw)) n += raw.length;
      else if (raw) n += 1;
    }
    return n;
  }
  function maxSingleStake(uid) {
    var max = 0, bets = (typeof db !== 'undefined' && db.bets) ? db.bets : {};
    for (var mid in bets) {
      var arr = bets[mid][uid] || [];
      for (var i = 0; i < arr.length; i++) {
        if ((arr[i].stake || 0) > max) max = arr[i].stake;
      }
    }
    return max;
  }

  // Rank by total prediction points (ties broken by outcome wins).
  function getRank(uid) {
    if (typeof db === 'undefined' || !db.users) return { rank: 0, total: 0 };
    var rows = db.users.map(function (u) {
      var s = (typeof getUserStats === 'function') ? getUserStats(u.id) : { points: 0, outWins: 0 };
      return { id: u.id, points: s.points || 0, outWins: s.outWins || 0 };
    });
    rows.sort(function (a, b) { return (b.points - a.points) || (b.outWins - a.outWins); });
    var idx = rows.findIndex(function (r) { return r.id === uid; });
    return { rank: idx >= 0 ? idx + 1 : 0, total: rows.length };
  }

  // ----------------------------------------------------------
  // CONTEXT BUILDER — feeds every achievement's progress()
  // ----------------------------------------------------------
  function buildContext(uid) {
    var user = (typeof db !== 'undefined' && db.users)
      ? db.users.filter(function (u) { return u.id === uid; })[0] : null;
    user = user || { id: uid, role: 'regular', balance: 100, initialBalance: 100 };

    var stats = (typeof getUserStats === 'function') ? getUserStats(uid)
      : { points: 0, exactWins: 0, maxWinStreak: 0, outWins: 0 };
    var bet = (typeof getBettingStats === 'function') ? getBettingStats(uid)
      : { total: 0, settled: 0, roi: 0 };
    var mp = (typeof getMultiPredStats === 'function') ? getMultiPredStats(uid)
      : { correctSlots: 0, totalSlots: 0, acc: 0 };

    return {
      user: user,
      stats: stats,
      bet: bet,
      mp: mp,
      predictionsMade: countPredictionsMade(uid),
      maxStake: maxSingleStake(uid),
      balance: (user.balance == null ? 100 : user.balance),
      favPlayerId: (user.favoritePlayer && user.favoritePlayer.id) || null,
      rank: getRank(uid)
    };
  }

  // ----------------------------------------------------------
  // EVALUATION
  // ----------------------------------------------------------
  function evalOne(def, ctx) {
    var p;
    try { p = def.progress(ctx) || { cur: 0, target: 1 }; }
    catch (e) { p = { cur: 0, target: 1 }; }
    var cur = Math.max(0, p.cur || 0);
    var target = Math.max(1, p.target || 1);
    var unlocked = cur >= target;
    return {
      def: def,
      cur: cur,
      target: target,
      unlocked: unlocked,
      ratio: clamp01(cur / target)
    };
  }

  // Full evaluation for one user (sorted: unlocked first, then by rarity desc).
  function evaluateUser(uid) {
    var ctx = buildContext(uid);
    var store = getStore();
    var ledger = (store[uid] && store[uid].unlocked) || {};
    var list = ACHIEVEMENTS.map(function (def) {
      var r = evalOne(def, ctx);
      r.unlockedAt = ledger[def.id] || null;
      return r;
    });
    return { ctx: ctx, list: list };
  }

  // ----------------------------------------------------------
  // PERSISTENCE + CELEBRATION
  // ----------------------------------------------------------
  function getStore() { return readJSON(STORE_KEY, {}); }
  function setStore(s) { writeJSON(STORE_KEY, s); }

  // Evaluate every user, persist newly-unlocked achievements, and
  // (optionally) celebrate the ones earned by `celebrateUser`.
  function checkAll(opts) {
    opts = opts || {};
    if (typeof db === 'undefined' || !db.users) return;
    var store = getStore();
    var newlyForCelebrate = [];
    var changed = false;

    db.users.forEach(function (u) {
      var ctx = buildContext(u.id);
      if (!store[u.id]) store[u.id] = { unlocked: {} };
      var ledger = store[u.id].unlocked;
      ACHIEVEMENTS.forEach(function (def) {
        var r = evalOne(def, ctx);
        if (r.unlocked && !ledger[def.id]) {
          ledger[def.id] = Date.now();
          changed = true;
          if (opts.celebrateUser && u.id === opts.celebrateUser) {
            newlyForCelebrate.push(def);
          }
        }
      });
    });

    if (changed) setStore(store);

    // Refresh any visible achievement surfaces.
    refreshOpenSurfaces();

    if (newlyForCelebrate.length) celebrate(newlyForCelebrate);
    return newlyForCelebrate;
  }

  // Seed the ledger silently for a user (no celebration) — used on
  // first run so pre-existing progress doesn't spam notifications.
  function seedUser(uid) {
    var store = getStore();
    if (store[uid] && store[uid].seeded) return;
    var ctx = buildContext(uid);
    if (!store[uid]) store[uid] = { unlocked: {} };
    ACHIEVEMENTS.forEach(function (def) {
      var r = evalOne(def, ctx);
      if (r.unlocked && !store[uid].unlocked[def.id]) {
        store[uid].unlocked[def.id] = Date.now();
      }
    });
    store[uid].seeded = true;
    setStore(store);
  }

  // ----------------------------------------------------------
  // CELEBRATION OVERLAY (queued)
  // ----------------------------------------------------------
  var _celebrateQueue = [];
  var _celebrating = false;

  function celebrate(defs) {
    _celebrateQueue = _celebrateQueue.concat(defs);
    if (!_celebrating) playNextCelebration();
  }

  function playNextCelebration() {
    if (!_celebrateQueue.length) { _celebrating = false; return; }
    _celebrating = true;
    var def = _celebrateQueue.shift();
    var rar = RARITY[def.rarity] || RARITY.common;

    var overlay = document.createElement('div');
    overlay.className = 'ach-celebrate-overlay';
    overlay.style.setProperty('--rar-color', rar.color);
    overlay.style.setProperty('--rar-glow', rar.glow);

    var sparks = '';
    for (var i = 0; i < 14; i++) {
      var ang = (i / 14) * Math.PI * 2;
      var dx = Math.cos(ang) * 140;
      var dy = Math.sin(ang) * 140;
      sparks += '<span class="ach-spark" style="--sx:' + dx.toFixed(0) + 'px;--sy:' + dy.toFixed(0) +
        'px;animation-delay:' + (Math.random() * 0.2).toFixed(2) + 's"></span>';
    }

    overlay.innerHTML =
      '<div class="ach-celebrate-card">' +
        '<div class="ach-celebrate-rays"></div>' +
        '<div class="ach-celebrate-sparks">' + sparks + '</div>' +
        '<div class="ach-celebrate-badge">' +
          '<span class="ach-celebrate-icon">' + def.icon + '</span>' +
        '</div>' +
        '<div class="ach-celebrate-kicker">Achievement Unlocked</div>' +
        '<div class="ach-celebrate-name">' + esc(def.name) + '</div>' +
        '<div class="ach-celebrate-rarity" style="color:' + rar.color + '">' + rar.label + '</div>' +
        '<div class="ach-celebrate-desc">' + esc(def.desc) + '</div>' +
      '</div>';

    document.body.appendChild(overlay);
    requestAnimationFrame(function () { overlay.classList.add('show'); });

    var done = false;
    function dismiss() {
      if (done) return; done = true;
      overlay.classList.remove('show');
      setTimeout(function () {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        playNextCelebration();
      }, 400);
    }
    overlay.addEventListener('click', dismiss);
    setTimeout(dismiss, 3200);
  }

  // ----------------------------------------------------------
  // UI — BADGE CARD
  // ----------------------------------------------------------
  function badgeCardHtml(r) {
    var def = r.def, rar = RARITY[def.rarity] || RARITY.common;
    var locked = !r.unlocked;
    var pctNum = Math.round(r.ratio * 100);
    var showProgress = !r.unlocked && r.target > 1;
    var counterTxt = r.target > 1 ? (Math.min(r.cur, r.target) + ' / ' + r.target) : '';

    return (
      '<div class="ach-card ' + (locked ? 'locked' : 'unlocked') + ' rar-' + def.rarity + '" ' +
        'style="--rar-color:' + rar.color + ';--rar-glow:' + rar.glow + '" ' +
        'title="' + esc(def.name) + ' — ' + esc(rar.label) + '">' +
        '<div class="ach-card-rarity">' + rar.label + '</div>' +
        '<div class="ach-card-badge">' +
          '<span class="ach-card-icon">' + (locked ? '🔒' : def.icon) + '</span>' +
          (locked ? '' : '<span class="ach-card-shine"></span>') +
        '</div>' +
        '<div class="ach-card-name">' + esc(def.name) + '</div>' +
        '<div class="ach-card-desc">' + esc(def.desc) + '</div>' +
        (showProgress
          ? '<div class="ach-progress"><div class="ach-progress-bar" style="width:' + pctNum + '%"></div></div>' +
            '<div class="ach-progress-txt">' + counterTxt + '</div>'
          : (r.unlocked
              ? '<div class="ach-unlocked-tag">✓ Unlocked' + (r.unlockedAt ? ' · ' + relDate(r.unlockedAt) : '') + '</div>'
              : (counterTxt ? '<div class="ach-progress-txt">' + counterTxt + '</div>' : '<div class="ach-progress-txt">Locked</div>'))
        ) +
      '</div>'
    );
  }

  function relDate(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  // Summary stats row + rarity legend.
  function summaryHtml(list) {
    var unlocked = list.filter(function (r) { return r.unlocked; }).length;
    var total = list.length;
    var pctNum = total ? Math.round(unlocked / total * 100) : 0;
    var byRar = { common: 0, rare: 0, epic: 0, legendary: 0 };
    list.forEach(function (r) { if (r.unlocked) byRar[r.def.rarity]++; });

    var chips = ['legendary', 'epic', 'rare', 'common'].map(function (k) {
      var rar = RARITY[k];
      return '<span class="ach-legend-chip" style="--rar-color:' + rar.color + '">' +
        '<span class="ach-legend-dot"></span>' + rar.label + ' <strong>' + byRar[k] + '</strong></span>';
    }).join('');

    return (
      '<div class="ach-summary">' +
        '<div class="ach-summary-ring" style="--p:' + pctNum + '">' +
          '<div class="ach-summary-ring-inner">' +
            '<div class="ach-summary-pct">' + pctNum + '%</div>' +
            '<div class="ach-summary-sub">' + unlocked + '/' + total + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="ach-summary-meta">' +
          '<div class="ach-summary-title">🏅 Achievements</div>' +
          '<div class="ach-summary-legend">' + chips + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  // ----------------------------------------------------------
  // UI — GALLERY (full, used on the Achievements page)
  // ----------------------------------------------------------
  function galleryHtml(uid) {
    var ev = evaluateUser(uid);
    var list = ev.list.slice().sort(function (a, b) {
      if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
      var ra = (RARITY[b.def.rarity] || RARITY.common).order - (RARITY[a.def.rarity] || RARITY.common).order;
      if (ra) return ra;
      return b.ratio - a.ratio;
    });
    return summaryHtml(ev.list) +
      '<div class="ach-grid">' + list.map(badgeCardHtml).join('') + '</div>';
  }

  // ----------------------------------------------------------
  // ACHIEVEMENTS PAGE
  // ----------------------------------------------------------
  function currentViewUser() {
    // Prefer an explicit selection, else the logged-in user, else first player.
    var sel = $('achUserSelect');
    if (sel && sel.value) return sel.value;
    var uid = (window.Auth && Auth.currentUserId) ? Auth.currentUserId() : null;
    if (uid) return uid;
    return (db.users && db.users[0]) ? db.users[0].id : null;
  }

  function renderAchievementsPage() {
    var page = $('page-achievements');
    if (!page) return;

    // Highlight the nav tab (showPage can't, since it's outside its list).
    var tab = $('navTabAchievements');
    if (tab) {
      document.querySelectorAll('.nav-tab').forEach(function (t) { t.classList.remove('active'); });
      tab.classList.add('active');
    }

    var isAdmin = !window.Auth || Auth.isAdmin();
    var viewUid = currentViewUser();

    var picker = '';
    if (isAdmin && db.users && db.users.length) {
      picker =
        '<div class="ach-picker">' +
          '<label class="ach-picker-lbl">Viewing</label>' +
          '<select class="form-control" id="achUserSelect" onchange="achRenderPage()" style="width:auto">' +
            db.users.map(function (u) {
              return '<option value="' + u.id + '"' + (u.id === viewUid ? ' selected' : '') + '>' +
                esc(u.name) + '</option>';
            }).join('') +
          '</select>' +
        '</div>';
    }

    var body = viewUid
      ? galleryHtml(viewUid)
      : '<div class="ach-empty">No player selected.</div>';

    page.innerHTML =
      '<div class="page-header">' +
        '<div class="page-title">ACHIEVEMENTS</div>' +
        '<div class="page-subtitle">Unlock badges through predictions, betting &amp; loyalty</div>' +
      '</div>' +
      picker +
      '<div id="achGalleryWrap">' + body + '</div>';
  }

  // Re-render gallery body only (keeps picker selection).
  window.achRenderPage = function () {
    var wrap = $('achGalleryWrap');
    var uid = currentViewUser();
    if (wrap && uid) wrap.innerHTML = galleryHtml(uid);
  };

  // ----------------------------------------------------------
  // PROFILE INTEGRATION
  //   Identity card (favorite country/player · rank · VIP) +
  //   a compact achievements showcase, injected into the
  //   existing #userProfileContent after openUserProfile runs.
  // ----------------------------------------------------------
  function identityCardHtml(uid) {
    var ctx = buildContext(uid);
    var u = ctx.user;
    var fc = u.favoriteCountry, fp = u.favoritePlayer;
    var isVip = u.role === 'vip';
    var rankTxt = ctx.rank.rank ? ('#' + ctx.rank.rank + ' / ' + ctx.rank.total) : '—';

    var ev = evaluateUser(uid);
    var unlocked = ev.list.filter(function (r) { return r.unlocked; }).length;

    return (
      '<div class="profile-identity">' +
        '<div class="pid-item">' +
          '<div class="pid-label">Favorite Country</div>' +
          (fc
            ? '<div class="pid-value"><span class="pid-flag">' + (fc.flag || '🏳️') + '</span>' + esc(fc.name) + '</div>'
            : '<div class="pid-value pid-muted">Not set</div>') +
        '</div>' +
        '<div class="pid-item">' +
          '<div class="pid-label">Favorite Player</div>' +
          (fp
            ? '<div class="pid-value"><span class="pid-flag">' + (fp.flag || '⚽') + '</span>' + esc(fp.name) + '</div>'
            : '<div class="pid-value pid-muted">Not set</div>') +
        '</div>' +
        '<div class="pid-item">' +
          '<div class="pid-label">Current Rank</div>' +
          '<div class="pid-value"><span class="pid-rank">' + rankTxt + '</span></div>' +
        '</div>' +
        '<div class="pid-item">' +
          '<div class="pid-label">Status</div>' +
          '<div class="pid-value">' +
            (isVip
              ? '<span class="role-chip role-chip-vip">⭐ VIP</span>'
              : '<span class="role-chip role-chip-regular">👤 Regular</span>') +
          '</div>' +
        '</div>' +
        '<div class="pid-item">' +
          '<div class="pid-label">Achievements</div>' +
          '<div class="pid-value"><span class="pid-ach">🏅 ' + unlocked + ' / ' + ev.list.length + '</span></div>' +
        '</div>' +
      '</div>'
    );
  }

  function profileAchievementsHtml(uid) {
    var ev = evaluateUser(uid);
    var list = ev.list.slice().sort(function (a, b) {
      if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
      var ra = (RARITY[b.def.rarity] || RARITY.common).order - (RARITY[a.def.rarity] || RARITY.common).order;
      if (ra) return ra;
      return b.ratio - a.ratio;
    });
    return (
      '<div class="section-title mb-0" style="margin-top:24px"><span class="icon">🏅</span> Achievements ' +
        '<span style="font-size:11px;color:var(--text-muted);font-weight:400">' +
          '(' + list.filter(function (r) { return r.unlocked; }).length + '/' + list.length + ' unlocked)' +
        '</span>' +
      '</div>' +
      '<div class="mt-12">' + summaryHtml(ev.list) + '</div>' +
      '<div class="ach-grid ach-grid-profile mt-12">' + list.map(badgeCardHtml).join('') + '</div>'
    );
  }

  function injectProfileSections(uid) {
    var content = $('userProfileContent');
    if (!content) return;

    // 1) Identity card right after the profile header.
    var header = content.querySelector('.profile-header');
    if (header && !content.querySelector('.profile-identity')) {
      header.insertAdjacentHTML('afterend', identityCardHtml(uid));
    }

    // 2) Achievements showcase appended at the end.
    if (!content.querySelector('.ach-grid-profile')) {
      content.insertAdjacentHTML('beforeend', profileAchievementsHtml(uid));
    }
  }

  // ----------------------------------------------------------
  // REFRESH OPEN SURFACES (after unlocks / data changes)
  // ----------------------------------------------------------
  function refreshOpenSurfaces() {
    // Achievements page, if active.
    var page = $('page-achievements');
    if (page && page.classList.contains('active')) {
      var wrap = $('achGalleryWrap');
      var pageUid = currentViewUser();
      if (wrap && pageUid) wrap.innerHTML = galleryHtml(pageUid);
    }
    // Open user profile, if visible — re-inject fresh sections.
    var section = $('userProfileSection');
    if (section && !section.classList.contains('hidden')) {
      var content = $('userProfileContent');
      if (content) {
        var idCard = content.querySelector('.profile-identity');
        var oldGrid = content.querySelector('.ach-grid-profile');
        // Determine which user is shown by re-deriving from the rename button.
        var btn = content.querySelector('[onclick^="renameUser("]');
        var m = btn && btn.getAttribute('onclick').match(/renameUser\('([^']+)'\)/);
        var profUid = m ? m[1] : null;
        if (profUid) {
          if (idCard) idCard.outerHTML = identityCardHtml(profUid);
          if (oldGrid) refreshProfileAchievements(content, profUid);
        }
      }
    }
  }

  function refreshProfileAchievements(content, uid) {
    // Remove the previous achievements section (title + summary + grid) then re-add.
    var grid = content.querySelector('.ach-grid-profile');
    if (!grid) return;
    // Walk back to remove the preceding summary + section-title we added.
    var summary = grid.previousElementSibling;
    var title = summary ? summary.previousElementSibling : null;
    if (grid.parentNode) grid.remove();
    if (summary && summary.classList.contains('mt-12')) summary.remove();
    if (title && title.classList.contains('section-title')) title.remove();
    content.insertAdjacentHTML('beforeend', profileAchievementsHtml(uid));
  }

  // ----------------------------------------------------------
  // NON-INVASIVE INTEGRATION (wrap a few globals)
  // ----------------------------------------------------------
  function wrap(name, after) {
    var orig = window[name];
    if (typeof orig !== 'function') return;
    window[name] = function () {
      var ret = orig.apply(this, arguments);
      try { after.apply(this, arguments); } catch (e) {}
      return ret;
    };
  }

  function celebrateCurrent() {
    var uid = (window.Auth && Auth.currentUserId) ? Auth.currentUserId() : null;
    checkAll({ celebrateUser: uid });
  }

  function installHooks() {
    // Route the Achievements page through renderPage.
    var origRenderPage = window.renderPage;
    if (typeof origRenderPage === 'function') {
      window.renderPage = function (name) {
        if (name === 'achievements') { renderAchievementsPage(); return; }
        return origRenderPage.apply(this, arguments);
      };
    }

    // Inject achievement sections whenever a profile opens.
    wrap('openUserProfile', function (userId) { injectProfileSections(userId); });

    // Action handlers that can unlock something → re-check + celebrate.
    wrap('savePrediction', celebrateCurrent);
    wrap('saveMultiPredictions', celebrateCurrent);
    wrap('confirmAllBets', celebrateCurrent);
    wrap('settleMatchNow', celebrateCurrent);
    wrap('obComplete', celebrateCurrent);
    wrap('authSetUserRole', celebrateCurrent);

    // VIP toggle goes through Auth.setUserRole as well.
    if (window.Auth && typeof Auth.setUserRole === 'function') {
      var origSet = Auth.setUserRole;
      Auth.setUserRole = function () {
        var r = origSet.apply(this, arguments);
        try { celebrateCurrent(); } catch (e) {}
        return r;
      };
    }
  }

  // ----------------------------------------------------------
  // BOOT
  // ----------------------------------------------------------
  function init() {
    installHooks();
    // Seed every existing user silently so pre-existing progress
    // doesn't trigger a flood of notifications, then a quiet pass.
    if (typeof db !== 'undefined' && db.users) {
      db.users.forEach(function (u) { seedUser(u.id); });
    }
  }

  // ----------------------------------------------------------
  // PUBLIC API
  // ----------------------------------------------------------
  window.Achievements = {
    ACHIEVEMENTS: ACHIEVEMENTS,
    RARITY: RARITY,
    evaluateUser: evaluateUser,
    galleryHtml: galleryHtml,
    checkAll: checkAll,
    seedUser: seedUser,
    renderPage: renderAchievementsPage,
    refresh: refreshOpenSurfaces,
    // Allow other modules / future parts to register achievements at runtime.
    register: function (def) {
      if (def && def.id && typeof def.progress === 'function') {
        ACHIEVEMENTS.push(def);
      }
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
