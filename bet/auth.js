/* ============================================================
   FOOTBALLIQ — PART 1
   AUTHENTICATION · USER ROLES · PREDICTION PRIVACY
   ------------------------------------------------------------
   Scope: betting subdomain only (this file is loaded exclusively
   by /bet/index.html — the public main domain is untouched).

   This module is ADDITIVE and loads AFTER app.js. It:
     • Gates the whole betting app behind Login / Sign Up.
     • Stores accounts + session in localStorage (own keys), with
       passwords hashed (SHA-256 + per-account salt when available).
     • Introduces roles: admin · vip · regular.
         - New sign-ups → "regular", added to the players DB,
           seeded with a $100 demo wallet.
         - VIP is assigned manually by an admin.
     • Enforces prediction privacy: a regular user cannot see a VIP
       user's predictions for an upcoming match until they have
       fully submitted all of their own required predictions for
       that same match. Admins (and VIPs) always see everything.

   Backward compatibility: existing footballiq_data is preserved.
   A `role` field is migrated onto every player in app.js's load().
   ============================================================ */
(function () {
  'use strict';

  // ----------------------------------------------------------
  // STORAGE KEYS (separate from the main app data store)
  // ----------------------------------------------------------
  var ACCOUNTS_KEY = 'footballiq_accounts';
  var SESSION_KEY  = 'footballiq_session';

  // Default bootstrap admin — created once on a fresh install so that
  // there is always someone able to assign VIP roles.
  var DEFAULT_ADMIN = { username: 'admin', password: 'admin123' };

  // Number of predictions a regular user must submit for a match before
  // that match's VIP predictions unlock. Mirrors the multi-prediction cap.
  var REQUIRED_PREDICTIONS =
    (typeof MAX_PREDS_PER_MATCH !== 'undefined') ? MAX_PREDS_PER_MATCH : 3;

  // ----------------------------------------------------------
  // SMALL HELPERS
  // ----------------------------------------------------------
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return (typeof escHtml === 'function')
      ? escHtml(s)
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
          return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
  }
  function readJSON(key, fallback) {
    try { var r = localStorage.getItem(key); return r ? JSON.parse(r) : fallback; }
    catch (e) { return fallback; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }
  function randomSalt() {
    if (window.crypto && crypto.getRandomValues) {
      var a = new Uint8Array(16); crypto.getRandomValues(a);
      return Array.prototype.map.call(a, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
    }
    return String(Date.now()) + Math.random().toString(16).slice(2);
  }

  // ----------------------------------------------------------
  // PASSWORD HASHING
  //   Prefer SHA-256 via the Web Crypto API. When unavailable
  //   (e.g. insecure/file:// contexts) fall back to a deterministic
  //   weak hash so the app still works offline. The algorithm used
  //   is recorded per-account so verification always matches.
  // ----------------------------------------------------------
  function sha256Hex(str) {
    var enc = new TextEncoder().encode(str);
    return crypto.subtle.digest('SHA-256', enc).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
    });
  }
  function weakHashHex(str) {
    // FNV-1a-ish 53-bit hash, hex-encoded. Not cryptographic — fallback only.
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }
  // Returns a promise of { hash, algo }
  function hashPassword(password, salt) {
    var material = salt + '::' + password;
    if (window.crypto && crypto.subtle && crypto.subtle.digest) {
      return sha256Hex(material)
        .then(function (h) { return { hash: h, algo: 'sha256' }; })
        .catch(function () { return { hash: weakHashHex(material), algo: 'weak' }; });
    }
    return Promise.resolve({ hash: weakHashHex(material), algo: 'weak' });
  }
  function verifyPassword(password, account) {
    var material = account.salt + '::' + password;
    if (account.algo === 'sha256' && window.crypto && crypto.subtle) {
      return sha256Hex(material).then(function (h) { return h === account.hash; });
    }
    return Promise.resolve(weakHashHex(material) === account.hash);
  }

  // ----------------------------------------------------------
  // ACCOUNTS + SESSION
  // ----------------------------------------------------------
  function getAccounts() { return readJSON(ACCOUNTS_KEY, []); }
  function setAccounts(list) { writeJSON(ACCOUNTS_KEY, list); }
  function findAccount(username) {
    var u = String(username || '').trim().toLowerCase();
    return getAccounts().filter(function (a) { return a.username.toLowerCase() === u; })[0] || null;
  }
  function getSession() { return readJSON(SESSION_KEY, null); }
  function setSession(s) {
    if (s) writeJSON(SESSION_KEY, s);
    else { try { localStorage.removeItem(SESSION_KEY); } catch (e) {} }
  }

  // Seed a default admin on a fresh install so VIP roles can be granted.
  function ensureBootstrapAdmin() {
    var accounts = getAccounts();
    if (accounts.length) return Promise.resolve();
    var salt = randomSalt();
    return hashPassword(DEFAULT_ADMIN.password, salt).then(function (h) {
      accounts.push({
        id: 'acc_admin',
        fullName: 'Administrator',
        username: DEFAULT_ADMIN.username,
        salt: salt, hash: h.hash, algo: h.algo,
        role: 'admin',
        userId: null,           // admin is not a player profile
        isDefaultAdmin: true,
        createdAt: new Date().toISOString()
      });
      setAccounts(accounts);
    });
  }

  // True when only the untouched bootstrap admin exists (first run).
  function isFreshInstall() {
    var a = getAccounts();
    return a.length === 1 && a[0].isDefaultAdmin === true;
  }

  // ----------------------------------------------------------
  // CURRENT-USER / ROLE HELPERS  (consumed by app.js render code)
  // ----------------------------------------------------------
  function current() {
    var s = getSession();
    if (!s) return null;
    var acc = findAccount(s.username);
    return acc || null;   // resolve fresh so role changes take effect
  }
  function role() { var a = current(); return a ? a.role : null; }
  function isAdmin() { return role() === 'admin'; }
  function currentUserId() { var a = current(); return a ? a.userId : null; }

  function getPlayer(userId) {
    if (typeof db === 'undefined' || !db.users) return null;
    return db.users.filter(function (u) { return u.id === userId; })[0] || null;
  }
  function isVipUserId(userId) {
    var p = getPlayer(userId);
    return !!(p && p.role === 'vip');
  }

  // A match is "upcoming" while it has not started and is not finished.
  function isMatchUpcoming(matchId) {
    if (typeof mpIsMatchLocked === 'function') return !mpIsMatchLocked(matchId);
    var m = (typeof db !== 'undefined' && db.matches)
      ? db.matches.filter(function (x) { return x.id === matchId; })[0] : null;
    if (!m) return false;
    if (m.status === 'finished') return false;
    return !(m.date && Date.now() > new Date(m.date).getTime());
  }

  function predictionCount(matchId, userId) {
    if (!userId) return 0;
    if (typeof mpGetPredictions === 'function') return mpGetPredictions(matchId, userId).length;
    var raw = ((db.predictions || {})[matchId] || {})[userId];
    return Array.isArray(raw) ? raw.length : (raw ? 1 : 0);
  }
  // A regular user has "fully submitted" once they reach the required count.
  function hasFullySubmitted(matchId, userId) {
    return predictionCount(matchId, userId) >= REQUIRED_PREDICTIONS;
  }

  // Can the current viewer see VIP predictions for this match at all?
  function canViewVipPredictions(matchId) {
    if (isAdmin() || role() === 'vip') return true;     // staff & VIPs see all
    if (!isMatchUpcoming(matchId)) return true;          // past/started → revealed
    return hasFullySubmitted(matchId, currentUserId());  // unlocked per-match
  }

  // Should a specific owner's predictions for this match be hidden from the viewer?
  function shouldHidePrediction(matchId, ownerUserId) {
    if (!current()) return false;          // not logged in (app is gated anyway)
    if (isAdmin() || role() === 'vip') return false;
    if (!isVipUserId(ownerUserId)) return false;   // only VIP picks are private
    if (!isMatchUpcoming(matchId)) return false;   // reveal once it can't be copied
    return !hasFullySubmitted(matchId, currentUserId());
  }

  // Locked-cell markup shown in place of a hidden VIP prediction.
  function lockedCellHtml(matchId) {
    var done = predictionCount(matchId, currentUserId());
    var hint = 'Submit all ' + REQUIRED_PREDICTIONS + ' of your predictions for this match to reveal ('
      + done + '/' + REQUIRED_PREDICTIONS + ')';
    return '<span class="vip-locked" title="' + esc(hint) + '">🔒 <span class="vip-locked-lbl">VIP</span></span>';
  }

  // Only admins, or the owner themselves, may add/edit a player's predictions.
  function canEditUser(userId) {
    if (isAdmin()) return true;
    return userId && userId === currentUserId();
  }

  // ----------------------------------------------------------
  // ROLE MANAGEMENT (admin)
  // ----------------------------------------------------------
  function setUserRole(userId, newRole) {
    if (!isAdmin()) { if (typeof toast === 'function') toast('Only an admin can change roles.', 'warn'); return; }
    if (newRole !== 'vip' && newRole !== 'regular') return;
    var p = getPlayer(userId);
    if (!p) return;
    p.role = newRole;
    if (typeof save === 'function') save();
    // Keep any linked account's role in sync.
    var accounts = getAccounts(), changed = false;
    accounts.forEach(function (a) {
      if (a.userId === userId && a.role !== 'admin') { a.role = newRole; changed = true; }
    });
    if (changed) setAccounts(accounts);
    if (typeof toast === 'function') {
      toast(esc(p.name) + (newRole === 'vip' ? ' is now a ⭐ VIP user' : ' is now a Regular user'), 'success');
    }
    if (typeof renderUsers === 'function') renderUsers();
    applyRoleUI();
  }

  // ----------------------------------------------------------
  // SIGN UP / LOG IN / LOG OUT
  // ----------------------------------------------------------
  function _setBusy(form, busy) {
    var btn = form.querySelector('.auth-submit');
    if (btn) btn.classList.toggle('is-busy', !!busy);
  }
  function _showError(id, msg) {
    var el = $(id);
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('show', !!msg);
  }

  function signup(ev) {
    if (ev) ev.preventDefault();
    var fullName = $('authSignupName').value.trim();
    var username = $('authSignupUser').value.trim();
    var password = $('authSignupPass').value;
    _showError('authSignupError', '');

    if (!fullName || !username || !password) { _showError('authSignupError', 'All fields are required.'); return; }
    if (!/^[a-zA-Z0-9_.]{3,20}$/.test(username)) {
      _showError('authSignupError', 'Username must be 3–20 chars (letters, numbers, _ or .).'); return;
    }
    if (password.length < 4) { _showError('authSignupError', 'Password must be at least 4 characters.'); return; }
    if (findAccount(username)) { _showError('authSignupError', 'That username is already taken.'); return; }

    var form = $('authSignupForm');
    _setBusy(form, true);
    var salt = randomSalt();
    hashPassword(password, salt).then(function (h) {
      // 1) Create the player profile in the main data store (regular + $100 wallet).
      var newId = (typeof generateUserId === 'function')
        ? generateUserId()
        : ('u' + Date.now().toString(36));
      db.users.push({ id: newId, name: fullName, balance: 100, initialBalance: 100, role: 'regular', username: username });
      db.userManagement = true;   // we now manage the roster explicitly
      if (typeof save === 'function') save();

      // 2) Create the login account, linked to that player profile.
      var accounts = getAccounts();
      accounts.push({
        id: 'acc_' + newId,
        fullName: fullName,
        username: username,
        salt: salt, hash: h.hash, algo: h.algo,
        role: 'regular',
        userId: newId,
        createdAt: new Date().toISOString()
      });
      setAccounts(accounts);

      // 3) Log them straight in.
      _setBusy(form, false);
      loginSuccess(username);
      if (typeof toast === 'function') toast('Welcome, ' + esc(fullName) + '! Your $100 demo wallet is ready.', 'success');
    });
  }

  function login(ev) {
    if (ev) ev.preventDefault();
    var username = $('authLoginUser').value.trim();
    var password = $('authLoginPass').value;
    _showError('authLoginError', '');
    if (!username || !password) { _showError('authLoginError', 'Enter your username and password.'); return; }

    var acc = findAccount(username);
    if (!acc) { _showError('authLoginError', 'No account found for that username.'); return; }

    var form = $('authLoginForm');
    _setBusy(form, true);
    verifyPassword(password, acc).then(function (ok) {
      _setBusy(form, false);
      if (!ok) { _showError('authLoginError', 'Incorrect password.'); return; }
      loginSuccess(acc.username);
    });
  }

  function loginSuccess(username) {
    var acc = findAccount(username);
    if (!acc) return;
    setSession({ username: acc.username, role: acc.role, userId: acc.userId, ts: Date.now() });
    // reset password fields
    var lp = $('authLoginPass'), sp = $('authSignupPass');
    if (lp) lp.value = ''; if (sp) sp.value = '';
    hideAuth();
    applyRoleUI();
    // PART 2: Show onboarding for users who haven't completed it yet.
    if (acc.userId && window.Onboarding && typeof window.Onboarding.needsOnboarding === 'function') {
      if (window.Onboarding.needsOnboarding(acc.userId)) {
        window.Onboarding.show();
        return;
      }
    }
    // Re-render so role gating + prediction privacy take effect immediately.
    if (typeof showPage === 'function') showPage(currentPageName());
  }

  function logout() {
    setSession(null);
    document.body.removeAttribute('data-role');
    var nav = $('authNav'); if (nav) nav.innerHTML = '';
    showAuth();
    if (typeof toast === 'function') toast('Logged out.', 'info');
  }

  // ----------------------------------------------------------
  // UI: gate overlay, role chip, admin/regular visibility
  // ----------------------------------------------------------
  function currentPageName() {
    var active = document.querySelector('.page.active');
    if (active && active.id.indexOf('page-') === 0) return active.id.slice(5);
    return 'dashboard';
  }
  function showAuth() {
    var s = $('authScreen');
    if (s) s.classList.add('open');
    document.body.classList.add('auth-locked');
    renderFreshInstallHint();
    syncAuthThemeIcon();
  }
  function hideAuth() {
    var s = $('authScreen');
    if (s) s.classList.remove('open');
    document.body.classList.remove('auth-locked');
  }

  function applyRoleUI() {
    var acc = current();
    if (!acc) { document.body.removeAttribute('data-role'); return; }
    document.body.setAttribute('data-role', acc.role);

    var nav = $('authNav');
    if (nav) {
      var badge = acc.role === 'admin'
        ? '<span class="role-chip role-chip-admin">🛡️ Admin</span>'
        : acc.role === 'vip'
          ? '<span class="role-chip role-chip-vip">⭐ VIP</span>'
          : '<span class="role-chip role-chip-regular">👤 Regular</span>';
      var name = acc.fullName || acc.username;
      nav.innerHTML =
        '<div class="auth-userbox" title="' + esc(name) + '">' +
          badge +
          '<span class="auth-username">' + esc(acc.username) + '</span>' +
          '<button class="auth-logout" onclick="authLogout()" title="Log out">⏻</button>' +
        '</div>';
    }
  }

  // Tabs (login / signup) with sliding indicator + smooth form swap.
  function switchTab(which) {
    var isLogin = which !== 'signup';
    $('authTabLogin').classList.toggle('active', isLogin);
    $('authTabSignup').classList.toggle('active', !isLogin);
    $('authLoginForm').classList.toggle('active', isLogin);
    $('authSignupForm').classList.toggle('active', !isLogin);
    var ind = $('authTabIndicator');
    if (ind) ind.style.transform = isLogin ? 'translateX(0)' : 'translateX(100%)';
    _showError('authLoginError', ''); _showError('authSignupError', '');
    // gentle re-trigger of the entrance animation on the visible form
    var card = $('authCard');
    if (card) { card.classList.remove('auth-bump'); void card.offsetWidth; card.classList.add('auth-bump'); }
  }

  function renderFreshInstallHint() {
    var form = $('authLoginForm');
    if (!form) return;
    var existing = $('authAdminHint');
    if (isFreshInstall()) {
      if (!existing) {
        var div = document.createElement('div');
        div.id = 'authAdminHint';
        div.className = 'auth-hint';
        div.innerHTML = '🛡️ First time here? Default admin — <strong>' +
          esc(DEFAULT_ADMIN.username) + '</strong> / <strong>' + esc(DEFAULT_ADMIN.password) +
          '</strong>. Change it by creating your own account.';
        form.insertBefore(div, form.firstChild);
      }
    } else if (existing) {
      existing.remove();
    }
  }

  // Theme toggle on the auth screen — reuses app.js toggleTheme so the
  // choice persists. "Upside Down" is our name for the dark theme.
  function toggleTheme() {
    if (typeof window.toggleTheme === 'function' && window.toggleTheme !== toggleTheme) {
      window.toggleTheme();
    } else {
      var html = document.documentElement;
      html.dataset.theme = html.dataset.theme === 'dark' ? 'light' : 'dark';
    }
    syncAuthThemeIcon();
  }
  function syncAuthThemeIcon() {
    var btn = $('authThemeBtn');
    if (!btn) return;
    var dark = document.documentElement.dataset.theme !== 'light';
    btn.textContent = dark ? '🌙' : '☀️';
    btn.title = dark ? 'Switch to Light' : 'Switch to Upside Down (dark)';
  }

  // ----------------------------------------------------------
  // BOOT
  // ----------------------------------------------------------
  function init() {
    ensureBootstrapAdmin().then(function () {
      var s = getSession();
      if (s && findAccount(s.username)) {
        hideAuth();
        applyRoleUI();
        if (typeof showPage === 'function') showPage(currentPageName());
      } else {
        setSession(null);
        showAuth();
      }
    });
  }

  // ----------------------------------------------------------
  // PUBLIC API
  // ----------------------------------------------------------
  window.Auth = {
    REQUIRED_PREDICTIONS: REQUIRED_PREDICTIONS,
    current: current,
    role: role,
    isAdmin: isAdmin,
    currentUserId: currentUserId,
    isVipUserId: isVipUserId,
    isMatchUpcoming: isMatchUpcoming,
    predictionCount: predictionCount,
    hasFullySubmitted: hasFullySubmitted,
    canViewVipPredictions: canViewVipPredictions,
    shouldHidePrediction: shouldHidePrediction,
    lockedCellHtml: lockedCellHtml,
    canEditUser: canEditUser,
    setUserRole: setUserRole,
    applyRoleUI: applyRoleUI,
    logout: logout
  };

  // Inline-handler bridges used by the markup.
  window.authLogin       = login;
  window.authSignup      = signup;
  window.authSwitchTab   = switchTab;
  window.authLogout      = logout;
  window.authToggleTheme = toggleTheme;
  window.authSetUserRole = setUserRole;

  // app.js calls init() synchronously at load (already done by now), so the
  // DOM is ready. Kick off the auth gate.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
