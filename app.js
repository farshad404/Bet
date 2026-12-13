/* ============================================================
   FOOTBALLIQ - PREDICTION TRACKER
   Pure HTML/CSS/JS Single File App
   All data stored in localStorage
   ============================================================ */

// ==========================================
// DATA STORE
// ==========================================
const STORAGE_KEY = 'footballiq_data';
const BACKUP_KEY  = 'footballiq_backup';

const DEFAULT_USERS = [
  'Player 1','Player 2','Player 3','Player 4','Player 5',
  'Player 6','Player 7','Player 8','Player 9','Player 10',
  'Player 11','Player 12','Player 13','Player 14','Player 15',
  'Player 16'
];

function defaultData() {
  return {
    version: 2,
    theme: 'dark',
    currentSeason: 'default',
    seasons: [{ id:'default', name:'Season 1' }],
    users: DEFAULT_USERS.map((n,i)=>({ id:'u'+i, name:n, balance:100, initialBalance:100 })),
    matches: [],
    predictions: {}   // { matchId: { userId: { outcome:'home'|'draw'|'away', homeGoals:N, awayGoals:N } } }
  };
}

// Corrected real-world now (Clock module) — every lock uses this one clock.
function realNowMs() { return (window.Clock && Clock.now) ? Clock.now() : Date.now(); }
// Stored match date -> epoch-ms (legacy naive values = Tehran wall time).
function matchTimeMs(m) {
  if (!m || !m.date) return NaN;
  return (window.Clock && Clock.parseMatchDate) ? Clock.parseMatchDate(m.date) : new Date(m.date).getTime();
}
function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

// Validate + normalize an imported/restored/loaded data object.
// Throws Error with a clear message on invalid shape; fills defaults and
// migrates legacy structures so no page breaks on missing fields.
function normalizeData(input) {
  if (!isPlainObject(input)) throw new Error('data is not an object');
  if (!Array.isArray(input.users)) throw new Error('missing users list');
  if (!Array.isArray(input.matches)) throw new Error('missing matches list');
  const d = JSON.parse(JSON.stringify(input));
  const userIds = new Set();
  d.users.forEach((u, i) => {
    if (!isPlainObject(u) || !u.id || typeof u.name !== 'string' || !u.name)
      throw new Error('user #' + (i + 1) + ' is invalid');
    if (userIds.has(u.id)) throw new Error('duplicate user id: ' + u.id);
    userIds.add(u.id);
    if (typeof u.balance !== 'number' || !isFinite(u.balance)) u.balance = 100;
    if (typeof u.initialBalance !== 'number' || !isFinite(u.initialBalance)) u.initialBalance = 100;
    if (!['admin', 'vip', 'regular'].includes(u.role)) u.role = 'regular';
  });
  const matchIds = new Set();
  d.matches.forEach((m, i) => {
    if (!isPlainObject(m) || !m.id || typeof m.homeTeam !== 'string' || typeof m.awayTeam !== 'string')
      throw new Error('match #' + (i + 1) + ' is invalid');
    if (matchIds.has(m.id)) throw new Error('duplicate match id: ' + m.id);
    matchIds.add(m.id);
    if (!['upcoming', 'finished'].includes(m.status)) m.status = 'upcoming';
    if (m.date == null) m.date = '';
  });
  if (d.seasons !== undefined && !Array.isArray(d.seasons)) throw new Error('seasons must be a list');
  d.seasons = (d.seasons || []).filter(x => isPlainObject(x) && x.id && x.name);
  if (!d.seasons.length) d.seasons = [{ id: 'default', name: 'Season 1' }];
  if (!d.seasons.some(x => x.id === d.currentSeason)) d.currentSeason = d.seasons[0].id;
  ['predictions', 'bets', 'seasonPredictions', 'seasonBets', 'predSubmissions'].forEach(k => {
    if (d[k] !== undefined && !isPlainObject(d[k])) throw new Error(k + ' must be an object');
    if (!d[k]) d[k] = {};
  });
  // Legacy single-object predictions/bets -> arrays; drop orphan match refs.
  for (const store of [d.predictions, d.bets]) {
    for (const mid of Object.keys(store)) {
      if (!isPlainObject(store[mid])) { delete store[mid]; continue; }
      for (const uid of Object.keys(store[mid])) {
        const v = store[mid][uid];
        if (v && !Array.isArray(v)) store[mid][uid] = [v];
        if (!Array.isArray(store[mid][uid])) delete store[mid][uid];
      }
    }
  }
  for (const season of Object.keys(d.seasonPredictions)) {
    if (!isPlainObject(d.seasonPredictions[season])) d.seasonPredictions[season] = {};
  }
  for (const season of Object.keys(d.seasonBets)) {
    if (!isPlainObject(d.seasonBets[season])) d.seasonBets[season] = {};
  }
  for (const season of Object.keys(d.predSubmissions)) {
    if (!isPlainObject(d.predSubmissions[season])) d.predSubmissions[season] = {};
  }
  if (!['dark', 'light'].includes(d.theme)) d.theme = 'dark';
  d.version = 2;
  return d;
}

let db = load();

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultData();
    const d = normalizeData(JSON.parse(raw));
    if (!d.users.length) d.users = defaultData().users;
    // ensure 16 users only when admin hasn't taken over user management
    if (!d.userManagement) {
      while (d.users.length < 16) d.users.push({ id:'u'+d.users.length, name:'Player '+(d.users.length+1), balance:100, initialBalance:100, role:'regular' });
    }
    return d;
  } catch(e) { return defaultData(); }
}

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); } catch(e) { toast('Storage error: '+e.message,'error'); }
}

// ==========================================
// STATISTICS ENGINE
// ==========================================
// Season membership test. A match belongs to a season either via its legacy
// single `seasonId` (backward compatible) or via the multi-season `seasonIds`
// array used by globally-distributed / multi-assigned matches.
function matchInSeason(m, seasonId) {
  if (!seasonId) return true;
  if (m.seasonId === seasonId) return true;
  return Array.isArray(m.seasonIds) && m.seasonIds.indexOf(seasonId) !== -1;
}

function getUserStats(userId, seasonId) {
  let matches = db.matches;
  if (seasonId) matches = matches.filter(m => matchInSeason(m, seasonId));
  const finished = matches.filter(m => m.status === 'finished');

  let outWins=0, outLosses=0, exactWins=0, exactLosses=0, points=0, streak=[], maxWinStreak=0, maxLossStreak=0;

  for (const m of finished) {
    // Support both array (new) and object (legacy) formats
    const rawPred = (db.predictions[m.id] || {})[userId];
    const preds = Array.isArray(rawPred) ? rawPred : (rawPred ? [rawPred] : []);
    if (!preds.length) continue;
    const actualOutcome = getActualOutcome(m);
    let matchOutWin = false, matchExactWin = false;
    for (const p of preds) {
      const type = p.type || 'result';
      if (type === 'result' && p.outcome) {
        if (p.outcome === actualOutcome) matchOutWin = true;
      }
      if (type === 'exact' || (p.homeGoals !== undefined && p.awayGoals !== undefined)) {
        const exOk = p.homeGoals === m.homeScore && p.awayGoals === m.awayScore;
        if (exOk) matchExactWin = true;
        // Part 3: an exact-score pick also counts as a correct outcome when applicable
        if (type === 'exact' && mpImpliedOutcome(p.homeGoals, p.awayGoals) === actualOutcome) matchOutWin = true;
      }
    }
    if (matchOutWin || matchExactWin) { outWins++; streak.push('W'); }
    else { outLosses++; streak.push('L'); }
    if (matchExactWin) { exactWins++; points += 3; }
    else exactLosses++;
    if (matchOutWin) points += 1;
  }

  // calculate streaks
  let curWin=0, curLoss=0, curWinNow=0, curLossNow=0;
  for (const s of streak) {
    if (s==='W') { curWin++; curLoss=0; maxWinStreak=Math.max(maxWinStreak,curWin); }
    else { curLoss++; curWin=0; maxLossStreak=Math.max(maxLossStreak,curLoss); }
  }
  // current streak (from end)
  for (let i=streak.length-1;i>=0;i--) {
    if (streak[i]==='W') { if(curLossNow===0) curWinNow++; else break; }
    else { if(curWinNow===0) curLossNow++; else break; }
  }

  const total = outWins + outLosses;
  const totalExact = exactWins + exactLosses;
  const outRate = total > 0 ? (outWins / total * 100) : 0;
  const exactRate = totalExact > 0 ? (exactWins / totalExact * 100) : 0;

  return { outWins, outLosses, exactWins, exactLosses, points, total, totalExact,
           outRate, exactRate, maxWinStreak, maxLossStreak, currentWinStreak: curWinNow, currentLossStreak: curLossNow };
}

function getActualOutcome(match) {
  if (match.homeScore > match.awayScore) return 'home';
  if (match.homeScore < match.awayScore) return 'away';
  return 'draw';
}

function getAllUserStats(seasonId) {
  return db.users.map(u => ({ user: u, stats: getUserStats(u.id, seasonId) }));
}

function getPredDist(matchId) {
  const preds = db.predictions[matchId] || {};
  let home=0,draw=0,away=0,total=0;
  for (const uid in preds) {
    const rawPred = preds[uid];
    const arr = Array.isArray(rawPred) ? rawPred : (rawPred ? [rawPred] : []);
    for (const p of arr) {
      if (p.type === 'result' || p.outcome) {
        if (!p.outcome) continue;
        total++;
        if (p.outcome==='home') home++;
        else if (p.outcome==='draw') draw++;
        else away++;
      }
    }
  }
  return { home, draw, away, total };
}

function getMonthlyStats() {
  const map = {};
  const finished = db.matches.filter(m=>m.status==='finished');
  for (const m of finished) {
    const d = new Date(matchTimeMs(m));
    const key = d.getFullYear()+'-'+(d.getMonth()+1).toString().padStart(2,'0');
    if (!map[key]) map[key] = { label: d.toLocaleString('default',{month:'short',year:'numeric'}), matches:0, outCorrect:0, exactCorrect:0, total:0 };
    map[key].matches++;
    for (const u of db.users) {
      const rawPred = (db.predictions[m.id]||{})[u.id];
      const arr = Array.isArray(rawPred) ? rawPred : (rawPred ? [rawPred] : []);
      if (!arr.length) continue;
      map[key].total++;
      // a match counts as "outcome correct" / "exact correct" if ANY of the
      // user's up-to-3 predictions for that match hit it
      const anyOutCorrect   = arr.some(p => (p.type==='result' || p.outcome) && p.outcome === getActualOutcome(m));
      const anyExactCorrect = arr.some(p => p.type==='exact' && p.homeGoals===m.homeScore && p.awayGoals===m.awayScore);
      if (anyOutCorrect)   map[key].outCorrect++;
      if (anyExactCorrect) map[key].exactCorrect++;
    }
  }
  return Object.values(map).sort((a,b)=>a.label.localeCompare(b.label));
}

// ==========================================
// UI HELPERS
// ==========================================
function showPage(name) {
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.nav-tab').forEach(t=>t.classList.remove('active'));
  document.getElementById('page-'+name).classList.add('active');
  const tabs = document.querySelectorAll('.nav-tab');
  const names = ['dashboard','matches','predictions','wallets','bethistory','profitleaderboard','users','rankings','analytics','halloffame','data'];
  const idx = names.indexOf(name);
  if (tabs[idx]) tabs[idx].classList.add('active');

  // hide user profile if navigating away
  if (name !== 'users') {
    const pp = document.getElementById('userProfileSection');
    if (pp) { pp.classList.add('hidden'); document.getElementById('usersGrid').classList.remove('hidden'); }
  }

  // close mobile nav
  document.getElementById('navTabs').classList.remove('open');

  // render page
  renderPage(name);
}

function renderPage(name) {
  if (name==='dashboard') renderDashboard();
  else if (name==='matches') renderMatches();
  else if (name==='predictions') renderPredictionTable();
  else if (name==='wallets') renderWalletsPage();
  else if (name==='bethistory') renderBetHistory();
  else if (name==='profitleaderboard') renderProfitLeaderboard();
  else if (name==='users') renderUsers();
  else if (name==='rankings') renderRankings();
  else if (name==='analytics') renderAnalytics();
  else if (name==='halloffame') renderHallOfFame();
  else if (name==='data') renderDataPage();
}

function openModal(id) {
  document.getElementById(id).classList.add('open');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
}

function toast(msg, type='info') {
  const tc = document.getElementById('toastContainer');
  const icons = { success:'✅', error:'❌', info:'ℹ️', warn:'⚠️' };
  const t = document.createElement('div');
  t.className = `toast toast-${type}`;
  t.innerHTML = `<span class="toast-icon">${icons[type]||'ℹ️'}</span><span>${msg}</span>`;
  tc.appendChild(t);
  setTimeout(()=>t.classList.add('show'),10);
  setTimeout(()=>{ t.classList.remove('show'); setTimeout(()=>t.remove(),350); },3500);
}

function confirm2(icon,title,msg,cb) {
  document.getElementById('confirmIcon').textContent=icon;
  document.getElementById('confirmTitle').textContent=title;
  document.getElementById('confirmMsg').textContent=msg;
  const btn = document.getElementById('confirmBtn');
  btn.onclick = ()=>{ closeModal('confirmModal'); cb(); };
  openModal('confirmModal');
}

function toggleTheme() {
  const html = document.documentElement;
  const isDark = html.dataset.theme === 'dark';
  html.dataset.theme = isDark ? 'light' : 'dark';
  document.getElementById('themeBtn').textContent = isDark ? '☀️' : '🌙';
  db.theme = html.dataset.theme;
  save();
}

function toggleMobileNav() {
  document.getElementById('navTabs').classList.toggle('open');
}

function toggleScoreFields() {
  const s = document.getElementById('matchStatus').value;
  document.getElementById('scoreFields').style.display = s==='finished'?'block':'none';
}

function populateSeasonSelects() {
  const selects = ['matchSeason','matchSeasonFilter','predSeasonFilter','analyticsSeasonFilter'];
  for (const id of selects) {
    const el = document.getElementById(id);
    if (!el) continue;
    const hasAll = el.querySelector('option[value=""]');
    const val = el.value;
    el.innerHTML = (hasAll ? '<option value="">All Seasons</option>' : '') +
      db.seasons.map(s=>`<option value="${s.id}">${s.name}</option>`).join('');
    el.value = val || '';
  }
  // match season default to current
  const ms = document.getElementById('matchSeason');
  if (ms && !ms.value) ms.value = db.currentSeason;
}

function pct(v) { return v.toFixed(1)+'%'; }
function initials(name) { return name.split(' ').map(w=>w[0]||'').join('').substring(0,2).toUpperCase(); }

// ==========================================
// DASHBOARD
// ==========================================
function renderDashboard() {
  populateSeasonSelects();
  renderSeasonBadges();

  const allStats = getAllUserStats();
  const totalMatches = db.matches.length;
  const finishedMatches = db.matches.filter(m=>m.status==='finished').length;
  const upcomingMatches = db.matches.filter(m=>m.status==='upcoming').length;
  const totalPreds = Object.values(db.predictions).reduce((a,pmap)=>a+Object.keys(pmap).length,0);

  // Hero stats
  document.getElementById('heroStats').innerHTML = [
    {val:totalMatches,lbl:'Total Matches'},
    {val:finishedMatches,lbl:'Finished'},
    {val:upcomingMatches,lbl:'Upcoming'},
    {val:totalPreds,lbl:'Predictions'},
  ].map(s=>`<div class="hero-stat"><div class="hero-stat-val">${s.val}</div><div class="hero-stat-lbl">${s.lbl}</div></div>`).join('');

  // Stat cards
  const sorted = [...allStats].sort((a,b)=>b.stats.outRate-a.stats.outRate);
  const best = sorted[0];
  const worst = sorted[sorted.length-1];
  const avgOutRate = allStats.reduce((a,x)=>a+x.stats.outRate,0)/allStats.length;
  const avgExact = allStats.reduce((a,x)=>a+x.stats.exactRate,0)/allStats.length;

  document.getElementById('dashStats').innerHTML = `
    <div class="card card-sm">
      <div class="card-title">🏆 Best Predictor</div>
      <div class="stat-value stat-accent" style="font-size:28px">${best?best.user.name:'—'}</div>
      <div class="stat-label">${best?pct(best.stats.outRate)+' win rate':'—'}</div>
    </div>
    <div class="card card-sm">
      <div class="card-title">📉 Worst Predictor</div>
      <div class="stat-value" style="font-size:28px;color:var(--loss)">${worst?worst.user.name:'—'}</div>
      <div class="stat-label">${worst?pct(worst.stats.outRate)+' win rate':'—'}</div>
    </div>
    <div class="card card-sm">
      <div class="card-title">📊 Avg Outcome Rate</div>
      <div class="stat-value stat-accent">${pct(avgOutRate)}</div>
      <div class="stat-label">across all players</div>
    </div>
    <div class="card card-sm">
      <div class="card-title">🎯 Avg Exact Rate</div>
      <div class="stat-value" style="color:var(--accent2)">${pct(avgExact)}</div>
      <div class="stat-label">across all players</div>
    </div>
  `;

  // Mini leaderboards
  renderMiniLeaderboard('dashOutcomeBoard', sorted.slice(0,5), 'outcome');
  const sortedExact = [...allStats].sort((a,b)=>b.stats.exactRate-a.stats.exactRate);
  renderMiniLeaderboard('dashExactBoard', sortedExact.slice(0,5), 'exact');

  // Recent matches (last 6)
  const recent = [...db.matches].sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,6);
  document.getElementById('dashRecentMatches').innerHTML = recent.length
    ? recent.map(renderMatchCard).join('')
    : `<div class="empty-state" style="grid-column:1/-1"><div class="es-icon">⚽</div><div class="es-title">No matches yet</div><div class="es-msg">Create your first match to get started</div></div>`;
}

function renderSeasonBadges() {
  document.getElementById('seasonBadges').innerHTML = db.seasons.map(s=>
    `<div class="season-badge ${s.id===db.currentSeason?'active-season':''}" onclick="setCurrentSeason('${s.id}')">${s.name}</div>`
  ).join('');
}

function setCurrentSeason(id) {
  db.currentSeason = id;
  save();
  renderDashboard();
}

function renderMiniLeaderboard(containerId, data, type) {
  const el = document.getElementById(containerId);
  if (!data.length) { el.innerHTML='<div class="empty-state" style="padding:20px"><div class="es-msg">No data yet</div></div>'; return; }
  el.innerHTML = data.map((d,i)=>{
    const rate = type==='outcome' ? d.stats.outRate : d.stats.exactRate;
    const wins = type==='outcome' ? d.stats.outWins : d.stats.exactWins;
    const losses = type==='outcome' ? d.stats.outLosses : d.stats.exactLosses;
    return `<div class="lb-row">
      <div class="lb-rank"><span class="rank-badge rank-${i<3?i+1:'other'}">${i+1}</span></div>
      <div class="lb-user">${escHtml(d.user.name)}</div>
      <div class="lb-stat text-win">${wins}W</div>
      <div class="lb-stat text-loss">${losses}L</div>
      <div class="lb-bar-wrap"><div class="lb-bar ${type==='exact'?'lb-bar-exact':''}" style="width:${Math.min(rate,100)}%"></div></div>
      <div class="lb-rate" style="color:${type==='exact'?'var(--accent2)':'var(--accent)'}">${pct(rate)}</div>
    </div>`;
  }).join('');
}

// ==========================================
// MATCHES
// ==========================================
function renderMatches() {
  populateSeasonSelects();
  const search = (document.getElementById('matchSearch')||{value:''}).value.toLowerCase();
  const statusF = (document.getElementById('matchStatusFilter')||{value:''}).value;
  const seasonF = (document.getElementById('matchSeasonFilter')||{value:''}).value;

  let matches = [...db.matches].sort((a,b)=>new Date(b.date)-new Date(a.date));
  if (search) matches = matches.filter(m=>m.homeTeam.toLowerCase().includes(search)||m.awayTeam.toLowerCase().includes(search));
  if (statusF) matches = matches.filter(m=>m.status===statusF);
  if (seasonF) matches = matches.filter(m=>matchInSeason(m, seasonF));

  const grid = document.getElementById('matchesGrid');
  if (!grid) return;
  grid.innerHTML = matches.length
    ? matches.map(renderMatchCard).join('')
    : `<div class="empty-state" style="grid-column:1/-1"><div class="es-icon">⚽</div><div class="es-title">No matches found</div><div class="es-msg">Add your first match using the button above</div></div>`;
}

function renderMatchCard(m) {
  const dist = getPredDist(m.id);
  const seasonName = (db.seasons.find(s=>s.id===m.seasonId)||{name:''}).name;
  const dateStr = m.date ? new Date(matchTimeMs(m)).toLocaleDateString('en-GB',{timeZone:'Asia/Tehran',weekday:'short',day:'numeric',month:'short',year:'numeric'}) : '—';
  const hPct = dist.total>0 ? Math.round(dist.home/dist.total*100) : 0;
  const dPct = dist.total>0 ? Math.round(dist.draw/dist.total*100) : 0;
  const aPct = dist.total>0 ? Math.round(dist.away/dist.total*100) : 0;

  // Odds pills (Part 3)
  const o = m.odds || {};
  const gl = o.goalLine || 2.5;
  const oddsPills = (o.home || o.draw || o.away) ? `
    <div class="odds-row">
      ${o.home  > 0 ? `<div class="odds-pill"><div class="odds-pill-val">${o.home.toFixed(2)}</div><div class="odds-pill-lbl">Home</div></div>` : ''}
      ${o.draw  > 0 ? `<div class="odds-pill"><div class="odds-pill-val">${o.draw.toFixed(2)}</div><div class="odds-pill-lbl">Draw</div></div>` : ''}
      ${o.away  > 0 ? `<div class="odds-pill"><div class="odds-pill-val">${o.away.toFixed(2)}</div><div class="odds-pill-lbl">Away</div></div>` : ''}
      ${o.bttsYes > 0 ? `<div class="odds-pill"><div class="odds-pill-val">${o.bttsYes.toFixed(2)}</div><div class="odds-pill-lbl">BTTS Y</div></div>` : ''}
      ${o.over  > 0 ? `<div class="odds-pill"><div class="odds-pill-val">${o.over.toFixed(2)}</div><div class="odds-pill-lbl">O${gl}</div></div>` : ''}
      ${o.under > 0 ? `<div class="odds-pill"><div class="odds-pill-val">${o.under.toFixed(2)}</div><div class="odds-pill-lbl">U${gl}</div></div>` : ''}
    </div>` : '';

  // Bet count for this match
  const matchBets = db.bets && db.bets[m.id] ? Object.values(db.bets[m.id]).flat() : [];
  const pendingBets = matchBets.filter(b=>b.status==='pending').length;
  const settledBets = matchBets.filter(b=>b.status==='won'||b.status==='lost').length;
  const isSettled = m.status==='finished' && matchBets.length > 0 && pendingBets === 0;

  return `<div class="match-card status-${m.status}" style="position:relative">
    ${isSettled ? '<span class="match-settled-badge">✓ SETTLED</span>' : ''}
    <div class="match-header">
      <div class="match-meta">${dateStr}${seasonName?' · '+escHtml(seasonName):''}${m.category?' · '+escHtml(m.category):''}</div>
      <span class="match-status-badge">${m.status==='finished'?'✓ Finished':'⏳ Upcoming'}</span>
    </div>
    <div class="match-body">
      <div class="match-teams">
        <div class="team-info">
          <div class="team-emoji">${m.homeEmoji||'🟢'}</div>
          <div class="team-name">${escHtml(m.homeTeam)}</div>
        </div>
        <div>
          <div class="match-vs">VS</div>
          ${m.status==='finished'
            ? `<div class="match-score">${m.homeScore} – ${m.awayScore}</div>`
            : `<div class="match-score tbd">TBD</div>`}
        </div>
        <div class="team-info">
          <div class="team-emoji">${m.awayEmoji||'🔵'}</div>
          <div class="team-name">${escHtml(m.awayTeam)}</div>
        </div>
      </div>
      ${oddsPills}
    </div>
    <div class="match-footer">
      <div class="prediction-dist" title="Prediction distribution">
        <div class="pred-dist-item"><span class="pred-dist-label">HOME</span><span class="pred-dist-pct pred-dist-home">${hPct}%</span></div>
        <div class="pred-dist-item"><span class="pred-dist-label">DRAW</span><span class="pred-dist-pct pred-dist-draw">${dPct}%</span></div>
        <div class="pred-dist-item"><span class="pred-dist-label">AWAY</span><span class="pred-dist-pct pred-dist-away">${aPct}%</span></div>
        ${matchBets.length > 0 ? `<div class="pred-dist-item"><span class="pred-dist-label">BETS</span><span class="pred-dist-pct" style="color:var(--gold)">${matchBets.length}</span></div>` : ''}
      </div>
      <div class="flex gap-8">
        ${(!window.Auth || Auth.isAdmin() || (window.SeasonAccess && SeasonAccess.canManageMatch(m))) ? `<button class="btn-icon" title="Edit Match" onclick="editMatch('${m.id}')">✏️</button>` : ''}
        ${(!window.Auth || Auth.isAdmin() || (window.SeasonAccess && SeasonAccess.canManageMatch(m))) && m.status==='upcoming' ? `<button class="odds-edit-btn" onclick="openQuickOdds('${m.id}')">📊 Odds</button>` : ''}
        <button class="btn-icon" title="Predict (up to 3 per user)" onclick="openMultiPredModal('${m.id}')">📝</button>
        <button class="bet-match-btn" title="Place Bets" onclick="openBetModal('${m.id}')">💰 Bet</button>
        ${(!window.Auth || Auth.isAdmin() || (window.SeasonAccess && SeasonAccess.canManageMatch(m))) && m.status==='finished' && matchBets.length > 0 ? `<button class="odds-edit-btn" style="background:rgba(0,230,118,0.1);border-color:rgba(0,230,118,0.3);color:var(--accent)" onclick="openSettlementPanel('${m.id}')">⚡ Settle</button>` : ''}
        ${(!window.Auth || Auth.isAdmin() || (window.SeasonAccess && SeasonAccess.canManageMatch(m))) ? `<button class="btn-icon" title="Delete" onclick="deleteMatch('${m.id}')" style="color:var(--loss)">🗑️</button>` : ''}
      </div>
    </div>
  </div>`;
}

function saveMatch() {
  const id = document.getElementById('editMatchId').value;
  const homeTeam = document.getElementById('homeTeam').value.trim();
  const awayTeam = document.getElementById('awayTeam').value.trim();
  const matchDateRaw = document.getElementById('matchDate').value;
  // Input is Tehran wall time; store the absolute instant (ISO-UTC).
  const matchDate = (window.Clock && Clock.fromTehranInput) ? Clock.fromTehranInput(matchDateRaw) : matchDateRaw;
  const status = document.getElementById('matchStatus').value;
  const category = document.getElementById('matchCategory').value.trim();
  const homeEmoji = document.getElementById('homeEmoji').value.trim();
  const awayEmoji = document.getElementById('awayEmoji').value.trim();
  const seasonId = document.getElementById('matchSeason').value || db.currentSeason;

  if (!homeTeam || !awayTeam) { toast('Please enter both team names','warn'); return; }

  const homeScore = status==='finished' ? parseInt(document.getElementById('homeScore').value)||0 : null;
  const awayScore = status==='finished' ? parseInt(document.getElementById('awayScore').value)||0 : null;

  // Collect odds (Part 2)
  const odds = {
    home:  parseFloat(document.getElementById('oddsHome').value)  || 0,
    draw:  parseFloat(document.getElementById('oddsDraw').value)  || 0,
    away:  parseFloat(document.getElementById('oddsAway').value)  || 0,
    over:  parseFloat(document.getElementById('oddsOver').value)  || 0,
    under: parseFloat(document.getElementById('oddsUnder').value) || 0,
    bttsYes: parseFloat(document.getElementById('oddsBttsYes').value) || 0,
    bttsNo:  parseFloat(document.getElementById('oddsBttsNo').value)  || 0,
    goalLine: parseFloat(document.getElementById('oddsGoalLine').value) || 2.5,
  };

  if (id) {
    const m = db.matches.find(m=>m.id===id);
    if (m) {
      const wasUpcoming = m.status === 'upcoming';
      Object.assign(m, {homeTeam,awayTeam,date:matchDate,status,category,homeEmoji,awayEmoji,seasonId,homeScore,awayScore,odds});
      // AUTO-SETTLE: if match just became finished, settle all pending bets
      if (wasUpcoming && status === 'finished') {
        const settled = settleBetsForMatch(m);
        if (settled > 0) toast(`⚡ Auto-settled ${settled} bet${settled>1?'s':''} ✓`, 'success');
      }
    }
    toast('Match updated ✓','success');
  } else {
    const nm = { id:'m'+Date.now(), homeTeam, awayTeam, date:matchDate, status, category, homeEmoji, awayEmoji, seasonId, homeScore, awayScore, odds };
    db.matches.push(nm);
    // AUTO-SETTLE if added directly as finished
    if (status === 'finished') settleBetsForMatch(nm);
    toast('Match added ✓','success');
  }

  save();
  closeModal('addMatchModal');
  renderPage(getCurrentPage());
}

function editMatch(id) {
  const m = db.matches.find(m=>m.id===id);
  if (!m) return;
  populateSeasonSelects();
  document.getElementById('matchModalTitle').textContent = 'EDIT MATCH';
  document.getElementById('editMatchId').value = m.id;
  document.getElementById('homeTeam').value = m.homeTeam;
  document.getElementById('awayTeam').value = m.awayTeam;
  document.getElementById('matchDate').value = (window.Clock && Clock.toTehranInputValue) ? Clock.toTehranInputValue(m.date) : (m.date||'');
  document.getElementById('matchStatus').value = m.status;
  document.getElementById('matchCategory').value = m.category||'';
  document.getElementById('homeEmoji').value = m.homeEmoji||'';
  document.getElementById('awayEmoji').value = m.awayEmoji||'';
  document.getElementById('matchSeason').value = m.seasonId||db.currentSeason;
  // populate odds (Part 2)
  const o = m.odds || {};
  document.getElementById('oddsHome').value     = o.home     || '';
  document.getElementById('oddsDraw').value     = o.draw     || '';
  document.getElementById('oddsAway').value     = o.away     || '';
  document.getElementById('oddsOver').value     = o.over     || '';
  document.getElementById('oddsUnder').value    = o.under    || '';
  document.getElementById('oddsBttsYes').value  = o.bttsYes  || '';
  document.getElementById('oddsBttsNo').value   = o.bttsNo   || '';
  document.getElementById('oddsGoalLine').value = o.goalLine || '2.5';
  toggleScoreFields();
  if (m.status==='finished') {
    document.getElementById('homeScore').value = m.homeScore??0;
    document.getElementById('awayScore').value = m.awayScore??0;
  }
  openModal('addMatchModal');
}

function deleteMatch(id) {
  const m = db.matches.find(m=>m.id===id);
  if (!m) return;
  confirm2('🗑️','Delete Match',`Delete "${m.homeTeam} vs ${m.awayTeam}"? Predictions, expert picks and bets for this match are removed and pending stakes are refunded.`,()=>{
    // Refund every pending stake (Users store + per-season bet stores).
    const refundFrom = (store) => {
      const byUser = (store || {})[id] || {};
      for (const uid in byUser) {
        const user = db.users.find(u => u.id === uid);
        (Array.isArray(byUser[uid]) ? byUser[uid] : [byUser[uid]]).forEach(bet => {
          if (user && bet && bet.status === 'pending' && typeof bet.stake === 'number')
            user.balance = parseFloat((user.balance + bet.stake).toFixed(2));
        });
      }
    };
    refundFrom(db.bets);
    if (db.seasonBets) for (const season in db.seasonBets) refundFrom(db.seasonBets[season]);
    db.matches = db.matches.filter(x=>x.id!==id);
    delete db.predictions[id];
    if (db.bets) delete db.bets[id];
    if (db.seasonPredictions) for (const season in db.seasonPredictions) delete db.seasonPredictions[season][id];
    if (db.seasonBets) for (const season in db.seasonBets) delete db.seasonBets[season][id];
    if (db.predSubmissions) for (const season in db.predSubmissions) delete db.predSubmissions[season][id];
    save();
    toast('Match deleted — pending stakes refunded','warn');
    renderPage(getCurrentPage());
  });
}

// ==========================================
// PREDICTIONS TABLE
// ==========================================
function renderPredictionTable() {
  populateSeasonSelects();
  const search = (document.getElementById('predSearch')||{value:''}).value.toLowerCase();
  const statusF = (document.getElementById('predStatusFilter')||{value:''}).value;
  const seasonF = (document.getElementById('predSeasonFilter')||{value:''}).value;

  let matches = [...db.matches].sort((a,b)=>new Date(b.date)-new Date(a.date));
  if (search) matches = matches.filter(m=>m.homeTeam.toLowerCase().includes(search)||m.awayTeam.toLowerCase().includes(search));
  if (statusF) matches = matches.filter(m=>m.status===statusF);
  if (seasonF) matches = matches.filter(m=>matchInSeason(m, seasonF));

  const wrap = document.getElementById('predTableWrap');
  if (!wrap) return;
  if (!matches.length) { wrap.innerHTML='<div class="empty-state"><div class="es-icon">📝</div><div class="es-title">No matches</div><div class="es-msg">Add matches to start predicting</div></div>'; return; }

  let html = `<div class="table-wrap"><table>
    <thead><tr>
      <th>Match</th>
      <th>Date</th>
      <th>Status</th>`;
  for (const u of db.users) html += `<th style="min-width:80px">${escHtml(u.name.length>8?u.name.substring(0,8)+'…':u.name)}</th>`;
  html += `</tr></thead><tbody>`;

  for (const m of matches) {
    const actualOut = m.status==='finished' ? getActualOutcome(m) : null;
    html += `<tr>
      <td><strong>${escHtml(m.homeTeam)} vs ${escHtml(m.awayTeam)}</strong></td>
      <td style="color:var(--text-secondary);white-space:nowrap">${m.date?new Date(matchTimeMs(m)).toLocaleDateString('en-GB',{timeZone:'Asia/Tehran',day:'numeric',month:'short'}):'—'}</td>
      <td>${m.status==='finished'?`<span class="stat-chip chip-green">✓ ${m.homeScore}-${m.awayScore}</span>`:`<span class="stat-chip chip-blue">Upcoming</span>`}</td>`;

    for (const u of db.users) {
      const rawPred = (db.predictions[m.id]||{})[u.id];
      const arr = Array.isArray(rawPred) ? rawPred : (rawPred ? [rawPred] : []);
      const isLocked = m.status === 'finished' || (m.date && realNowMs() > matchTimeMs(m));

      // PART 1 — PREDICTION PRIVACY: a regular user cannot see a VIP user's
      // predictions for an upcoming match until they have fully submitted all
      // of their own required predictions for that same match.
      if (window.Auth && Auth.shouldHidePrediction(m.id, u.id)) {
        html += `<td>${Auth.lockedCellHtml(m.id)}</td>`;
        continue;
      }
      // Only admins (or the owner) may add/edit predictions for a column.
      const canEdit = !window.Auth || Auth.canEditUser(u.id);

      if (!arr.length) {
        html += `<td>${canEdit ? `<button class="mpred-add" onclick="openMultiPredModal('${m.id}','${u.id}')">+ Add</button>` : '<span class="mpred-empty">—</span>'}</td>`;
        continue;
      }
      let cellHtml = `<div class="mpred-cell">`;
      for (let i=0; i<arr.length; i++) {
        const p = arr[i];
        const label = mpSlotLabel(p);
        let slotCls = 'mpred-pending';
        if (actualOut !== null) {
          const ok = mpEvalPred(p, m);
          slotCls = ok ? 'mpred-correct' : 'mpred-wrong';
        }
        cellHtml += `<span class="${slotCls} mpred-slot" title="P${i+1}: ${label}"><span class="mpred-slot-num">#${i+1}</span>${label}</span>`;
      }
      if (arr.length < 3 && !isLocked && canEdit) {
        cellHtml += `<span class="mpred-add" onclick="openMultiPredModal('${m.id}','${u.id}')">+</span>`;
      }
      if (!isLocked && canEdit) {
        cellHtml += `<span class="mpred-add" style="margin-top:1px" onclick="openMultiPredModal('${m.id}','${u.id}')">✏️</span>`;
      }
      cellHtml += `</div>`;
      html += `<td>${cellHtml}</td>`;
    }
    html += `</tr>`;
  }
  html += `</tbody></table></div>`;
  wrap.innerHTML = html;
}

// ==========================================
// PREDICTION MODAL
// ==========================================
let currentPredMatchId = null;
let currentPredUserId = null;
let currentPredData = {};

function openPredModal(matchId, userId) {
  currentPredMatchId = matchId;
  currentPredUserId = userId || null;
  currentPredData = {};

  const m = db.matches.find(m=>m.id===matchId);
  if (!m) return;

  let html = `<div class="mb-16">
    <div style="display:flex;align-items:center;justify-content:center;gap:16px;padding:16px;background:var(--bg-primary);border-radius:var(--radius-sm);margin-bottom:16px">
      <div style="text-align:center"><div style="font-size:32px">${m.homeEmoji||'🟢'}</div><div class="font-condensed fw-bold">${escHtml(m.homeTeam)}</div></div>
      <div class="font-display" style="font-size:24px;color:var(--text-muted)">VS</div>
      <div style="text-align:center"><div style="font-size:32px">${m.awayEmoji||'🔵'}</div><div class="font-condensed fw-bold">${escHtml(m.awayTeam)}</div></div>
    </div>
  </div>`;

  const usersToShow = userId ? [db.users.find(u=>u.id===userId)] : db.users;

  for (const u of usersToShow) {
    if (!u) continue;
    const existing = (db.predictions[matchId]||{})[u.id] || {};
    currentPredData[u.id] = { outcome: existing.outcome||null, homeGoals: existing.homeGoals??0, awayGoals: existing.awayGoals??0, risk: existing.risk||null };

    html += `<div style="background:var(--bg-primary);border-radius:var(--radius-sm);padding:16px;margin-bottom:12px">
      <div class="font-condensed fw-bold mb-8" style="font-size:15px;color:var(--text-secondary)">👤 ${escHtml(u.name)}</div>
      <div class="form-label mb-8">Match Outcome</div>
      <div class="outcome-group" id="og_${u.id}">
        <button class="outcome-btn ${existing.outcome==='home'?'selected-home':''}" onclick="selectOutcome('${u.id}','home')">
          <span class="ob-icon">${m.homeEmoji||'🟢'}</span>
          <span>${escHtml(m.homeTeam)}</span>
        </button>
        <button class="outcome-btn ${existing.outcome==='draw'?'selected-draw':''}" onclick="selectOutcome('${u.id}','draw')">
          <span class="ob-icon">🤝</span>
          <span>Draw</span>
        </button>
        <button class="outcome-btn ${existing.outcome==='away'?'selected-away':''}" onclick="selectOutcome('${u.id}','away')">
          <span class="ob-icon">${m.awayEmoji||'🔵'}</span>
          <span>${escHtml(m.awayTeam)}</span>
        </button>
      </div>
      <div class="form-label mt-12 mb-8">Exact Score Prediction</div>
      <div class="score-input-row">
        <div>
          <input type="number" class="score-input" id="hg_${u.id}" min="0" max="20" value="${existing.homeGoals??0}" oninput="updateScorePred('${u.id}')">
          <span class="score-team-label">${escHtml(m.homeTeam)}</span>
        </div>
        <div class="score-dash">:</div>
        <div>
          <input type="number" class="score-input" id="ag_${u.id}" min="0" max="20" value="${existing.awayGoals??0}" oninput="updateScorePred('${u.id}')">
          <span class="score-team-label">${escHtml(m.awayTeam)}</span>
        </div>
      </div>
      <div class="form-label mt-12 mb-8">Risk Level</div>
      <div class="risk-group" id="rg_${u.id}">
        <button class="risk-btn ${existing.risk==='high'?'selected-high':''}" onclick="selectRisk('${u.id}','high')">
          <span class="rb-icon">🔴</span><span>High</span>
        </button>
        <button class="risk-btn ${existing.risk==='mid'?'selected-mid':''}" onclick="selectRisk('${u.id}','mid')">
          <span class="rb-icon">🟡</span><span>Mid</span>
        </button>
        <button class="risk-btn ${existing.risk==='low'?'selected-low':''}" onclick="selectRisk('${u.id}','low')">
          <span class="rb-icon">🟢</span><span>Low</span>
        </button>
      </div>
    </div>`;
  }

  document.getElementById('predModalBody').innerHTML = html;
  openModal('predModal');
}

function openPredModalForUser(matchId, userId) {
  openPredModal(matchId, userId);
}

function selectOutcome(userId, outcome) {
  if (!currentPredData[userId]) currentPredData[userId] = { outcome:null, homeGoals:0, awayGoals:0, risk:null };
  currentPredData[userId].outcome = outcome;

  const group = document.getElementById('og_'+userId);
  if (!group) return;
  group.querySelectorAll('.outcome-btn').forEach(b=>b.className='outcome-btn');
  const btns = group.querySelectorAll('.outcome-btn');
  const map = { home:0, draw:1, away:2 };
  const cls = { home:'selected-home', draw:'selected-draw', away:'selected-away' };
  if (btns[map[outcome]]) btns[map[outcome]].className = 'outcome-btn '+cls[outcome];
}

function selectRisk(userId, risk) {
  if (!currentPredData[userId]) currentPredData[userId] = { outcome:null, homeGoals:0, awayGoals:0, risk:null };
  currentPredData[userId].risk = risk;

  const group = document.getElementById('rg_'+userId);
  if (!group) return;
  group.querySelectorAll('.risk-btn').forEach(b=>b.className='risk-btn');
  const btns = group.querySelectorAll('.risk-btn');
  const map = { high:0, mid:1, low:2 };
  const cls = { high:'selected-high', mid:'selected-mid', low:'selected-low' };
  if (btns[map[risk]]) btns[map[risk]].className = 'risk-btn '+cls[risk];
}

function updateScorePred(userId) {
  if (!currentPredData[userId]) currentPredData[userId] = { outcome:null, homeGoals:0, awayGoals:0 };
  const hg = parseInt(document.getElementById('hg_'+userId)?.value)||0;
  const ag = parseInt(document.getElementById('ag_'+userId)?.value)||0;
  currentPredData[userId].homeGoals = hg;
  currentPredData[userId].awayGoals = ag;
}

function savePrediction() {
  const matchId = currentPredMatchId;
  if (!matchId) return;
  if (!db.predictions[matchId]) db.predictions[matchId] = {};

  let saved = 0;
  for (const uid in currentPredData) {
    const d = currentPredData[uid];
    // read latest score inputs
    const hg = parseInt(document.getElementById('hg_'+uid)?.value)||0;
    const ag = parseInt(document.getElementById('ag_'+uid)?.value)||0;
    db.predictions[matchId][uid] = { outcome: d.outcome, homeGoals: hg, awayGoals: ag, risk: d.risk||null };
    saved++;
  }

  save();
  closeModal('predModal');
  toast(`${saved} prediction(s) saved ✓`, 'success');
  renderPage(getCurrentPage());
}

// ==========================================
// USER MANAGEMENT
// ==========================================
function generateUserId() {
  const ids = new Set(db.users.map(u => u.id));
  let n = 0;
  while (ids.has('u' + n)) n++;
  return 'u' + n;
}

function getActiveUserCount() {
  return db.users.filter(u => {
    for (const mid in db.predictions) {
      if ((db.predictions[mid][u.id] || []).length > 0) return true;
    }
    for (const mid in (db.bets || {})) {
      if ((db.bets[mid][u.id] || []).length > 0) return true;
    }
    return false;
  }).length;
}

function openAddUserModal() {
  document.getElementById('umModalTitle').textContent = 'ADD USER';
  document.getElementById('umUserNameInput').value = '';
  document.getElementById('umUserId').value = '';
  document.getElementById('umSaveBtn').textContent = '+ Add User';
  openModal('userManageModal');
  setTimeout(() => document.getElementById('umUserNameInput').focus(), 100);
}

function openEditUserModal(uid) {
  const user = db.users.find(u => u.id === uid);
  if (!user) return;
  document.getElementById('umModalTitle').textContent = 'EDIT USER';
  document.getElementById('umUserNameInput').value = user.name;
  document.getElementById('umUserId').value = uid;
  document.getElementById('umSaveBtn').textContent = '💾 Save Changes';
  openModal('userManageModal');
  setTimeout(() => document.getElementById('umUserNameInput').focus(), 100);
}

function saveUserManage() {
  const name = document.getElementById('umUserNameInput').value.trim();
  if (!name) return;
  const uid = document.getElementById('umUserId').value;
  if (uid) {
    const user = db.users.find(u => u.id === uid);
    if (user) user.name = name;
  } else {
    const newId = generateUserId();
    db.users.push({ id: newId, name, balance: 100, initialBalance: 100, role: 'regular' });
    db.userManagement = true;
  }
  save();
  closeModal('userManageModal');
  renderUsers();
}

function openDeleteUserModal(uid) {
  const user = db.users.find(u => u.id === uid);
  if (!user) return;
  document.getElementById('udUserName').textContent = user.name;
  document.getElementById('udUserId').value = uid;
  openModal('userDeleteModal');
}

function _doDeleteUser(uid, withData) {
  // Full cleanup always: predictions, bets, wallet (with the profile),
  // expert/season stores, submissions, achievements and the login account.
  const wipeFrom = (store) => {
    if (!store) return;
    for (const mid in store) if (store[mid]) delete store[mid][uid];
  };
  wipeFrom(db.predictions);
  wipeFrom(db.bets);
  if (db.seasonPredictions) for (const season in db.seasonPredictions) wipeFrom(db.seasonPredictions[season]);
  if (db.seasonBets) for (const season in db.seasonBets) wipeFrom(db.seasonBets[season]);
  if (db.predSubmissions) for (const season in db.predSubmissions) wipeFrom(db.predSubmissions[season]);
  // Season ownership: owned seasons become admin-managed, never orphaned.
  (db.seasons || []).forEach(season => { if (season.ownerId === uid) delete season.ownerId; });
  (db.matches || []).forEach(m => { if (m.createdBy === uid) delete m.createdBy; });
  db.users = db.users.filter(u => u.id !== uid);
  db.userManagement = true;
  save();
  if (window.Achievements && window.Achievements.removeUser) window.Achievements.removeUser(uid);
  else {
    try {
      const ach = JSON.parse(localStorage.getItem('footballiq_achievements') || '{}');
      delete ach[uid];
      localStorage.setItem('footballiq_achievements', JSON.stringify(ach));
    } catch(e) {}
  }
  if (window.Auth && window.Auth.removeAccountsForUser) window.Auth.removeAccountsForUser(uid);
  closeModal('userDeleteModal');
  toast('User and all their data deleted','warn');
  renderUsers();
}

// ==========================================
// USERS PAGE
// ==========================================
function renderUsers() {
  const total = db.users.length;
  const active = getActiveUserCount();
  const isAdmin = !window.Auth || Auth.isAdmin();
  const vipCount = db.users.filter(u => u.role === 'vip').length;
  document.getElementById('usersPageActions').innerHTML =
    `<div class="users-stats-bar">
      <div class="users-stats-bar-info">
        <span class="users-stat-chip">👥 Total: <strong>${total}</strong></span>
        <span class="users-stat-chip">✅ Active: <strong>${active}</strong></span>
        <span class="users-stat-chip">⭐ VIP: <strong>${vipCount}</strong></span>
      </div>
      ${isAdmin ? `<button class="btn btn-primary" style="padding:6px 16px;font-size:13px" onclick="openAddUserModal()">+ Add User</button>` : ''}
    </div>`;

  const allStats = getAllUserStats();
  const sorted = [...allStats].sort((a,b)=>b.stats.outRate-a.stats.outRate);
  const bestId = sorted[0]?.user.id;
  const worstId = sorted[sorted.length-1]?.user.id;

  document.getElementById('usersGrid').innerHTML = allStats.map(({user,stats})=>{
    const isBest = user.id===bestId && stats.total>0;
    const isWorst = user.id===worstId && stats.total>0 && user.id!==bestId;
    const streakHtml = stats.currentWinStreak>1 ? `<span class="streak streak-win">🔥 ${stats.currentWinStreak} win streak</span>`
      : stats.currentLossStreak>1 ? `<span class="streak streak-loss">❄️ ${stats.currentLossStreak} loss streak</span>` : '';
    const isVip = user.role === 'vip';
    const roleBadge = isVip
      ? `<span class="role-badge role-badge-vip">⭐ VIP</span>`
      : `<span class="role-badge role-badge-regular">👤 Regular</span>`;
    return `<div class="user-card ${isVip?'user-card-vip':''}" onclick="openUserProfile('${user.id}')">
      <div class="user-avatar">${initials(user.name)}${isBest?'<div class="user-crown">👑</div>':''}</div>
      <div class="user-name">
        ${escHtml(user.name)}
        ${isBest?`<span class="badge-best">BEST</span>`:''}
        ${isWorst?`<span class="badge-worst">WORST</span>`:''}
      </div>
      <div class="user-rank">${roleBadge} ${streakHtml || `${stats.points} pts · ${pct(stats.outRate)} outcome`}</div>
      <div class="user-stats-mini">
        <div class="user-stat-mini"><div class="user-stat-mini-val">${stats.total}</div><div class="user-stat-mini-lbl">Preds</div></div>
        <div class="user-stat-mini"><div class="user-stat-mini-val text-win">${stats.outWins}</div><div class="user-stat-mini-lbl">Wins</div></div>
        <div class="user-stat-mini"><div class="user-stat-mini-val" style="color:var(--gold)">${stats.exactWins}</div><div class="user-stat-mini-lbl">Exact</div></div>
        <div class="user-stat-mini"><div class="user-stat-mini-val" style="color:var(--accent2)">${stats.points}</div><div class="user-stat-mini-lbl">Pts</div></div>
        <div class="user-stat-mini"><div class="user-stat-mini-val text-accent">$${(user.balance??100).toFixed(0)}</div><div class="user-stat-mini-lbl">Wallet</div></div>
      </div>
      ${isAdmin ? `<div class="user-card-actions" onclick="event.stopPropagation()">
        <button class="btn-user-role" onclick="authSetUserRole('${user.id}','${isVip?'regular':'vip'}')">${isVip?'↓ Remove VIP':'⭐ Make VIP'}</button>
        <button class="btn-user-edit" onclick="openEditUserModal('${user.id}')">✏️ Edit</button>
        <button class="btn-user-delete" onclick="openDeleteUserModal('${user.id}')">🗑️ Delete</button>
      </div>` : ''}
    </div>`;
  }).join('');
}

function openUserProfile(userId) {
  const user = db.users.find(u=>u.id===userId);
  if (!user) return;
  const stats = getUserStats(userId);

  document.getElementById('usersGrid').classList.add('hidden');
  document.getElementById('userProfileSection').classList.remove('hidden');

  // Build history (supports up to 3 predictions per match — array-based)
  const finished = db.matches.filter(m=>m.status==='finished').sort((a,b)=>new Date(b.date)-new Date(a.date));
  let historyHtml = '';
  for (const m of finished) {
    const rawPred = (db.predictions[m.id]||{})[userId];
    const arr = Array.isArray(rawPred) ? rawPred : (rawPred ? [rawPred] : []);
    if (!arr.length) {
      historyHtml += `<div class="history-item"><div class="h-match">${escHtml(m.homeTeam)} vs ${escHtml(m.awayTeam)}</div><span class="h-outcome no-pred">No Prediction</span></div>`;
      continue;
    }
    const slotsHtml = arr.map((p, i) => {
      const ok = mpEvalPred(p, m);
      const label = mpSlotLabel(p);
      return `<span class="h-outcome ${ok?'correct-outcome':'wrong-outcome'}" title="Prediction #${i+1}">#${i+1} ${escHtml(label)}</span>`;
    }).join('');
    historyHtml += `<div class="history-item">
      <div class="h-match">${escHtml(m.homeTeam)} ${m.homeScore}–${m.awayScore} ${escHtml(m.awayTeam)}</div>
      <div class="h-pred">${slotsHtml}</div>
    </div>`;
  }

  document.getElementById('userProfileContent').innerHTML = `
    <div class="profile-header">
      <div class="profile-avatar-lg">${initials(user.name)}</div>
      <div>
        <div class="profile-name">${escHtml(user.name)}</div>
        <div class="text-secondary mt-8">${stats.points} points · ${pct(stats.outRate)} outcome rate · ${pct(stats.exactRate)} exact rate</div>
        <div class="flex gap-8 mt-12 flex-wrap">
          ${stats.currentWinStreak>1?`<span class="streak streak-win">🔥 ${stats.currentWinStreak} win streak</span>`:''}
          ${stats.currentLossStreak>1?`<span class="streak streak-loss">❄️ ${stats.currentLossStreak} loss streak</span>`:''}
          ${stats.maxWinStreak>1?`<span class="streak streak-win">Best streak: ${stats.maxWinStreak}</span>`:''}
        </div>
        <div class="mt-12">
          <button class="btn btn-sm btn-secondary" onclick="renameUser('${user.id}')">✏️ Rename</button>
        </div>
      </div>
    </div>

    <!-- WALLET STRIP -->
    <div class="wallet-profile-strip">
      <div class="wps-title">💰 Virtual Wallet <span class="wallet-demo-badge" style="margin-left:8px">🎮 Demo</span></div>
      <div class="wps-grid">
        <div class="wps-item">
          <div class="wps-val" style="color:var(--accent)">$${(user.balance??100).toFixed(2)}</div>
          <div class="wps-lbl">Current Balance</div>
        </div>
        <div class="wps-item">
          <div class="wps-val" style="color:var(--text-muted)">$${(user.initialBalance??100).toFixed(2)}</div>
          <div class="wps-lbl">Initial Balance</div>
        </div>
        <div class="wps-item">
          <div class="wps-val" style="color:var(--accent3)">$${(user.balance??100).toFixed(2)}</div>
          <div class="wps-lbl">Available Balance</div>
        </div>
      </div>
      <div style="margin-top:12px">
        <button class="btn btn-sm btn-primary" onclick="openWalletEditForUser('${user.id}')">⚙️ Edit Balance</button>
      </div>
    </div>

    <div class="grid-4 mb-24">
      <div class="card card-sm text-center">
        <div class="card-title">Total</div>
        <div class="stat-value stat-accent">${stats.total}</div>
        <div class="stat-label">predictions</div>
      </div>
      <div class="card card-sm text-center">
        <div class="card-title">Outcome</div>
        <div class="stat-value" style="color:var(--accent)">${pct(stats.outRate)}</div>
        <div class="stat-label">${stats.outWins}W / ${stats.outLosses}L</div>
      </div>
      <div class="card card-sm text-center">
        <div class="card-title">Exact Score</div>
        <div class="stat-value" style="color:var(--accent2)">${pct(stats.exactRate)}</div>
        <div class="stat-label">${stats.exactWins}W / ${stats.exactLosses}L</div>
      </div>
      <div class="card card-sm text-center">
        <div class="card-title">Points</div>
        <div class="stat-value text-gold">${stats.points}</div>
        <div class="stat-label">total points</div>
      </div>
    </div>

    <div class="section-title mb-0"><span class="icon">🎯</span> Multi-Prediction Stats <span style="font-size:10px;color:var(--text-muted);font-weight:400">(up to 3 per match)</span></div>
    <div class="mt-12 mb-24">${renderPredictionStatsCard(user.id)}</div>

    <div class="section-title mb-0"><span class="icon">📜</span> Prediction History</div>
    <div class="card" style="padding:0;margin-top:16px;max-height:400px;overflow-y:auto">
      ${historyHtml || '<div class="empty-state"><div class="es-msg">No finished match predictions yet</div></div>'}
    </div>

    <!-- PART 5: Tabbed betting/wallet section -->
    <div style="margin-top:24px">
      <div class="profile-tabs">
        <button class="ptab active" onclick="switchProfileTab('${user.id}','bethistory')">💰 Bet History</button>
        <button class="ptab" onclick="switchProfileTab('${user.id}','plhistory')">📊 P&L History</button>
        <button class="ptab" onclick="switchProfileTab('${user.id}','walletlog')">🏦 Wallet</button>
      </div>
      <div id="profileTabContent_${user.id}">${_buildProfileBetHistory(user.id)}</div>
    </div>
  `;
}

function closeUserProfile() {
  document.getElementById('userProfileSection').classList.add('hidden');
  document.getElementById('usersGrid').classList.remove('hidden');
}

function renameUser(userId) {
  const user = db.users.find(u=>u.id===userId);
  if (!user) return;
  const newName = prompt('Rename user:', user.name);
  if (newName && newName.trim()) {
    user.name = newName.trim();
    save();
    toast('User renamed ✓','success');
    openUserProfile(userId);
  }
}

// ==========================================
// RANKINGS PAGE
// ==========================================
function renderRankings() {
  const allStats = getAllUserStats();
  const sortedOut = [...allStats].sort((a,b)=>b.stats.outRate-a.stats.outRate||b.stats.outWins-a.stats.outWins);
  const sortedExact = [...allStats].sort((a,b)=>b.stats.exactRate-a.stats.exactRate||b.stats.exactWins-a.stats.exactWins);
  const sortedPts = [...allStats].sort((a,b)=>b.stats.points-a.stats.points);

  renderFullLeaderboard('fullOutcomeBoard', sortedOut, 'outcome');
  renderFullLeaderboard('fullExactBoard', sortedExact, 'exact');

  // Points board
  document.getElementById('pointsBoard').innerHTML = `<div class="table-wrap"><table>
    <thead><tr>
      <th>Rank</th><th>Player</th><th>Points</th><th>Outcome W</th><th>Exact W</th><th>Total Preds</th>
    </tr></thead>
    <tbody>
      ${sortedPts.map((d,i)=>`<tr>
        <td><span class="rank-badge rank-${i<3?i+1:'other'}">${i+1}</span></td>
        <td><strong>${escHtml(d.user.name)}</strong></td>
        <td><span class="font-display" style="font-size:20px;color:var(--gold)">${d.stats.points}</span></td>
        <td class="text-win">${d.stats.outWins}</td>
        <td style="color:var(--accent2)">${d.stats.exactWins}</td>
        <td class="text-secondary">${d.stats.total}</td>
      </tr>`).join('')}
    </tbody>
  </table></div>`;

  // SMART LEADERBOARD (Part — Multi-Prediction)
  renderSmartLeaderboard();
  // Part 6: dedicated Prediction Leaderboard (all 3 slots counted separately)
  renderPredictionLeaderboard();
}

function renderFullLeaderboard(containerId, data, type) {
  const el = document.getElementById(containerId);
  const header = el.querySelector('.leaderboard-header');
  const rows = data.map((d,i)=>{
    const rate = type==='outcome' ? d.stats.outRate : d.stats.exactRate;
    const wins = type==='outcome' ? d.stats.outWins : d.stats.exactWins;
    const losses = type==='outcome' ? d.stats.outLosses : d.stats.exactLosses;
    return `<div class="lb-row">
      <div class="lb-rank"><span class="rank-badge rank-${i<3?i+1:'other'}">${i+1}</span></div>
      <div class="lb-user">${escHtml(d.user.name)}</div>
      <div class="lb-stat text-win">${wins}W</div>
      <div class="lb-stat text-loss">${losses}L</div>
      <div class="lb-bar-wrap"><div class="lb-bar ${type==='exact'?'lb-bar-exact':''}" style="width:${Math.min(rate,100)}%"></div></div>
      <div class="lb-rate" style="color:${type==='exact'?'var(--accent2)':'var(--accent)'}">${pct(rate)}</div>
    </div>`;
  }).join('') || '<div class="empty-state" style="padding:24px"><div class="es-msg">No data yet</div></div>';
  el.innerHTML = '';
  if (header) el.appendChild(header);
  el.insertAdjacentHTML('beforeend', rows);
}


// Chart.js is lazy-loaded (self-hosted) only when a chart tab is first opened,
// so it no longer blocks the initial page load.
let _chartJsPromise = null;
function ensureChartJs() {
  if (typeof Chart !== 'undefined') return Promise.resolve();
  if (_chartJsPromise) return _chartJsPromise;
  _chartJsPromise = new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = 'vendor/chart.umd.min.js?v=4.4.1';
    sc.onload = () => resolve();
    sc.onerror = () => { _chartJsPromise = null; reject(new Error('Chart.js failed to load')); };
    document.head.appendChild(sc);
  });
  return _chartJsPromise;
}

// ==========================================
// ANALYTICS PAGE
// ==========================================
let chartInstances = {};

function renderAnalytics() {
  if (typeof Chart === 'undefined') {
    ensureChartJs().then(() => {
      if (document.getElementById('page-analytics')?.classList.contains('active')) renderAnalytics();
    }).catch(() => {});
    populateSeasonSelects();
    return;
  }
  populateSeasonSelects();
  const seasonF = (document.getElementById('analyticsSeasonFilter')||{value:''}).value;
  const allStats = getAllUserStats(seasonF||undefined);

  destroyChart('chartOutcome');
  destroyChart('chartExact');
  destroyChart('chartPoints');

  const labels = allStats.map(d=>d.user.name);
  const outRates = allStats.map(d=>d.stats.outRate.toFixed(1));
  const exactRates = allStats.map(d=>d.stats.exactRate.toFixed(1));
  const points = allStats.map(d=>d.stats.points);

  const isDark = document.documentElement.dataset.theme !== 'light';
  const gridColor = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';
  const tickColor = isDark ? '#8890aa' : '#4a5568';
  const baseOpts = (title,color)=>({
    responsive:true, maintainAspectRatio:false,
    plugins:{ legend:{display:false}, tooltip:{callbacks:{label:ctx=>`${ctx.parsed.y}${title.includes('%')?'%':' pts'}`}} },
    scales:{
      x:{ ticks:{color:tickColor,font:{family:'Barlow Condensed',size:11}}, grid:{color:gridColor} },
      y:{ ticks:{color:tickColor,font:{family:'Barlow Condensed',size:11}}, grid:{color:gridColor}, beginAtZero:true, max:title.includes('%')?100:undefined }
    }
  });

  chartInstances['chartOutcome'] = new Chart(document.getElementById('chartOutcome'),{
    type:'bar', data:{ labels, datasets:[{ data:outRates, backgroundColor:'rgba(0,230,118,0.6)', borderColor:'#00e676', borderWidth:2, borderRadius:4 }] },
    options:baseOpts('Outcome Win Rate (%)')
  });
  chartInstances['chartExact'] = new Chart(document.getElementById('chartExact'),{
    type:'bar', data:{ labels, datasets:[{ data:exactRates, backgroundColor:'rgba(255,107,53,0.6)', borderColor:'#ff6b35', borderWidth:2, borderRadius:4 }] },
    options:baseOpts('Exact Score Rate (%)')
  });
  chartInstances['chartPoints'] = new Chart(document.getElementById('chartPoints'),{
    type:'bar', data:{ labels, datasets:[{ data:points, backgroundColor:'rgba(255,215,0,0.5)', borderColor:'#ffd700', borderWidth:2, borderRadius:4 }] },
    options:baseOpts('Points')
  });

  // Monthly stats
  const monthData = getMonthlyStats();
  document.getElementById('monthGrid').innerHTML = monthData.length
    ? monthData.map(m=>`
      <div class="month-card">
        <div class="month-label">${m.label}</div>
        <div class="month-val">${m.matches}</div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${m.matches} matches</div>
        <div class="progress-wrap mt-8"><div class="progress-fill progress-green" style="width:${m.total>0?Math.round(m.outCorrect/m.total*100):0}%"></div></div>
        <div style="font-size:10px;color:var(--text-muted);margin-top:4px">${m.total>0?Math.round(m.outCorrect/m.total*100):0}% outcome accuracy</div>
      </div>`)
    .join('')
    : '<div class="empty-state" style="grid-column:1/-1"><div class="es-msg">No finished matches yet</div></div>';
}

function destroyChart(id) {
  if (chartInstances[id]) { chartInstances[id].destroy(); delete chartInstances[id]; }
}

// ==========================================
// HALL OF FAME
// ==========================================
function renderHallOfFame() {
  const allStats = getAllUserStats();

  // Points leaders
  const byPts = [...allStats].sort((a,b)=>b.stats.points-a.stats.points).slice(0,10);
  document.getElementById('hofList').innerHTML = byPts.map((d,i)=>`
    <div class="hof-entry">
      <div class="hof-pos pos-${i+1}">${i+1}</div>
      <div class="hof-avatar">${initials(d.user.name)}</div>
      <div class="hof-info">
        <div class="hof-name">${escHtml(d.user.name)}</div>
        <div class="hof-desc">${d.stats.outWins} outcome wins · ${d.stats.exactWins} exact wins</div>
      </div>
      <div class="hof-pts">${d.stats.points}</div>
    </div>`).join('') || '<div class="empty-state"><div class="es-msg">No data yet</div></div>';

  // Exact rate leaders
  const byExact = [...allStats].filter(d=>d.stats.total>0).sort((a,b)=>b.stats.exactRate-a.stats.exactRate).slice(0,10);
  document.getElementById('hofExactList').innerHTML = byExact.map((d,i)=>`
    <div class="hof-entry">
      <div class="hof-pos pos-${i+1}">${i+1}</div>
      <div class="hof-avatar" style="background:linear-gradient(135deg,var(--accent2),var(--accent))">${initials(d.user.name)}</div>
      <div class="hof-info">
        <div class="hof-name">${escHtml(d.user.name)}</div>
        <div class="hof-desc">${d.stats.exactWins}/${d.stats.total} exact scores</div>
      </div>
      <div class="hof-pts" style="color:var(--accent2)">${pct(d.stats.exactRate)}</div>
    </div>`).join('') || '<div class="empty-state"><div class="es-msg">No data yet</div></div>';

  // Best streaks
  const byStreak = [...allStats].sort((a,b)=>b.stats.maxWinStreak-a.stats.maxWinStreak).slice(0,10);
  document.getElementById('hofStreakList').innerHTML = byStreak.map((d,i)=>`
    <div class="hof-entry">
      <div class="hof-pos pos-${i+1}">${i+1}</div>
      <div class="hof-avatar" style="background:linear-gradient(135deg,var(--accent3),var(--accent))">${initials(d.user.name)}</div>
      <div class="hof-info">
        <div class="hof-name">${escHtml(d.user.name)}</div>
        <div class="hof-desc">Current: ${d.stats.currentWinStreak>0?'🔥'+d.stats.currentWinStreak+' wins':'—'}</div>
      </div>
      <div class="hof-pts" style="color:var(--accent3)">${d.stats.maxWinStreak}</div>
    </div>`).join('') || '<div class="empty-state"><div class="es-msg">No data yet</div></div>';

  // PART 5: Betting HOF sections
  const allBetStats2 = db.users.map(u => ({ user:u, s: getBettingStats(u.id) }));

  // Highest profit
  const byProfit = [...allBetStats2].filter(d=>d.s.total>0).sort((a,b)=>b.s.totalProfit-a.s.totalProfit);
  const hofProfEl = document.getElementById('hofProfitList');
  if (hofProfEl) {
    hofProfEl.innerHTML = byProfit.slice(0,8).map((d,i)=>`
      <div class="hof-entry ${i===0?'champion-badge':''}">
        <div class="hof-pos pos-${i+1}">${i+1}</div>
        <div class="hof-avatar" style="background:linear-gradient(135deg,var(--gold),var(--accent2))">${initials(d.user.name)}</div>
        <div class="hof-info">
          <div class="hof-name">${escHtml(d.user.name)}${i===0?' 👑':''}</div>
          <div class="hof-desc">${d.s.total} bets · ${pct(d.s.winRate)} win rate · $${d.s.totalStaked.toFixed(2)} staked</div>
        </div>
        <div class="hof-pts" style="color:${d.s.totalProfit>=0?'var(--win)':'var(--loss)'}">${d.s.totalProfit>=0?'+':''}$${d.s.totalProfit.toFixed(2)}</div>
      </div>`).join('') || '<div class="empty-state"><div class="es-msg">No settled bets yet</div></div>';
  }

  // Highest ROI
  const byROI = [...allBetStats2].filter(d=>d.s.total>0).sort((a,b)=>b.s.roi-a.s.roi);
  const hofROIEl = document.getElementById('hofROIList');
  if (hofROIEl) {
    hofROIEl.innerHTML = byROI.slice(0,8).map((d,i)=>`
      <div class="hof-entry ${i===0?'roi-champion-badge':''}">
        <div class="hof-pos pos-${i+1}">${i+1}</div>
        <div class="hof-avatar" style="background:linear-gradient(135deg,var(--accent3),var(--accent))">${initials(d.user.name)}</div>
        <div class="hof-info">
          <div class="hof-name">${escHtml(d.user.name)}${i===0?' 📈':''}</div>
          <div class="hof-desc">${d.s.total} bets · ${d.s.totalProfit>=0?'+':''}$${d.s.totalProfit.toFixed(2)} profit</div>
        </div>
        <div class="hof-pts" style="color:${d.s.roi>=0?'var(--accent3)':'var(--loss)'}">${pct(d.s.roi)}</div>
      </div>`).join('') || '<div class="empty-state"><div class="es-msg">No settled bets yet</div></div>';
  }

  // Most successful (composite score = prediction points * 2 + profit rank)
  const compositeScore = (predStats, betStats) => {
    const predScore = predStats.points || 0;
    const profitScore = betStats.totalProfit > 0 ? betStats.totalProfit : 0;
    const roiScore = betStats.roi > 0 ? betStats.roi : 0;
    return predScore * 2 + profitScore + roiScore * 0.5;
  };
  const allCombined = allStats.map(ps => {
    const bs = getBettingStats(ps.user.id);
    return { user:ps.user, ps:ps.stats, bs, score:compositeScore(ps.stats,bs) };
  }).sort((a,b)=>b.score-a.score);

  const hofSuccEl = document.getElementById('hofMostSuccessful');
  if (hofSuccEl) {
    hofSuccEl.innerHTML = `<div class="grid-3">` + allCombined.slice(0,6).map((d,i)=>`
      <div class="card card-sm" style="${i===0?'border-color:var(--gold);background:rgba(255,215,0,0.04)':''}">
        <div class="flex gap-12 mb-12">
          <div style="width:40px;height:40px;border-radius:50%;background:linear-gradient(135deg,var(--accent),var(--accent3));display:flex;align-items:center;justify-content:center;font-family:var(--font-display);font-size:14px;color:#000;flex-shrink:0">${initials(d.user.name)}</div>
          <div>
            <div class="font-condensed fw-bold" style="font-size:14px">${escHtml(d.user.name)} ${i===0?'🏆':''}</div>
            <div style="font-size:10px;color:var(--text-muted)">Composite Score: ${d.score.toFixed(0)}</div>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11px">
          <div style="background:var(--bg-secondary);padding:5px 8px;border-radius:6px">
            <div style="color:var(--text-muted);font-size:9px;letter-spacing:0.7px;text-transform:uppercase;margin-bottom:2px">Points</div>
            <div class="font-display" style="font-size:16px;color:var(--gold)">${d.ps.points}</div>
          </div>
          <div style="background:var(--bg-secondary);padding:5px 8px;border-radius:6px">
            <div style="color:var(--text-muted);font-size:9px;letter-spacing:0.7px;text-transform:uppercase;margin-bottom:2px">Profit</div>
            <div class="font-display" style="font-size:16px;color:${d.bs.totalProfit>=0?'var(--win)':'var(--loss)'}">${d.bs.totalProfit>=0?'+':''}$${d.bs.totalProfit.toFixed(0)}</div>
          </div>
          <div style="background:var(--bg-secondary);padding:5px 8px;border-radius:6px">
            <div style="color:var(--text-muted);font-size:9px;letter-spacing:0.7px;text-transform:uppercase;margin-bottom:2px">ROI</div>
            <div class="font-display" style="font-size:16px;color:${d.bs.roi>=0?'var(--accent3)':'var(--loss)'}">${pct(d.bs.roi)}</div>
          </div>
          <div style="background:var(--bg-secondary);padding:5px 8px;border-radius:6px">
            <div style="color:var(--text-muted);font-size:9px;letter-spacing:0.7px;text-transform:uppercase;margin-bottom:2px">Accuracy</div>
            <div class="font-display" style="font-size:16px;color:var(--accent)">${pct(d.ps.outRate)}</div>
          </div>
        </div>
      </div>`).join('') + `</div>`;
  }
}

// ==========================================
// DATA PAGE
// ==========================================
function renderDataPage() {
  calcStorage();
  renderSeasonManagement();
}

function calcStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)||'';
    const kb = (raw.length * 2 / 1024).toFixed(1);
    const el = document.getElementById('storageInfo');
    if (el) el.textContent = `~${kb} KB used in localStorage`;
  } catch(e) {}
}

function renderSeasonManagement() {
  const el = document.getElementById('seasonManagement');
  if (!el) return;
  el.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Season Name</th><th>Matches</th><th>Active</th><th>Actions</th></tr></thead>
    <tbody>
      ${db.seasons.map(s=>{
        const cnt = db.matches.filter(m=>matchInSeason(m, s.id)).length;
        return `<tr>
          <td><strong>${escHtml(s.name)}</strong></td>
          <td>${cnt}</td>
          <td>${s.id===db.currentSeason?'<span class="stat-chip chip-green">Current</span>':''}</td>
          <td>
            <div class="flex gap-8">
              <button class="btn btn-sm btn-secondary" onclick="setCurrentSeason('${s.id}');renderDataPage()">Set Current</button>
              ${db.seasons.length>1?`<button class="btn btn-sm btn-danger" onclick="deleteSeason('${s.id}')">Delete</button>`:''}
            </div>
          </td>
        </tr>`;
      }).join('')}
    </tbody>
  </table></div>
  <div class="mt-16">
    <button class="btn btn-primary" onclick="openModal('addSeasonModal')">+ Add Season</button>
  </div>`;
}

function addSeason() {
  const name = document.getElementById('newSeasonName').value.trim();
  if (!name) { toast('Enter a season name','warn'); return; }
  const id = 's'+Date.now();
  db.seasons.push({ id, name });
  db.currentSeason = id;
  document.getElementById('newSeasonName').value = '';
  save();
  closeModal('addSeasonModal');
  toast('Season added ✓','success');
  populateSeasonSelects();
  renderDataPage();
  renderSeasonBadges();
}

function deleteSeason(id) {
  if (db.seasons.length <= 1) { toast('Cannot delete the last season','error'); return; }
  const s = db.seasons.find(s=>s.id===id);
  confirm2('🗑️','Delete Season',`Delete "${s?.name}"? Matches in this season will remain but will be unassigned.`,()=>{
    db.seasons = db.seasons.filter(s=>s.id!==id);
    if (db.currentSeason===id) db.currentSeason=db.seasons[0].id;
    save();
    toast('Season deleted','warn');
    renderDataPage();
    renderSeasonBadges();
  });
}

function exportData() {
  const json = JSON.stringify(db, null, 2);
  const blob = new Blob([json], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `footballiq_backup_${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast('Data exported ✓','success');
}

function importData(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = evt => {
    let data;
    try {
      data = normalizeData(JSON.parse(evt.target.result));
    } catch(err) { toast('Invalid data file: ' + err.message, 'error'); return; }
    confirm2('📥','Import Data','This will replace ALL current data. A backup of the current data is saved first. Are you sure?',()=>{
      try { localStorage.setItem(BACKUP_KEY, JSON.stringify(db)); } catch(err) {}
      db = data;
      save();
      toast('Data imported ✓ (previous data backed up)','success');
      renderPage('dashboard');
      showPage('dashboard');
    });
  };
  reader.readAsText(file);
  e.target.value = '';
}

function backupData() {
  localStorage.setItem(BACKUP_KEY, JSON.stringify(db));
  toast('Backup saved to browser storage ✓','success');
}

function restoreBackup() {
  const raw = localStorage.getItem(BACKUP_KEY);
  if (!raw) { toast('No backup found','warn'); return; }
  let data;
  try {
    data = normalizeData(JSON.parse(raw));
  } catch(e) { toast('Backup is invalid: ' + e.message, 'error'); return; }
  confirm2('♻️','Restore Backup','Restore from last backup? Current data will be replaced (kept as a pre-restore copy).',()=>{
    try { localStorage.setItem(BACKUP_KEY + '_pre_restore', JSON.stringify(db)); } catch(err) {}
    db = data;
    save();
    toast('Backup restored ✓','success');
    renderPage('dashboard');
    showPage('dashboard');
  });
}

function confirmReset() {
  confirm2('🗑️','Reset All Data','This permanently deletes ALL matches, predictions, bets, accounts and achievements in this browser and logs you out. The next account created becomes admin. This cannot be undone.',()=>{
    db = defaultData();
    save();
    try {
      localStorage.removeItem(BACKUP_KEY);
      localStorage.removeItem(BACKUP_KEY + '_pre_restore');
      localStorage.removeItem('footballiq_achievements');
    } catch(e) {}
    if (window.Auth && window.Auth.clearAllAccounts) window.Auth.clearAllAccounts();
    else {
      try {
        localStorage.removeItem('footballiq_accounts');
        localStorage.removeItem('footballiq_session');
      } catch(e) {}
    }
    location.reload();
  });
}

// ==========================================
// SEASON & MATCH MODAL HELPERS
// ==========================================
function openAddMatchModal() {
  populateSeasonSelects();
  document.getElementById('matchModalTitle').textContent = 'ADD MATCH';
  document.getElementById('editMatchId').value = '';
  document.getElementById('homeTeam').value = '';
  document.getElementById('awayTeam').value = '';
  document.getElementById('matchDate').value = '';
  document.getElementById('matchStatus').value = 'upcoming';
  document.getElementById('matchCategory').value = '';
  document.getElementById('homeEmoji').value = '';
  document.getElementById('awayEmoji').value = '';
  document.getElementById('matchSeason').value = db.currentSeason;
  // clear odds (Part 2)
  ['oddsHome','oddsDraw','oddsAway','oddsOver','oddsUnder','oddsBttsYes','oddsBttsNo'].forEach(id=>{
    document.getElementById(id).value='';
  });
  document.getElementById('oddsGoalLine').value='2.5';
  toggleScoreFields();
  openModal('addMatchModal');
}

// Override the nav Add Match button to clear form
document.querySelectorAll('.btn-primary[onclick="openModal(\'addMatchModal\')"]').forEach(el=>{
  el.onclick = openAddMatchModal;
});

// ==========================================
// UTILITY FUNCTIONS
// ==========================================
function getCurrentPage() {
  const activePage = document.querySelector('.page.active');
  if (!activePage) return 'dashboard';
  return activePage.id.replace('page-','');
}

function escHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Close modals on overlay click
document.querySelectorAll('.modal-overlay').forEach(overlay=>{
  overlay.addEventListener('click', e=>{ if(e.target===overlay) closeModal(overlay.id); });
});

// Keyboard ESC to close modals
document.addEventListener('keydown', e=>{ if(e.key==='Escape') document.querySelectorAll('.modal-overlay.open').forEach(m=>m.classList.remove('open')); });

// ==========================================
// INITIALIZATION
// ==========================================
function init() {
  // Apply saved theme
  if (db.theme && db.theme !== 'dark') {
    document.documentElement.dataset.theme = db.theme;
    document.getElementById('themeBtn').textContent = '☀️';
  }

  // Wire up the add match buttons properly
  document.querySelectorAll('[onclick*="addMatchModal"]').forEach(btn => {
    btn.onclick = openAddMatchModal;
  });

  populateSeasonSelects();
  renderDashboard();
  calcStorage();
}

// ==========================================
// WALLETS PAGE
// ==========================================
function renderWalletsPage() {
  const total = db.users.reduce((s,u) => s + (u.balance??100), 0);
  const totalInit = db.users.reduce((s,u) => s + (u.initialBalance??100), 0);
  const highest = [...db.users].sort((a,b)=>(b.balance??100)-(a.balance??100))[0];
  const lowest  = [...db.users].sort((a,b)=>(a.balance??100)-(b.balance??100))[0];

  // Hero KPIs
  document.getElementById('walletHeroKpis').innerHTML = [
    { val: '$'+total.toFixed(2),       lbl: 'Total Bankroll'    },
    { val: '$'+(total/db.users.length).toFixed(2), lbl: 'Average Balance' },
    { val: '$'+(highest?.balance??100).toFixed(2), lbl: '🏆 Highest — '+escHtml(highest?.name||'') },
    { val: '$'+(lowest?.balance??100).toFixed(2),  lbl: '📉 Lowest — '+escHtml(lowest?.name||'')  },
  ].map(k=>`<div class="wallet-kpi"><div class="wallet-kpi-val">${k.val}</div><div class="wallet-kpi-lbl">${k.lbl}</div></div>`).join('');

  // Wallet cards
  document.getElementById('walletsGrid').innerHTML = db.users.map(u => {
    const bal     = u.balance??100;
    const initBal = u.initialBalance??100;
    const avail   = bal;   // available = current (no pending bets yet)
    const pct     = Math.min(bal / Math.max(initBal, 0.01) * 100, 200); // cap bar at 200%
    const barColor = bal >= initBal ? 'var(--accent)' : 'var(--loss)';
    const changeAmt = bal - initBal;
    const changeStr = (changeAmt >= 0 ? '+' : '') + '$' + changeAmt.toFixed(2);
    const changeColor = changeAmt >= 0 ? 'var(--win)' : 'var(--loss)';
    const bs = getBettingStats(u.id);
    const roiColor = bs.roi >= 0 ? 'var(--win)' : 'var(--loss)';

    return `<div class="wallet-card" onclick="openWalletEditForUser('${u.id}')">
      <div class="wallet-card-header">
        <div class="wallet-avatar">${initials(u.name)}</div>
        <div>
          <div class="wallet-user-name">${escHtml(u.name)}</div>
          <div class="wallet-user-sub" style="color:${changeColor}">${changeStr} from start</div>
        </div>
      </div>
      <div class="wallet-balances">
        <div class="wallet-bal-row">
          <span class="wallet-bal-label">💰 Current Balance</span>
          <span class="wallet-bal-value wbal-current">$${bal.toFixed(2)}</span>
        </div>
        <div class="wallet-bal-row">
          <span class="wallet-bal-label">📌 Initial Balance</span>
          <span class="wallet-bal-value wbal-initial">$${initBal.toFixed(2)}</span>
        </div>
        <div class="wallet-bal-row">
          <span class="wallet-bal-label">✅ Available Balance</span>
          <span class="wallet-bal-value wbal-available">$${avail.toFixed(2)}</span>
        </div>
      </div>
      <div class="wallet-progress-wrap">
        <div class="wallet-progress-fill" style="width:${Math.min(pct,100)}%;background:${barColor}"></div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;padding:10px 0 4px;border-top:1px solid var(--border);margin-top:8px;font-size:11px;text-align:center">
        <div><div style="font-weight:700;color:${changeColor}">${changeAmt>=0?'+':''}$${changeAmt.toFixed(2)}</div><div style="color:var(--text-muted)">P&amp;L</div></div>
        <div><div style="font-weight:700;color:var(--accent3)">$${bs.totalStaked.toFixed(2)}</div><div style="color:var(--text-muted)">Staked</div></div>
        <div><div style="font-weight:700;color:var(--accent)">$${bs.totalReturns.toFixed(2)}</div><div style="color:var(--text-muted)">Return</div></div>
        <div><div style="font-weight:700;color:${roiColor}">${bs.roi.toFixed(1)}%</div><div style="color:var(--text-muted)">ROI</div></div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;padding:4px 0 8px;font-size:11px;text-align:center">
        <div><div style="font-weight:700;color:var(--win)">${bs.won}W</div><div style="color:var(--text-muted)">Won</div></div>
        <div><div style="font-weight:700;color:var(--loss)">${bs.lost}L</div><div style="color:var(--text-muted)">Lost</div></div>
        <div><div style="font-weight:700;color:var(--gold)">${bs.winRate.toFixed(1)}%</div><div style="color:var(--text-muted)">Win Rate</div></div>
      </div>
      <div class="wallet-card-footer">
        <span class="wallet-demo-badge">🎮 Demo</span>
        <button class="btn btn-sm btn-secondary" onclick="event.stopPropagation();openWalletEditForUser('${u.id}')">✏️ Edit</button>
      </div>
    </div>`;
  }).join('');
}

// Open the wallet admin modal pre-filled for a specific user
function openWalletEditForUser(userId) {
  // PART 1 — wallet editing is an admin-only action.
  if (window.Auth && !Auth.isAdmin()) { toast('Only an admin can edit wallet balances.', 'warn'); return; }
  // populate select
  const sel = document.getElementById('walletEditUser');
  sel.innerHTML = db.users.map(u =>
    `<option value="${u.id}" ${u.id===userId?'selected':''}>${escHtml(u.name)}</option>`
  ).join('');
  document.getElementById('walletSetAmount').value = '';
  document.getElementById('walletAdjustAmount').value = '';
  document.getElementById('walletUpdateInitial').value = 'no';
  walletEditUserChanged();
  openModal('walletAdminModal');
}

// Refresh the preview panel when user selection changes
function walletEditUserChanged() {
  const uid = document.getElementById('walletEditUser').value;
  const u = db.users.find(u=>u.id===uid);
  if (!u) return;
  const bal   = u.balance??100;
  const init  = u.initialBalance??100;
  const avail = bal;
  document.getElementById('wep-current').textContent   = '$'+bal.toFixed(2);
  document.getElementById('wep-initial').textContent   = '$'+init.toFixed(2);
  document.getElementById('wep-available').textContent = '$'+avail.toFixed(2);
}

// Preview live as admin types a set amount
function walletPreviewSet() {
  const uid = document.getElementById('walletEditUser').value;
  const u = db.users.find(u=>u.id===uid);
  if (!u) return;
  const newBal = parseFloat(document.getElementById('walletSetAmount').value);
  if (!isNaN(newBal) && newBal >= 0) {
    document.getElementById('wep-current').textContent   = '$'+newBal.toFixed(2);
    document.getElementById('wep-available').textContent = '$'+newBal.toFixed(2);
  }
}

// Preview live as admin types an adjust amount
function walletPreviewAdjust() {
  const uid = document.getElementById('walletEditUser').value;
  const u = db.users.find(u=>u.id===uid);
  if (!u) return;
  const adj = parseFloat(document.getElementById('walletAdjustAmount').value);
  if (!isNaN(adj)) {
    const newBal = Math.max(0, (u.balance??100) + adj);
    document.getElementById('wep-current').textContent   = '$'+newBal.toFixed(2);
    document.getElementById('wep-available').textContent = '$'+newBal.toFixed(2);
  }
}

// Admin: set a specific balance
function walletSetBalance() {
  const uid = document.getElementById('walletEditUser').value;
  const u = db.users.find(u=>u.id===uid);
  const raw = document.getElementById('walletSetAmount').value;
  if (!u || raw==='' || isNaN(parseFloat(raw))) { toast('Enter a valid amount','warn'); return; }
  const newBal = Math.max(0, parseFloat(parseFloat(raw).toFixed(2)));
  u.balance = newBal;
  if (document.getElementById('walletUpdateInitial').value === 'yes') u.initialBalance = newBal;
  save();
  toast(`${u.name}'s balance set to $${newBal.toFixed(2)} ✓`, 'success');
  closeModal('walletAdminModal');
  if (getCurrentPage()==='wallets') renderWalletsPage();
}

// Admin: add or subtract from balance
function walletAdjust() {
  const uid = document.getElementById('walletEditUser').value;
  const u = db.users.find(u=>u.id===uid);
  const raw = document.getElementById('walletAdjustAmount').value;
  if (!u || raw==='' || isNaN(parseFloat(raw))) { toast('Enter a valid adjustment amount','warn'); return; }
  const adj = parseFloat(raw);
  const newBal = Math.max(0, parseFloat(((u.balance??100) + adj).toFixed(2)));
  u.balance = newBal;
  if (document.getElementById('walletUpdateInitial').value === 'yes') u.initialBalance = newBal;
  save();
  const sign = adj >= 0 ? '+' : '';
  toast(`${u.name}: ${sign}$${adj.toFixed(2)} → $${newBal.toFixed(2)} ✓`, 'success');
  closeModal('walletAdminModal');
  if (getCurrentPage()==='wallets') renderWalletsPage();
}

// Admin: reset everyone to $100
function confirmResetWallets() {
  confirm2('↺', 'Reset All Wallets',
    'Reset every player balance back to $100? This cannot be undone.',
    () => {
      db.users.forEach(u => { u.balance = 100; u.initialBalance = 100; });
      save();
      toast('All wallets reset to $100 ✓', 'success');
      renderWalletsPage();
    }
  );
}

// ==========================================
// BETTING MARKETS & STAKES — PART 2
// ==========================================

// Ensure db.bets exists on load (migration-safe)
if (!db.bets) { db.bets = {}; save(); }

// ==========================================
// MULTI-BET STORAGE API  (Part 4)
// Centralizes the rules for bets[matchId][userId] = [bet1, bet2, bet3]
// Mirror of the multi-prediction API from Part 2.
// ==========================================

const MAX_BETS_PER_MATCH = 3;

/* A match is locked for new/edited bets once finished or past its kickoff. */
function mbIsMatchLocked(matchOrId) {
  const m = typeof matchOrId === 'object' ? matchOrId : db.matches.find(m => m.id === matchOrId);
  if (!m) return false;
  return m.status === 'finished' || !!(m.date && realNowMs() > matchTimeMs(m));
}

/* Read a user's bets for a match as a normalized array (never null). */
function mbGetBets(matchId, userId) {
  const raw = (db.bets[matchId] || {})[userId];
  return Array.isArray(raw) ? raw : (raw ? [raw] : []);
}

/* How many more bets this user may still place for this match. */
function mbRemainingSlots(matchId, userId) {
  return Math.max(0, MAX_BETS_PER_MATCH - mbGetBets(matchId, userId).length);
}

/* Whether the user can still add a bet (match unlocked AND under the cap). */
function mbCanAddBet(matchId, userId) {
  return !mbIsMatchLocked(matchId) && mbRemainingSlots(matchId, userId) > 0;
}

/* Replace a user's full bet list (enforces lock + 3-cap). Does NOT adjust wallet —
   that is the caller's responsibility. Returns stored array or null if locked. */
function mbSetBets(matchId, userId, bets) {
  if (mbIsMatchLocked(matchId)) return null;
  if (!db.bets[matchId]) db.bets[matchId] = {};
  const list = (bets || []).slice(0, MAX_BETS_PER_MATCH);
  if (list.length) db.bets[matchId][userId] = list;
  else delete db.bets[matchId][userId];
  save();
  return list;
}

/* Delete one bet by index (data layer only — caller handles wallet refund). */
function mbDeleteBet(matchId, userId, index) {
  if (mbIsMatchLocked(matchId)) return null;
  const list = mbGetBets(matchId, userId);
  if (index < 0 || index >= list.length) return null;
  list.splice(index, 1);
  return mbSetBets(matchId, userId, list);
}

/* Update one bet slot in place (data layer only — caller handles wallet diff). */
function mbUpdateBet(matchId, userId, index, bet) {
  if (mbIsMatchLocked(matchId)) return null;
  const list = mbGetBets(matchId, userId);
  if (index < 0 || index >= list.length) return null;
  list[index] = bet;
  return mbSetBets(matchId, userId, list);
}

// State for the currently-open bet modal
let _betMatchId   = null;
// { [userId]: { market, selection, stake, error } }  — legacy single-slot state (kept for compat)
let _betUserState = {};
// { [userId]: [{market,selection,stake,error,_origId,_origStake,_exactOdds},...] }  — multi-slot state (Part 4)
let _mbState = {};

const BET_MARKETS = [
  { id:'result',  label:'Match Result' },
  { id:'btts',    label:'BTTS'         },
  { id:'goals',   label:'Over/Under'   },
  { id:'exact',   label:'Exact Score'  },
];

/* ── Open bet modal for a match ── */
function openBetModal(matchId) {
  const m = db.matches.find(m=>m.id===matchId);
  if (!m) return;

  // PART 5: Lock betting if match is finished
  if (m.status === 'finished') {
    toast('🔒 Betting is locked — match has finished','warn');
    return;
  }

  // PART 5: Lock betting if match has already started (date in past)
  if (m.date) {
    const matchTime = matchTimeMs(m);
    const now = realNowMs();
    if (now > matchTime) {
      confirm2('🔒','Match Has Started',
        `Betting is normally locked after kick-off. "${m.homeTeam} vs ${m.awayTeam}" started ${_relativeTime(matchTime)}. Allow bet anyway?`,
        () => _doOpenBetModal(matchId)
      );
      return;
    }
  }
  _doOpenBetModal(matchId);
}

function _relativeTime(ts) {
  const diff = Math.floor((Date.now() - ts) / 60000);
  if (diff < 60)  return `${diff}m ago`;
  if (diff < 1440) return `${Math.floor(diff/60)}h ago`;
  return `${Math.floor(diff/1440)}d ago`;
}

function _doOpenBetModal(matchId) {
  const m = db.matches.find(m=>m.id===matchId);
  if (!m) return;
  _betMatchId   = matchId;
  _betUserState = {};
  _mbState      = {};
  db.users.forEach(u => {
    _betUserState[u.id] = { market:'result', selection:null, stake:'', error:'' };
    // Load any existing pending bets as editable slots; start with one blank slot otherwise
    const existing = mbGetBets(matchId, u.id).filter(b => b.status === 'pending');
    _mbState[u.id] = existing.length
      ? existing.map(b => ({ market:b.market||'result', selection:b.selection||null, stake:String(b.stake||''), error:'', _origId:b.id, _origStake:b.stake||0, _exactOdds:b.odds||0 }))
      : [{ market:'result', selection:null, stake:'', error:'' }];
  });

  document.getElementById('betModalTitle').textContent =
    `BET — ${escHtml(m.homeTeam)} vs ${escHtml(m.awayTeam)}`;
  _renderBetModal();
  openModal('betModal');
}

/* ── Render entire bet modal body ── */
function _renderBetModal() {
  const m = db.matches.find(m=>m.id===_betMatchId);
  if (!m) return;
  document.getElementById('betModalBody').innerHTML = _renderMbBody(m);
}

/* ── Render one user's bet block ── */
function _renderUserBetBlock(u, st, m, o, bal) {
  const hasBet = st.selection && parseFloat(st.stake) > 0 && !st.error;
  const gl = o.goalLine || 2.5;

  // Market tabs
  const tabsHtml = BET_MARKETS.map(mk =>
    `<button class="bet-mkt-tab ${st.market===mk.id?'active':''}"
       onclick="_selectMarket('${u.id}','${mk.id}')">${mk.label}</button>`
  ).join('');

  // Options for current market
  const optsHtml = _renderMarketOptions(u.id, st.market, m, o);

  // Stake row
  const stakeHtml = `
    <div class="stake-row">
      <div>
        <label class="form-label">Stake Amount</label>
        <div class="stake-input-wrap">
          <span class="stake-currency">$</span>
          <input type="number" class="form-control stake-input" id="stakeInput_${u.id}"
            min="0.01" step="0.01" max="${bal}" value="${escHtml(String(st.stake))}"
            placeholder="0.00"
            oninput="_onStakeInput('${u.id}')">
        </div>
        <div class="stake-quick">
          ${[5,10,20,50].filter(v=>v<=bal).map(v=>
            `<button class="stake-quick-btn" onclick="_setStake('${u.id}',${v})">$${v}</button>`
          ).join('')}
          <button class="stake-quick-btn" onclick="_setStake('${u.id}',${bal})" title="All in">MAX</button>
        </div>
        <div class="stake-error" id="stakeError_${u.id}">${st.error||''}</div>
      </div>
      <div id="betSlip_${u.id}">${_renderBetSlip(u.id, st, o)}</div>
    </div>`;

  return `<div class="bet-user-block ${hasBet?'has-bet':''}" id="userBetBlock_${u.id}">
    <div class="bet-user-header">
      <div class="bet-user-name">
        <span style="font-size:18px;background:linear-gradient(135deg,var(--accent),var(--accent3));border-radius:50%;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;font-family:var(--font-display);font-size:11px;color:#000">${initials(u.name)}</span>
        ${escHtml(u.name)}
        ${hasBet ? '<span class="stat-chip chip-green" style="font-size:10px">✓ Ready</span>' : ''}
      </div>
      <div class="bet-user-balance">Balance: <strong>$${bal.toFixed(2)}</strong></div>
    </div>
    <div class="bet-market-tabs">${tabsHtml}</div>
    <div id="mktOptions_${u.id}">${optsHtml}</div>
    ${stakeHtml}
  </div>`;
}

/* ── Render market options for a given market ── */
function _renderMarketOptions(uid, market, m, o) {
  const gl = o.goalLine || 2.5;
  const st = _betUserState[uid];

  if (market === 'result') {
    return `<div class="bet-options-grid">
      ${_betOpt(uid,'result','home',    `${escHtml(m.homeTeam)} Win`, o.home,   st.selection==='home')}
      ${_betOpt(uid,'result','draw',    'Draw',                        o.draw,   st.selection==='draw')}
      ${_betOpt(uid,'result','away',    `${escHtml(m.awayTeam)} Win`, o.away,   st.selection==='away')}
    </div>`;
  }
  if (market === 'btts') {
    return `<div class="bet-options-grid">
      ${_betOpt(uid,'btts','yes', 'Both Teams Score',    o.bttsYes, st.selection==='yes')}
      ${_betOpt(uid,'btts','no',  'Not Both Teams Score', o.bttsNo,  st.selection==='no')}
    </div>`;
  }
  if (market === 'goals') {
    return `<div class="bet-options-grid">
      ${_betOpt(uid,'goals','over',  `Over ${gl} Goals`,  o.over,  st.selection==='over')}
      ${_betOpt(uid,'goals','under', `Under ${gl} Goals`, o.under, st.selection==='under')}
    </div>`;
  }
  if (market === 'exact') {
    const sel = st.selection || '';
    const parts = sel.split('-');
    const hg = parts[0] || '0';
    const ag = parts[1] || '0';
    return `<div style="margin-bottom:10px">
      <div class="exact-score-row">
        <div>
          <input type="number" class="exact-score-input" id="exactHome_${uid}" min="0" max="20" value="${escHtml(hg)}"
            oninput="_onExactScore('${uid}')">
          <span class="exact-score-team">${escHtml(m.homeTeam)}</span>
        </div>
        <div class="exact-score-sep">:</div>
        <div>
          <input type="number" class="exact-score-input" id="exactAway_${uid}" min="0" max="20" value="${escHtml(ag)}"
            oninput="_onExactScore('${uid}')">
          <span class="exact-score-team">${escHtml(m.awayTeam)}</span>
        </div>
      </div>
      <div class="odds-not-set" style="${sel?'display:none':''}">Enter score above — odds entered manually per bet</div>
      <div style="margin-top:8px ${sel?'':'display:none'}" id="exactOddsRow_${uid}">
        <label class="form-label">Exact Score Odds</label>
        <input type="number" class="form-control" id="exactOdds_${uid}" min="1.01" step="0.01"
          placeholder="e.g. 8.50" oninput="_onExactOdds('${uid}')" style="max-width:160px">
      </div>
    </div>`;
  }
  return '';
}

/* ── Single bet option button ── */
function _betOpt(uid, market, sel, label, odds, selected) {
  const noOdds = !odds || odds < 1.01;
  return `<div class="bet-option ${selected?'selected':''} ${noOdds?'no-odds':''}"
    onclick="_selectOption('${uid}','${market}','${sel}')">
    <div class="bet-option-label">${label}</div>
    <div class="bet-option-odds">${noOdds?'—':odds.toFixed(2)}</div>
    ${noOdds ? '<div class="bet-option-sublabel">No odds set</div>' : '<div class="bet-option-sublabel">odds</div>'}
  </div>`;
}

/* ── Render bet slip summary ── */
function _renderBetSlip(uid, st, o) {
  const gl = (db.matches.find(m=>m.id===_betMatchId)?.odds?.goalLine) || 2.5;
  const stake = parseFloat(st.stake) || 0;

  if (!st.selection) {
    return `<div class="bet-slip"><div class="bet-slip-title">📋 Bet Slip</div>
      <div class="bet-slip-empty">Select a market and option to preview</div></div>`;
  }

  const odds = _getOddsForSelection(uid, st.market, st.selection, o);
  const marketLabel = { result:'Match Result', btts:'Both Teams To Score', goals:'Over/Under Goals', exact:'Exact Score' }[st.market] || st.market;
  let selLabel = st.selection;
  if (st.market==='result') selLabel = {home:'Home Win',draw:'Draw',away:'Away Win'}[st.selection] || st.selection;
  if (st.market==='btts')   selLabel = st.selection==='yes'?'BTTS Yes':'BTTS No';
  if (st.market==='goals')  selLabel = st.selection==='over'?`Over ${gl}`:`Under ${gl}`;
  if (st.market==='exact')  selLabel = `Score: ${st.selection}`;

  const potReturn  = odds > 0 && stake > 0 ? (stake * odds).toFixed(2) : '—';
  const potProfit  = odds > 0 && stake > 0 ? ((stake * odds) - stake).toFixed(2) : '—';

  return `<div class="bet-slip">
    <div class="bet-slip-title">📋 Bet Slip</div>
    <div class="bet-slip-row">
      <span class="bet-slip-label">Market</span>
      <span class="bet-slip-value v-market">${marketLabel}</span>
    </div>
    <div class="bet-slip-row">
      <span class="bet-slip-label">Selection</span>
      <span class="bet-slip-value v-selection">${selLabel}</span>
    </div>
    <div class="bet-slip-row">
      <span class="bet-slip-label">Odds</span>
      <span class="bet-slip-value" style="color:var(--gold);font-family:var(--font-display);font-size:16px">${odds>0?odds.toFixed(2):'—'}</span>
    </div>
    <div class="bet-slip-row">
      <span class="bet-slip-label">Stake</span>
      <span class="bet-slip-value v-stake">${stake>0?'$'+stake.toFixed(2):'—'}</span>
    </div>
    <div class="bet-slip-row" style="border-top:1px solid var(--border);margin-top:4px;padding-top:8px">
      <span class="bet-slip-label">Potential Return</span>
      <span class="bet-slip-value" style="color:var(--accent);font-family:var(--font-display);font-size:16px">${potReturn!=='—'?'$'+potReturn:'—'}</span>
    </div>
    <div class="bet-slip-row">
      <span class="bet-slip-label">Potential Profit</span>
      <span class="bet-slip-value" style="color:var(--win)">${potProfit!=='—'?'+$'+potProfit:'—'}</span>
    </div>
  </div>`;
}

/* ── Get odds for a selection ── */
function _getOddsForSelection(uid, market, selection, o) {
  if (market==='result') return {home:o.home,draw:o.draw,away:o.away}[selection] || 0;
  if (market==='btts')   return selection==='yes' ? (o.bttsYes||0) : (o.bttsNo||0);
  if (market==='goals')  return selection==='over' ? (o.over||0) : (o.under||0);
  if (market==='exact') {
    const el = document.getElementById('exactOdds_'+uid);
    return el ? (parseFloat(el.value)||0) : 0;
  }
  return 0;
}

/* ── Event handlers ── */
function _selectMarket(uid, market) {
  _betUserState[uid].market    = market;
  _betUserState[uid].selection = null;
  _betUserState[uid].error     = '';
  // Re-render just this user's options and slip
  const m = db.matches.find(m=>m.id===_betMatchId);
  const o = m?.odds || {};
  document.getElementById('mktOptions_'+uid).innerHTML = _renderMarketOptions(uid, market, m, o);
  _updateSlip(uid, o);
  // Update tab highlights without full re-render
  const block = document.getElementById('userBetBlock_'+uid);
  if (block) block.querySelectorAll('.bet-mkt-tab').forEach(t=>{
    t.classList.toggle('active', t.textContent === BET_MARKETS.find(mk=>mk.id===market)?.label);
  });
}

function _selectOption(uid, market, sel) {
  _betUserState[uid].selection = sel;
  _betUserState[uid].market    = market;
  _betUserState[uid].error     = '';
  // Highlight selected option
  const optsEl = document.getElementById('mktOptions_'+uid);
  if (optsEl) optsEl.querySelectorAll('.bet-option').forEach(el=>el.classList.remove('selected'));
  // Find the clicked option and highlight
  const m = db.matches.find(m=>m.id===_betMatchId);
  const o = m?.odds || {};
  if (optsEl) optsEl.innerHTML = _renderMarketOptions(uid, market, m, o);
  _updateSlip(uid, o);
}

function _onExactScore(uid) {
  const hg = parseInt(document.getElementById('exactHome_'+uid)?.value)||0;
  const ag = parseInt(document.getElementById('exactAway_'+uid)?.value)||0;
  _betUserState[uid].selection = `${hg}-${ag}`;
  const oddsRow = document.getElementById('exactOddsRow_'+uid);
  const noOdds  = document.getElementById('exactOddsRow_'+uid)?.previousElementSibling;
  if (oddsRow) oddsRow.style.display='block';
  const m = db.matches.find(m=>m.id===_betMatchId);
  _updateSlip(uid, m?.odds||{});
}

function _onExactOdds(uid) {
  const m = db.matches.find(m=>m.id===_betMatchId);
  _updateSlip(uid, m?.odds||{});
}

function _onStakeInput(uid) {
  const raw   = document.getElementById('stakeInput_'+uid)?.value || '';
  const stake = parseFloat(raw);
  const u     = db.users.find(u=>u.id===uid);
  const bal   = u?.balance ?? 100;
  _betUserState[uid].stake = raw;
  let error = '';
  if (raw !== '' && isNaN(stake))    error = 'Enter a valid number';
  else if (stake <= 0)               error = 'Stake must be greater than $0';
  else if (stake > bal)              error = `Exceeds available balance ($${bal.toFixed(2)})`;
  _betUserState[uid].error = error;
  const errEl = document.getElementById('stakeError_'+uid);
  if (errEl) errEl.textContent = error;
  // Update bet slip
  const m = db.matches.find(m=>m.id===_betMatchId);
  _updateSlip(uid, m?.odds||{});
  // Update block border
  const block = document.getElementById('userBetBlock_'+uid);
  if (block) {
    const hasBet = _betUserState[uid].selection && stake > 0 && !error;
    block.classList.toggle('has-bet', !!hasBet);
  }
  // Update ready chip
  const nameEl = block?.querySelector('.bet-user-name');
  if (nameEl) {
    const readyChip = nameEl.querySelector('.stat-chip');
    const hasBet = _betUserState[uid].selection && stake > 0 && !error;
    if (hasBet && !readyChip) {
      nameEl.insertAdjacentHTML('beforeend','<span class="stat-chip chip-green" style="font-size:10px">✓ Ready</span>');
    } else if (!hasBet && readyChip) {
      readyChip.remove();
    }
  }
}

function _setStake(uid, amount) {
  const el = document.getElementById('stakeInput_'+uid);
  if (el) { el.value = amount; _onStakeInput(uid); }
}

function _updateSlip(uid, o) {
  const slipEl = document.getElementById('betSlip_'+uid);
  if (slipEl) slipEl.innerHTML = _renderBetSlip(uid, _betUserState[uid], o);
}

/* ══════════════════════════════════════════════════════════════
   MULTI-BET MODAL  (Part 4)
   Renders up to MAX_BETS_PER_MATCH independent bet slots per user.
   Reuses existing CSS classes; adds no new stylesheet rules.
   ══════════════════════════════════════════════════════════════ */

function _renderMbBody(m) {
  const o = m.odds || {};
  const isLocked = mbIsMatchLocked(m);
  let html = `<div style="display:flex;align-items:center;justify-content:center;gap:14px;padding:14px;background:var(--bg-primary);border-radius:var(--radius-sm);margin-bottom:16px">
    <div style="text-align:center"><div style="font-size:30px">${m.homeEmoji||'🟢'}</div><div class="font-condensed fw-bold" style="font-size:14px">${escHtml(m.homeTeam)}</div></div>
    <div class="font-display" style="font-size:22px;color:var(--text-muted)">VS</div>
    <div style="text-align:center"><div style="font-size:30px">${m.awayEmoji||'🔵'}</div><div class="font-condensed fw-bold" style="font-size:14px">${escHtml(m.awayTeam)}</div></div>
  </div>`;
  if (isLocked) html += `<div class="mpm-locked">🔒 Match has started — bets are locked and cannot be edited.</div>`;
  db.users.forEach(u => { html += _renderMbUserBlock(u, m, o, isLocked); });
  return html;
}

function _renderMbUserBlock(u, m, o, isLocked) {
  const slots  = _mbState[u.id] || [];
  const canAdd = !isLocked && slots.length < MAX_BETS_PER_MATCH;
  const slotsHtml = slots.length
    ? slots.map((sl, i) => _renderMbSlot(u.id, i, sl, m, o, isLocked)).join('')
    : `<div style="text-align:center;padding:14px;color:var(--text-muted);font-size:12px">No bets — click "+ Add Bet" below.</div>`;
  return `<div class="bet-user-block" id="mbBlock_${u.id}">
    <div class="bet-user-header">
      <div class="bet-user-name">
        <span style="background:linear-gradient(135deg,var(--accent),var(--accent3));border-radius:50%;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;font-family:var(--font-display);font-size:11px;color:#000">${initials(u.name)}</span>
        ${escHtml(u.name)}
      </div>
      <div class="bet-user-balance">Balance: <strong>$${(u.balance??100).toFixed(2)}</strong>
        <span id="mbCounter_${u.id}" style="font-size:10px;color:var(--text-muted);margin-left:6px">${slots.length}/${MAX_BETS_PER_MATCH} bets</span>
      </div>
    </div>
    <div id="mbSlots_${u.id}">${slotsHtml}</div>
    ${canAdd ? `<button class="mpm-add-slot" id="mbAddBtn_${u.id}" onclick="mbAddSlot('${u.id}')">+ Add Bet</button>` : ''}
  </div>`;
}

function _renderMbSlot(uid, idx, sl, m, o, isLocked) {
  const market   = sl.market || 'result';
  const tabsHtml = BET_MARKETS.map(mk =>
    `<button class="bet-mkt-tab ${market===mk.id?'active':''}"
       onclick="_mbSelectMarket('${uid}',${idx},'${mk.id}')"
       ${isLocked?'disabled':''}>${mk.label}</button>`
  ).join('');
  const editing = sl._origId ? `<span style="font-size:9px;color:var(--text-muted);margin-left:4px">(editing)</span>` : '';
  return `<div id="mbSlot_${uid}_${idx}" style="border:1px solid var(--border);border-radius:var(--radius-sm);padding:12px;margin-bottom:10px">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
      <span class="mpm-slot-label">Bet #${idx+1}${editing}</span>
      ${!isLocked ? `<button class="mpm-del-slot" onclick="mbRemoveSlot('${uid}',${idx})" title="Remove bet">✕</button>` : ''}
    </div>
    <div class="bet-market-tabs" style="margin-bottom:10px">${tabsHtml}</div>
    <div id="mbOpts_${uid}_${idx}">${_mbRenderMarketOptions(uid, idx, market, sl, m, o, isLocked)}</div>
    ${_mbRenderStake(uid, idx, sl, o, m, isLocked)}
  </div>`;
}

/* Variant of `_betOpt` that routes clicks to the indexed slot handler. */
function _mbBetOpt(uid, idx, market, sel, label, odds, selected) {
  const noOdds = !odds || odds < 1.01;
  return `<div class="bet-option ${selected?'selected':''} ${noOdds?'no-odds':''}"
    onclick="_mbSelectOption('${uid}',${idx},'${market}','${sel}')">
    <div class="bet-option-label">${label}</div>
    <div class="bet-option-odds">${noOdds?'—':odds.toFixed(2)}</div>
    ${noOdds?'<div class="bet-option-sublabel">No odds set</div>':'<div class="bet-option-sublabel">odds</div>'}
  </div>`;
}

/* Variant of `_renderMarketOptions` that works from slot state and per-slot DOM ids. */
function _mbRenderMarketOptions(uid, idx, market, sl, m, o, isLocked) {
  const gl  = o.goalLine || 2.5;
  const sel = sl.selection || '';
  if (market === 'result') return `<div class="bet-options-grid">
    ${_mbBetOpt(uid,idx,'result','home',`${escHtml(m.homeTeam)} Win`,o.home,sel==='home')}
    ${_mbBetOpt(uid,idx,'result','draw','Draw',o.draw,sel==='draw')}
    ${_mbBetOpt(uid,idx,'result','away',`${escHtml(m.awayTeam)} Win`,o.away,sel==='away')}
  </div>`;
  if (market === 'btts') return `<div class="bet-options-grid">
    ${_mbBetOpt(uid,idx,'btts','yes','Both Teams Score',o.bttsYes,sel==='yes')}
    ${_mbBetOpt(uid,idx,'btts','no','Not Both Teams Score',o.bttsNo,sel==='no')}
  </div>`;
  if (market === 'goals') return `<div class="bet-options-grid">
    ${_mbBetOpt(uid,idx,'goals','over',`Over ${gl} Goals`,o.over,sel==='over')}
    ${_mbBetOpt(uid,idx,'goals','under',`Under ${gl} Goals`,o.under,sel==='under')}
  </div>`;
  if (market === 'exact') {
    const parts = sel.split('-');
    const hg = parts[0] || '0', ag = parts[1] || '0';
    const savedOdds = sl._exactOdds || '';
    return `<div style="margin-bottom:10px">
      <div class="exact-score-row">
        <div>
          <input type="number" class="exact-score-input" id="exactHome_${uid}_${idx}" min="0" max="20" value="${escHtml(hg)}"
            oninput="_mbOnExactScore('${uid}',${idx})" ${isLocked?'disabled':''}>
          <span class="exact-score-team">${escHtml(m.homeTeam)}</span>
        </div>
        <div class="exact-score-sep">:</div>
        <div>
          <input type="number" class="exact-score-input" id="exactAway_${uid}_${idx}" min="0" max="20" value="${escHtml(ag)}"
            oninput="_mbOnExactScore('${uid}',${idx})" ${isLocked?'disabled':''}>
          <span class="exact-score-team">${escHtml(m.awayTeam)}</span>
        </div>
      </div>
      <div style="margin-top:8px">
        <label class="form-label">Exact Score Odds</label>
        <input type="number" class="form-control" id="exactOdds_${uid}_${idx}" min="1.01" step="0.01"
          value="${escHtml(String(savedOdds))}" placeholder="e.g. 8.50" style="max-width:160px"
          oninput="_mbOnExactOdds('${uid}',${idx})" ${isLocked?'disabled':''}>
      </div>
    </div>`;
  }
  return '';
}

function _mbRenderStake(uid, idx, sl, o, m, isLocked) {
  const bal = db.users.find(u=>u.id===uid)?.balance ?? 100;
  return `<div class="stake-row">
    <div>
      <label class="form-label">Stake Amount</label>
      <div class="stake-input-wrap">
        <span class="stake-currency">$</span>
        <input type="number" class="form-control stake-input" id="mbStake_${uid}_${idx}"
          min="0.01" step="0.01" max="${bal}" value="${escHtml(String(sl.stake||''))}"
          placeholder="0.00" ${isLocked?'disabled':''}
          oninput="_mbOnStake('${uid}',${idx})">
      </div>
      <div class="stake-quick">
        ${[5,10,20,50].filter(v=>v<=bal).map(v=>`<button class="stake-quick-btn" ${isLocked?'disabled':''} onclick="_mbSetStake('${uid}',${idx},${v})">$${v}</button>`).join('')}
        <button class="stake-quick-btn" ${isLocked?'disabled':''} onclick="_mbSetStake('${uid}',${idx},${bal})">MAX</button>
      </div>
      <div class="stake-error" id="mbErr_${uid}_${idx}">${sl.error||''}</div>
    </div>
    <div id="mbSlip_${uid}_${idx}">${_mbRenderSlip(uid, idx, sl, o, m)}</div>
  </div>`;
}

/* Variant of `_getOddsForSelection` that uses per-slot DOM element ids. */
function _mbGetOdds(uid, idx, market, selection, o) {
  if (market==='result') return ({home:o.home,draw:o.draw,away:o.away}[selection]||0);
  if (market==='btts')   return selection==='yes'?(o.bttsYes||0):(o.bttsNo||0);
  if (market==='goals')  return selection==='over'?(o.over||0):(o.under||0);
  if (market==='exact') {
    const el = document.getElementById(`exactOdds_${uid}_${idx}`);
    if (el && parseFloat(el.value) >= 1.01) return parseFloat(el.value);
    return (_mbState[uid]?.[idx]?._exactOdds) || 0;
  }
  return 0;
}

/* Compact bet slip summary for one slot. */
function _mbRenderSlip(uid, idx, sl, o, m) {
  if (!m) m = db.matches.find(mx=>mx.id===_betMatchId);
  if (!m) return '';
  const market = sl.market || 'result';
  const stake  = parseFloat(sl.stake) || 0;
  const odds   = _mbGetOdds(uid, idx, market, sl.selection, o);
  if (!sl.selection) return `<div class="bet-slip"><div class="bet-slip-title">📋 Bet Slip</div><div class="bet-slip-empty">Select a market option to preview</div></div>`;
  const gl = o.goalLine || 2.5;
  const mktLabel = {result:'Match Result',btts:'BTTS',goals:'Over/Under',exact:'Exact Score'}[market]||market;
  let selLabel = sl.selection;
  if (market==='result') selLabel = {home:'Home Win',draw:'Draw',away:'Away Win'}[sl.selection]||selLabel;
  if (market==='btts')   selLabel = sl.selection==='yes'?'BTTS Yes':'BTTS No';
  if (market==='goals')  selLabel = sl.selection==='over'?`Over ${gl}`:`Under ${gl}`;
  if (market==='exact')  selLabel = `Score: ${sl.selection}`;
  const potReturn = odds>0&&stake>0?'$'+(stake*odds).toFixed(2):'—';
  const potProfit = odds>0&&stake>0?'+$'+((stake*odds)-stake).toFixed(2):'—';
  return `<div class="bet-slip">
    <div class="bet-slip-title">📋 Bet Slip</div>
    <div class="bet-slip-row"><span class="bet-slip-label">Market</span><span class="bet-slip-value">${mktLabel}</span></div>
    <div class="bet-slip-row"><span class="bet-slip-label">Selection</span><span class="bet-slip-value">${selLabel}</span></div>
    <div class="bet-slip-row"><span class="bet-slip-label">Odds</span><span class="bet-slip-value" style="color:var(--gold);font-family:var(--font-display);font-size:16px">${odds>0?odds.toFixed(2):'—'}</span></div>
    <div class="bet-slip-row"><span class="bet-slip-label">Stake</span><span class="bet-slip-value">${stake>0?'$'+stake.toFixed(2):'—'}</span></div>
    <div class="bet-slip-row" style="border-top:1px solid var(--border);margin-top:4px;padding-top:8px"><span class="bet-slip-label">Potential Return</span><span class="bet-slip-value" style="color:var(--accent)">${potReturn}</span></div>
    <div class="bet-slip-row"><span class="bet-slip-label">Potential Profit</span><span class="bet-slip-value" style="color:var(--win)">${potProfit}</span></div>
  </div>`;
}

/* ── Slot mutation handlers ── */

function mbAddSlot(uid) {
  if (!_mbState[uid]) return;
  if (_mbState[uid].length >= MAX_BETS_PER_MATCH) { toast(`Max ${MAX_BETS_PER_MATCH} bets per user`,'warn'); return; }
  _mbState[uid].push({ market:'result', selection:null, stake:'', error:'' });
  _mbReRenderSlots(uid);
}

function mbRemoveSlot(uid, idx) {
  if (!_mbState[uid]) return;
  _mbState[uid].splice(idx, 1);
  _mbReRenderSlots(uid);
}

function _mbSelectMarket(uid, idx, market) {
  if (!_mbState[uid]?.[idx]) return;
  _mbState[uid][idx].market    = market;
  _mbState[uid][idx].selection = null;
  _mbState[uid][idx].error     = '';
  _mbReRenderSlots(uid);
}

function _mbSelectOption(uid, idx, market, sel) {
  if (!_mbState[uid]?.[idx]) return;
  _mbState[uid][idx].market    = market;
  _mbState[uid][idx].selection = sel;
  _mbState[uid][idx].error     = '';
  _mbReRenderSlots(uid);
}

function _mbOnStake(uid, idx) {
  const el = document.getElementById(`mbStake_${uid}_${idx}`);
  if (!el || !_mbState[uid]?.[idx]) return;
  _mbState[uid][idx].stake = el.value;
  const m = db.matches.find(m=>m.id===_betMatchId);
  if (!m) return;
  const slipEl = document.getElementById(`mbSlip_${uid}_${idx}`);
  if (slipEl) slipEl.innerHTML = _mbRenderSlip(uid, idx, _mbState[uid][idx], m.odds||{}, m);
}

function _mbSetStake(uid, idx, amount) {
  const el = document.getElementById(`mbStake_${uid}_${idx}`);
  if (el) { el.value = amount; _mbOnStake(uid, idx); }
}

function _mbOnExactScore(uid, idx) {
  const hEl = document.getElementById(`exactHome_${uid}_${idx}`);
  const aEl = document.getElementById(`exactAway_${uid}_${idx}`);
  if (!hEl || !aEl || !_mbState[uid]?.[idx]) return;
  _mbState[uid][idx].selection = `${parseInt(hEl.value)||0}-${parseInt(aEl.value)||0}`;
  const m = db.matches.find(m=>m.id===_betMatchId);
  if (!m) return;
  const slipEl = document.getElementById(`mbSlip_${uid}_${idx}`);
  if (slipEl) slipEl.innerHTML = _mbRenderSlip(uid, idx, _mbState[uid][idx], m.odds||{}, m);
}

function _mbOnExactOdds(uid, idx) {
  const el = document.getElementById(`exactOdds_${uid}_${idx}`);
  if (!el || !_mbState[uid]?.[idx]) return;
  _mbState[uid][idx]._exactOdds = parseFloat(el.value) || 0;
  const m = db.matches.find(m=>m.id===_betMatchId);
  if (!m) return;
  const slipEl = document.getElementById(`mbSlip_${uid}_${idx}`);
  if (slipEl) slipEl.innerHTML = _mbRenderSlip(uid, idx, _mbState[uid][idx], m.odds||{}, m);
}

function _mbReRenderSlots(uid) {
  const m = db.matches.find(m=>m.id===_betMatchId);
  if (!m) return;
  const isLocked = mbIsMatchLocked(m);
  const o        = m.odds || {};
  const slots    = _mbState[uid] || [];
  const slotsEl  = document.getElementById('mbSlots_' + uid);
  if (slotsEl) {
    slotsEl.innerHTML = slots.length
      ? slots.map((sl, i) => _renderMbSlot(uid, i, sl, m, o, isLocked)).join('')
      : `<div style="text-align:center;padding:14px;color:var(--text-muted);font-size:12px">No bets — click "+ Add Bet" below.</div>`;
  }
  const ctr = document.getElementById('mbCounter_' + uid);
  if (ctr) ctr.textContent = `${slots.length}/${MAX_BETS_PER_MATCH} bets`;
  const addBtn = document.getElementById('mbAddBtn_' + uid);
  if (addBtn) addBtn.style.display = slots.length < MAX_BETS_PER_MATCH && !isLocked ? '' : 'none';
}

/* ── Confirm all bets ── */
function confirmAllBets() {
  const m = db.matches.find(m=>m.id===_betMatchId);
  if (!m) return;
  if (mbIsMatchLocked(m)) { toast('🔒 Match has started — bets are locked','warn'); closeModal('betModal'); return; }
  const o = m.odds || {};
  if (!db.bets) db.bets = {};
  if (!db.bets[_betMatchId]) db.bets[_betMatchId] = {};

  let placed = 0, errors = [];

  db.users.forEach(u => {
    const slots = (_mbState[u.id] || []).slice(0, MAX_BETS_PER_MATCH);

    // Flush DOM values into slot state before processing
    slots.forEach((sl, i) => {
      const stEl = document.getElementById(`mbStake_${u.id}_${i}`);
      if (stEl) sl.stake = stEl.value;
      if (sl.market === 'exact') {
        const hEl = document.getElementById(`exactHome_${u.id}_${i}`);
        const aEl = document.getElementById(`exactAway_${u.id}_${i}`);
        if (hEl && aEl) sl.selection = `${parseInt(hEl.value)||0}-${parseInt(aEl.value)||0}`;
        const oEl = document.getElementById(`exactOdds_${u.id}_${i}`);
        if (oEl && parseFloat(oEl.value) >= 1.01) sl._exactOdds = parseFloat(oEl.value);
      }
    });

    const prevBets    = (db.bets[_betMatchId][u.id] || []);
    const keptOrigIds = new Set(slots.map(sl => sl._origId).filter(Boolean));

    // Refund stakes of previously-placed bets the user removed in this session
    prevBets.forEach(b => {
      if (b.status === 'pending' && !keptOrigIds.has(b.id)) {
        u.balance = parseFloat((u.balance + b.stake).toFixed(2));
      }
    });

    const finalBets = [];

    slots.forEach((sl, i) => {
      const stake = parseFloat(parseFloat(sl.stake || 0).toFixed(2));
      if (!sl.selection || stake <= 0) return;  // skip unfilled slots silently

      const odds = _mbGetOdds(u.id, i, sl.market, sl.selection, o);
      if (!odds || odds < 1.01) { errors.push(`${u.name} bet #${i+1}: no valid odds`); return; }

      if (sl._origId) {
        // Editing a previously placed pending bet
        const orig = prevBets.find(b => b.id === sl._origId && b.status === 'pending');
        if (orig) {
          const diff = stake - orig.stake;  // positive = extra deduction; negative = refund
          if (diff > u.balance) { errors.push(`${u.name} bet #${i+1}: insufficient balance`); return; }
          u.balance = parseFloat((u.balance - diff).toFixed(2));
          finalBets.push({ ...orig, market:sl.market, selection:sl.selection, stake, odds, goalLine:o.goalLine||2.5, updatedAt:new Date().toISOString() });
        } else {
          // Bet was already settled — treat as a new bet
          if (stake > u.balance) { errors.push(`${u.name} bet #${i+1}: insufficient balance`); return; }
          u.balance = parseFloat((u.balance - stake).toFixed(2));
          finalBets.push(_mbBuildBet(u.id, sl.market, sl.selection, stake, odds, o, finalBets.length));
        }
      } else {
        // Brand-new bet
        if (stake > u.balance) { errors.push(`${u.name} bet #${i+1}: insufficient balance`); return; }
        u.balance = parseFloat((u.balance - stake).toFixed(2));
        finalBets.push(_mbBuildBet(u.id, sl.market, sl.selection, stake, odds, o, finalBets.length));
      }
      placed++;
    });

    if (finalBets.length) db.bets[_betMatchId][u.id] = finalBets;
    else delete db.bets[_betMatchId][u.id];
  });

  save();
  closeModal('betModal');
  if (errors.length) errors.forEach(e => toast(e, 'warn'));
  if (placed > 0) toast(`${placed} bet${placed>1?'s':''} placed ✓`, 'success');
  else if (!errors.length) toast('No bets entered — fill in stake amounts to place bets', 'info');
  renderPage(getCurrentPage());
}

function _mbBuildBet(uid, market, selection, stake, odds, o, seq) {
  return {
    id:        'bet_' + Date.now() + '_' + uid + '_' + seq,
    matchId:   _betMatchId,
    userId:    uid,
    market, selection, stake, odds,
    goalLine:  o.goalLine || 2.5,
    status:    'pending',
    placedAt:  new Date().toISOString(),
  };
}

// ==========================================
// PART 3 — ODDS MANAGEMENT & SETTLEMENT
// ==========================================

/* ── SETTLEMENT ENGINE ──────────────────────
   Resolves every pending bet for a match.
   Formula:
     Win  → Profit = Stake × (Odds - 1)
             Return = Stake × Odds
     Loss → Profit = -Stake
             Return = 0
   Wallets updated automatically.
   Returns number of bets settled.
   ─────────────────────────────────────────── */
function settleBetsForMatch(m) {
  if (!m || m.status !== 'finished') return 0;
  if (!db.bets || !db.bets[m.id]) return 0;

  const hs  = m.homeScore ?? 0;
  const as  = m.awayScore ?? 0;
  const gl  = (m.odds && m.odds.goalLine) || 2.5;
  const totalGoals = hs + as;

  // Determine actual outcomes
  const actualResult = hs > as ? 'home' : hs < as ? 'away' : 'draw';
  const bttsMet      = hs > 0 && as > 0;
  const overMet      = totalGoals > gl;
  const underMet     = totalGoals < gl;

  let count = 0;

  for (const uid in db.bets[m.id]) {
    const user = db.users.find(u => u.id === uid);
    if (!user) continue;

    for (const bet of db.bets[m.id][uid]) {
      if (bet.status !== 'pending') continue;   // skip already settled

      let won = false;

      switch (bet.market) {
        case 'result':
          won = (bet.selection === actualResult);
          break;
        case 'btts':
          won = (bet.selection === 'yes') ? bttsMet : !bttsMet;
          break;
        case 'goals':
          won = (bet.selection === 'over') ? overMet : underMet;
          break;
        case 'exact': {
          // selection stored as "homeGoals-awayGoals"
          const [bH, bA] = (bet.selection || '').split('-').map(Number);
          won = (bH === hs && bA === as);
          break;
        }
        default:
          bet.status = 'void';
          continue;
      }

      if (won) {
        const profit  = parseFloat((bet.stake * (bet.odds - 1)).toFixed(2));
        const returns = parseFloat((bet.stake * bet.odds).toFixed(2));
        bet.status         = 'won';
        bet.profit         = profit;
        bet.returns        = returns;
        bet.settledAt      = new Date().toISOString();
        bet.settlementDate = bet.settledAt;
        // Credit winnings (stake already deducted when bet was placed)
        user.balance = parseFloat((user.balance + returns).toFixed(2));
        bet.balanceAfter   = user.balance;
      } else {
        bet.status         = 'lost';
        bet.profit         = -bet.stake;
        bet.returns        = 0;
        bet.settledAt      = new Date().toISOString();
        bet.settlementDate = bet.settledAt;
        // Stake already deducted — nothing more to do
        bet.balanceAfter   = user.balance;
      }
      count++;
    }
  }

  return count;
}

/* ── QUICK EDIT ODDS ─────────────────────── */
function openQuickOdds(matchId) {
  const m = db.matches.find(m => m.id === matchId);
  if (!m) return;
  if (m.status === 'finished') {
    toast('Odds cannot be changed after a match is finished', 'warn');
    return;
  }
  const o = m.odds || {};
  const gl = o.goalLine || 2.5;
  document.getElementById('quickOddsMatchId').value = matchId;
  document.getElementById('quickOddsTitle').textContent =
    `ODDS — ${escHtml(m.homeTeam)} vs ${escHtml(m.awayTeam)}`;
  document.getElementById('qoHome').value    = o.home    || '';
  document.getElementById('qoDraw').value    = o.draw    || '';
  document.getElementById('qoAway').value    = o.away    || '';
  document.getElementById('qoBttsYes').value = o.bttsYes || '';
  document.getElementById('qoBttsNo').value  = o.bttsNo  || '';
  document.getElementById('qoOver').value    = o.over    || '';
  document.getElementById('qoUnder').value   = o.under   || '';
  document.getElementById('qoGoalLine').value = String(gl);
  // Update over/under labels dynamically
  document.getElementById('qoOverLabel').textContent  = `Over ${gl} Goals`;
  document.getElementById('qoUnderLabel').textContent = `Under ${gl} Goals`;
  openModal('quickOddsModal');
}

document.getElementById('qoGoalLine').addEventListener('change', function() {
  const gl = this.value;
  document.getElementById('qoOverLabel').textContent  = `Over ${gl} Goals`;
  document.getElementById('qoUnderLabel').textContent = `Under ${gl} Goals`;
});

function saveQuickOdds() {
  const matchId = document.getElementById('quickOddsMatchId').value;
  const m = db.matches.find(m => m.id === matchId);
  if (!m) return;
  if (m.status === 'finished') { toast('Match already finished — odds locked', 'warn'); return; }

  const gl = parseFloat(document.getElementById('qoGoalLine').value) || 2.5;
  m.odds = {
    home:     parseFloat(document.getElementById('qoHome').value)    || 0,
    draw:     parseFloat(document.getElementById('qoDraw').value)    || 0,
    away:     parseFloat(document.getElementById('qoAway').value)    || 0,
    bttsYes:  parseFloat(document.getElementById('qoBttsYes').value) || 0,
    bttsNo:   parseFloat(document.getElementById('qoBttsNo').value)  || 0,
    over:     parseFloat(document.getElementById('qoOver').value)    || 0,
    under:    parseFloat(document.getElementById('qoUnder').value)   || 0,
    goalLine: gl,
  };
  save();
  toast(`Odds updated for ${m.homeTeam} vs ${m.awayTeam} ✓`, 'success');
  closeModal('quickOddsModal');
  renderPage(getCurrentPage());
}

/* ── SETTLEMENT PANEL ────────────────────── */
let _settlementMatchId = null;

function openSettlementPanel(matchId) {
  _settlementMatchId = matchId;
  const m = db.matches.find(m => m.id === matchId);
  if (!m) return;
  document.getElementById('settlementModalTitle').textContent =
    `SETTLEMENT — ${escHtml(m.homeTeam)} vs ${escHtml(m.awayTeam)}`;
  renderSettlementBody(m);
  // Show/hide the settle button
  const matchBets = db.bets[matchId] ? Object.values(db.bets[matchId]).flat() : [];
  const pendingCount = matchBets.filter(b => b.status === 'pending').length;
  document.getElementById('settleNowBtn').style.display = pendingCount > 0 ? 'inline-flex' : 'none';
  if (pendingCount === 0 && m.status === 'finished') {
    document.getElementById('settleNowBtn').style.display = 'none';
  }
  openModal('settlementModal');
}

function renderSettlementBody(m) {
  const hs = m.homeScore ?? 0;
  const as = m.awayScore ?? 0;
  const o  = m.odds || {};
  const gl = o.goalLine || 2.5;

  const matchBets = db.bets[m.id] ? Object.values(db.bets[m.id]).flat() : [];
  if (matchBets.length === 0) {
    document.getElementById('settlementModalBody').innerHTML =
      `<div class="empty-state"><div class="es-icon">💰</div><div class="es-title">No bets placed</div><div class="es-msg">No bets have been placed on this match yet.</div></div>`;
    return;
  }

  // Result strip
  let html = `<div class="result-strip">
    <div class="result-strip-team">${escHtml(m.homeEmoji||'🟢')} ${escHtml(m.homeTeam)}</div>
    ${m.status === 'finished'
      ? `<div class="result-strip-score">${hs} – ${as}</div>`
      : `<div class="result-strip-score" style="font-size:22px;color:var(--text-muted)">TBD</div>`}
    <div class="result-strip-team">${escHtml(m.awayTeam)} ${escHtml(m.awayEmoji||'🔵')}</div>
  </div>`;

  // Market label helper
  const mktLabel = { result:'Match Result', btts:'BTTS', goals:'Over/Under', exact:'Exact Score' };
  const selLabel = (bet) => {
    if (bet.market === 'result') return {home:'Home Win',draw:'Draw',away:'Away Win'}[bet.selection] || bet.selection;
    if (bet.market === 'btts')   return bet.selection === 'yes' ? 'BTTS Yes' : 'BTTS No';
    if (bet.market === 'goals')  return bet.selection === 'over' ? `Over ${gl}` : `Under ${gl}`;
    if (bet.market === 'exact')  return `Score ${bet.selection}`;
    return bet.selection;
  };
  const statusChip = (s) => {
    if (s === 'won')     return '<span class="settle-won">✓ WON</span>';
    if (s === 'lost')    return '<span class="settle-lost">✗ LOST</span>';
    if (s === 'void')    return '<span class="settle-void">— VOID</span>';
    return '<span class="settle-pending">⏳ PENDING</span>';
  };
  const profitStr = (bet) => {
    if (bet.status === 'pending') {
      // Show potential profit/return while pending
      const pot = (bet.stake * bet.odds).toFixed(2);
      const potP = (bet.stake * (bet.odds - 1)).toFixed(2);
      return `<div style="text-align:right;font-size:11px;color:var(--text-muted)">
        Pot. Return: <span style="color:var(--accent)">$${pot}</span><br>
        Pot. Profit: <span style="color:var(--win)">+$${potP}</span>
      </div>`;
    }
    if (bet.profit > 0)  return `<div class="settle-profit-pos">+$${bet.profit.toFixed(2)}</div>`;
    if (bet.profit < 0)  return `<div class="settle-profit-neg">-$${Math.abs(bet.profit).toFixed(2)}</div>`;
    return `<div class="settle-profit-zero">$0.00</div>`;
  };

  // Per-user rows
  html += `<div class="settle-panel"><div class="settle-panel-title">📋 Bet Results</div>`;

  let totalStake = 0, totalReturns = 0, totalProfit = 0, wonCount = 0, lostCount = 0;

  for (const u of db.users) {
    const ubets = (db.bets[m.id] || {})[u.id] || [];
    if (!ubets.length) continue;
    for (const bet of ubets) {
      totalStake += bet.stake;
      if (bet.status !== 'pending' && bet.status !== 'void') {
        totalReturns += (bet.returns || 0);
        totalProfit  += (bet.profit  || 0);
        if (bet.status === 'won')  wonCount++;
        if (bet.status === 'lost') lostCount++;
      }
      html += `<div class="settle-row">
        <div class="settle-user">${escHtml(u.name)}</div>
        <div class="settle-detail">
          ${mktLabel[bet.market]||bet.market} · <strong>${selLabel(bet)}</strong>
          · <span style="color:var(--gold);font-family:var(--font-display)">@${bet.odds.toFixed(2)}</span>
          · Stake: <strong>$${bet.stake.toFixed(2)}</strong>
        </div>
        ${statusChip(bet.status)}
        ${profitStr(bet)}
      </div>`;
    }
  }

  html += `</div>`;

  // Summary totals
  const pendingCount = matchBets.filter(b => b.status === 'pending').length;
  if (pendingCount < matchBets.length) {
    const netProfit = totalProfit;
    html += `<div class="settle-totals">
      <div class="settle-total-item">
        <div class="settle-total-val" style="color:var(--accent3)">$${totalStake.toFixed(2)}</div>
        <div class="settle-total-lbl">Total Staked</div>
      </div>
      <div class="settle-total-item">
        <div class="settle-total-val" style="color:var(--accent)">$${totalReturns.toFixed(2)}</div>
        <div class="settle-total-lbl">Total Returns</div>
      </div>
      <div class="settle-total-item">
        <div class="settle-total-val ${netProfit >= 0 ? 'profit-pos' : 'profit-neg'}">${netProfit >= 0 ? '+' : ''}$${netProfit.toFixed(2)}</div>
        <div class="settle-total-lbl">Net P&L</div>
      </div>
      <div class="settle-total-item">
        <div class="settle-total-val" style="color:var(--win)">${wonCount}W / <span style="color:var(--loss)">${lostCount}L</span></div>
        <div class="settle-total-lbl">Settled</div>
      </div>
    </div>`;
  }

  document.getElementById('settlementModalBody').innerHTML = html;
}

function settleMatchNow() {
  const m = db.matches.find(m => m.id === _settlementMatchId);
  if (!m) return;
  if (m.status !== 'finished') {
    toast('Set the match to Finished and enter the final score first', 'warn');
    return;
  }
  const count = settleBetsForMatch(m);
  save();
  if (count > 0) {
    toast(`✓ ${count} bet${count > 1 ? 's' : ''} settled — wallets updated`, 'success');
  } else {
    toast('No pending bets to settle', 'info');
  }
  // Refresh panel
  renderSettlementBody(m);
  document.getElementById('settleNowBtn').style.display = 'none';
  renderPage(getCurrentPage());
}

// ==========================================
// PART 4 — BET HISTORY & STATISTICS
// ==========================================

/* ── STATS CALCULATOR ──
   Returns a full stats object for one user (or all users if uid=null).
   ─────────────────────── */
function getBettingStats(uid = null) {
  let total = 0, won = 0, lost = 0, pending = 0, voided = 0;
  let totalStaked = 0, totalProfit = 0, totalReturns = 0;

  for (const mid in (db.bets || {})) {
    const userMap = db.bets[mid];
    const uids = uid ? [uid] : Object.keys(userMap);
    for (const u of uids) {
      for (const bet of (userMap[u] || [])) {
        total++;
        totalStaked += bet.stake || 0;
        if (bet.status === 'won')     { won++;     totalProfit  += bet.profit || 0;  totalReturns += bet.returns || 0; }
        else if (bet.status === 'lost')  { lost++;    totalProfit  += bet.profit || 0; }
        else if (bet.status === 'pending') pending++;
        else if (bet.status === 'void')    voided++;
      }
    }
  }

  const settled   = won + lost;
  const winRate   = settled > 0 ? (won / settled * 100) : 0;
  const roi       = totalStaked > 0 ? (totalProfit / totalStaked * 100) : 0;

  return { total, won, lost, pending, voided, settled,
           totalStaked, totalProfit, totalReturns, winRate, roi };
}

/* ── COLLECT ALL BETS FOR A USER (flat list, enriched) ── */
function collectUserBets(uid, filters = {}) {
  const rows = [];
  for (const mid in (db.bets || {})) {
    const ubets = (db.bets[mid][uid] || []);
    for (const bet of ubets) {
      if (filters.market && bet.market !== filters.market) continue;
      if (filters.status && bet.status !== filters.status)  continue;
      const match = db.matches.find(m => m.id === mid) || {};
      rows.push({
        ...bet,
        matchName: match.homeTeam && match.awayTeam
          ? `${match.homeTeam} vs ${match.awayTeam}` : 'Unknown Match',
        matchScore: match.status === 'finished'
          ? `${match.homeScore ?? '?'} – ${match.awayScore ?? '?'}` : null,
        matchDate: match.date || bet.placedAt || '',
      });
    }
  }
  // Sort newest first
  rows.sort((a, b) => new Date(b.matchDate || 0) - new Date(a.matchDate || 0));
  return rows;
}

/* ── LABEL HELPERS ── */
function marketLabel(mkt) {
  return { result:'Match Result', btts:'BTTS', goals:'Over/Under', exact:'Exact Score' }[mkt] || mkt;
}
function selectionLabel(bet) {
  if (bet.market === 'result')
    return { home:'Home Win', draw:'Draw', away:'Away Win' }[bet.selection] || bet.selection;
  if (bet.market === 'btts')
    return bet.selection === 'yes' ? 'BTTS Yes' : 'BTTS No';
  if (bet.market === 'goals') {
    const gl = bet.goalLine || 2.5;
    return bet.selection === 'over' ? `Over ${gl}` : `Under ${gl}`;
  }
  if (bet.market === 'exact') return `Score ${bet.selection}`;
  return bet.selection || '—';
}
function resultChip(status) {
  if (status === 'won')     return '<span class="res-won">✓ WON</span>';
  if (status === 'lost')    return '<span class="res-lost">✗ LOST</span>';
  if (status === 'pending') return '<span class="res-pending">⏳ PENDING</span>';
  return '<span class="res-void">— VOID</span>';
}
function profitCell(bet) {
  if (bet.status === 'pending') {
    const potP = (bet.stake * (bet.odds - 1)).toFixed(2);
    return `<span class="td-profit-zero" title="Potential: +$${potP}">—</span>`;
  }
  if (!bet.profit && bet.profit !== 0) return '<span class="td-profit-zero">—</span>';
  if (bet.profit > 0)  return `<span class="td-profit-pos">+$${bet.profit.toFixed(2)}</span>`;
  if (bet.profit < 0)  return `<span class="td-profit-neg">-$${Math.abs(bet.profit).toFixed(2)}</span>`;
  return `<span class="td-profit-zero">$0.00</span>`;
}

/* ── RENDER BET HISTORY PAGE ── */
function renderBetHistory() {
  // Populate player filter
  const pf = document.getElementById('histPlayerFilter');
  if (pf && pf.options.length <= 1) {
    db.users.forEach(u => {
      const o = document.createElement('option');
      o.value = u.id; o.textContent = u.name;
      pf.appendChild(o);
    });
  }

  const filterPlayer = (document.getElementById('histPlayerFilter') || {}).value || '';
  const filterMarket = (document.getElementById('histMarketFilter') || {}).value || '';
  const filterStatus = (document.getElementById('histStatusFilter') || {}).value || '';

  // ── Overall stats bar ──
  const globalStats = getBettingStats(filterPlayer || null);
  const statsEl = document.getElementById('histOverallStats');
  if (statsEl) {
    const profColor = globalStats.totalProfit >= 0 ? 'var(--win)' : 'var(--loss)';
    const roiColor  = globalStats.roi >= 0 ? 'var(--win)' : 'var(--loss)';
    statsEl.innerHTML = `
      <div class="so-item">
        <div class="so-val" style="color:var(--accent)">${globalStats.total}</div>
        <div class="so-lbl">Total Bets</div>
      </div>
      <div class="so-item">
        <div class="so-val" style="color:var(--win)">${globalStats.won}</div>
        <div class="so-lbl">Winning Bets</div>
      </div>
      <div class="so-item">
        <div class="so-val" style="color:var(--loss)">${globalStats.lost}</div>
        <div class="so-lbl">Losing Bets</div>
      </div>
      <div class="so-item">
        <div class="so-val" style="color:var(--accent3)">$${globalStats.totalStaked.toFixed(2)}</div>
        <div class="so-lbl">Total Wagered</div>
      </div>
      <div class="so-item">
        <div class="so-val" style="color:${profColor}">${globalStats.totalProfit >= 0 ? '+' : ''}$${globalStats.totalProfit.toFixed(2)}</div>
        <div class="so-lbl">Total P&L</div>
      </div>
      <div class="so-item">
        <div class="so-val" style="color:${roiColor}">${globalStats.roi.toFixed(1)}%</div>
        <div class="so-lbl">ROI %</div>
      </div>
      <div class="so-item">
        <div class="so-val" style="color:var(--gold)">${globalStats.winRate.toFixed(1)}%</div>
        <div class="so-lbl">Win Rate %</div>
      </div>
    `;
  }

  // ── Per-player accordion blocks ──
  const container = document.getElementById('histPlayerBlocks');
  if (!container) return;

  const usersToShow = filterPlayer
    ? db.users.filter(u => u.id === filterPlayer)
    : db.users;

  const filters = {};
  if (filterMarket) filters.market = filterMarket;
  if (filterStatus) filters.status = filterStatus;

  let html = '';

  for (const u of usersToShow) {
    const rows = collectUserBets(u.id, filters);
    const s    = getBettingStats(u.id);

    const profColor = s.totalProfit >= 0 ? 'var(--win)' : 'var(--loss)';
    const roiColor  = s.roi >= 0 ? 'var(--win)' : 'var(--loss)';

    // Mini stats in header
    const quickStats = `
      <div class="phb-quick-stats">
        <div class="phb-qs">
          <div class="phb-qs-val" style="color:var(--accent)">${s.total}</div>
          <div class="phb-qs-lbl">Bets</div>
        </div>
        <div class="phb-qs">
          <div class="phb-qs-val" style="color:var(--win)">${s.won}W</div>
          <div class="phb-qs-lbl">Won</div>
        </div>
        <div class="phb-qs">
          <div class="phb-qs-val" style="color:var(--loss)">${s.lost}L</div>
          <div class="phb-qs-lbl">Lost</div>
        </div>
        <div class="phb-qs">
          <div class="phb-qs-val" style="color:${profColor}">${s.totalProfit >= 0 ? '+' : ''}$${s.totalProfit.toFixed(2)}</div>
          <div class="phb-qs-lbl">P&L</div>
        </div>
        <div class="phb-qs">
          <div class="phb-qs-val" style="color:${roiColor}">${s.roi.toFixed(1)}%</div>
          <div class="phb-qs-lbl">ROI</div>
        </div>
        <div class="phb-qs">
          <div class="phb-qs-val" style="color:var(--gold)">${s.winRate.toFixed(1)}%</div>
          <div class="phb-qs-lbl">Win Rate</div>
        </div>
        <div class="phb-qs">
          <div class="phb-qs-val" style="color:var(--accent3)">$${s.totalStaked.toFixed(2)}</div>
          <div class="phb-qs-lbl">Wagered</div>
        </div>
      </div>`;

    // Build history table
    let tableHtml = '';
    if (rows.length === 0) {
      tableHtml = `<div class="hist-empty"><div class="hist-empty-ico">📭</div>No bets match the current filters</div>`;
    } else {
      tableHtml = `<div class="hist-table-wrap"><table class="hist-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Match</th>
            <th>Market</th>
            <th>Selection</th>
            <th>Stake</th>
            <th>Odds</th>
            <th>Result</th>
            <th>Profit / Loss</th>
            <th>Balance After</th>
          </tr>
        </thead>
        <tbody>`;

      for (const bet of rows) {
        const dt = bet.matchDate
          ? new Date(bet.matchDate).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' })
          : '—';
        const balAfter = bet.balanceAfter !== undefined
          ? `<span class="td-bal-after">$${parseFloat(bet.balanceAfter).toFixed(2)}</span>`
          : `<span class="td-profit-zero">—</span>`;

        tableHtml += `<tr>
          <td style="color:var(--text-muted);white-space:nowrap;font-size:11px">${dt}</td>
          <td class="td-match">${escHtml(bet.matchName)}${bet.matchScore ? `<br><span style="font-size:10px;color:var(--accent)">${bet.matchScore}</span>` : ''}</td>
          <td class="td-market">${marketLabel(bet.market)}</td>
          <td class="td-sel">${escHtml(selectionLabel(bet))}</td>
          <td class="td-stake">$${parseFloat(bet.stake).toFixed(2)}</td>
          <td class="td-odds">${parseFloat(bet.odds).toFixed(2)}</td>
          <td class="td-result">${resultChip(bet.status)}</td>
          <td>${profitCell(bet)}</td>
          <td>${balAfter}</td>
        </tr>`;
      }

      tableHtml += `</tbody></table></div>`;
    }

    // Detailed stats card (shown inside accordion)
    const statsCard = `
      <div class="stat-summary-grid" style="padding:16px 18px 0">
        <div class="stat-summary-card">
          <div class="ss-icon">🎯</div>
          <div class="ss-val" style="color:var(--accent)">${s.total}</div>
          <div class="ss-lbl">Total Bets</div>
          <div class="stat-bar-wrap"><div class="stat-bar-fill bar-blue" style="width:100%"></div></div>
        </div>
        <div class="stat-summary-card">
          <div class="ss-icon">✅</div>
          <div class="ss-val" style="color:var(--win)">${s.won}</div>
          <div class="ss-lbl">Winning Bets</div>
          <div class="stat-bar-wrap"><div class="stat-bar-fill bar-green" style="width:${s.settled > 0 ? (s.won/s.settled*100).toFixed(0) : 0}%"></div></div>
        </div>
        <div class="stat-summary-card">
          <div class="ss-icon">❌</div>
          <div class="ss-val" style="color:var(--loss)">${s.lost}</div>
          <div class="ss-lbl">Losing Bets</div>
          <div class="stat-bar-wrap"><div class="stat-bar-fill bar-red" style="width:${s.settled > 0 ? (s.lost/s.settled*100).toFixed(0) : 0}%"></div></div>
        </div>
        <div class="stat-summary-card">
          <div class="ss-icon">💵</div>
          <div class="ss-val" style="color:var(--accent3)">$${s.totalStaked.toFixed(2)}</div>
          <div class="ss-lbl">Total Wagered</div>
        </div>
        <div class="stat-summary-card">
          <div class="ss-icon">📊</div>
          <div class="ss-val" style="color:${profColor}">${s.totalProfit >= 0 ? '+' : ''}$${s.totalProfit.toFixed(2)}</div>
          <div class="ss-lbl">Total P&L</div>
          <div class="stat-bar-wrap"><div class="stat-bar-fill ${s.totalProfit >= 0 ? 'bar-green' : 'bar-red'}" style="width:${Math.min(Math.abs(s.roi), 100).toFixed(0)}%"></div></div>
        </div>
        <div class="stat-summary-card">
          <div class="ss-icon">📈</div>
          <div class="ss-val" style="color:${roiColor}">${s.roi.toFixed(1)}%</div>
          <div class="ss-lbl">ROI %</div>
          <div class="stat-bar-wrap"><div class="stat-bar-fill ${s.roi >= 0 ? 'bar-green' : 'bar-red'}" style="width:${Math.min(Math.abs(s.roi), 100).toFixed(0)}%"></div></div>
        </div>
        <div class="stat-summary-card">
          <div class="ss-icon">🏆</div>
          <div class="ss-val" style="color:var(--gold)">${s.winRate.toFixed(1)}%</div>
          <div class="ss-lbl">Win Rate %</div>
          <div class="stat-bar-wrap"><div class="stat-bar-fill bar-gold" style="width:${s.winRate.toFixed(0)}%"></div></div>
        </div>
      </div>`;

    html += `
      <div class="player-history-block" id="phb_${u.id}">
        <div class="phb-header" onclick="toggleHistoryBlock('${u.id}')">
          <div class="phb-avatar">${initials(u.name)}</div>
          <div class="phb-name">${escHtml(u.name)}</div>
          ${quickStats}
          <span class="phb-chevron" id="phb_chev_${u.id}">▼</span>
        </div>
        <div class="phb-body" id="phb_body_${u.id}">
          ${statsCard}
          <div style="padding:0 0 16px">${tableHtml}</div>
        </div>
      </div>`;
  }

  container.innerHTML = html || `<div class="empty-state"><div class="es-icon">📭</div><div class="es-title">No bets found</div><div class="es-msg">Place bets on matches to see history here</div></div>`;
}

/* ── TOGGLE ACCORDION ── */
function toggleHistoryBlock(uid) {
  const body = document.getElementById('phb_body_' + uid);
  const chev = document.getElementById('phb_chev_' + uid);
  if (!body) return;
  const isOpen = body.classList.contains('open');
  body.classList.toggle('open', !isOpen);
  if (chev) chev.classList.toggle('open', !isOpen);
}

// ==========================================
// PART 5 — PROFIT LEADERBOARD, CHARTS, ADVANCED
// ==========================================

/* ── PROFIT LEADERBOARD PAGE ── */
let _p5SortCol = 'profit', _p5SortDir = -1;
let _p5Charts = {};

function renderProfitLeaderboard() {
  const rows = db.users.map(u => {
    const s = getBettingStats(u.id);
    return { user: u, ...s };
  });

  // Sort
  const colMap = {
    name:    r => r.user.name,
    bal:     r => r.balance ?? 100,
    profit:  r => r.totalProfit,
    roi:     r => r.roi,
    wr:      r => r.winRate,
    bets:    r => r.total,
  };
  rows.sort((a,b) => {
    const av = colMap[_p5SortCol]?.(a) ?? 0;
    const bv = colMap[_p5SortCol]?.(b) ?? 0;
    return typeof av === 'string'
      ? av.localeCompare(bv) * _p5SortDir
      : (av - bv) * _p5SortDir;
  });

  const sorted = rows;
  const bestProfit = [...rows].sort((a,b)=>b.totalProfit-a.totalProfit)[0];
  const bestROI    = [...rows].filter(r=>r.total>0).sort((a,b)=>b.roi-a.roi)[0];

  // Highlight cards
  const p5mp = document.getElementById('p5MostProfitable');
  if (p5mp && bestProfit) {
    p5mp.innerHTML = `
      <div class="hof-crown">👑 MOST PROFITABLE</div>
      <div class="hof-winner-name">${escHtml(bestProfit.user.name)}</div>
      <div class="hof-winner-val" style="color:${bestProfit.totalProfit>=0?'var(--win)':'var(--loss)'}">${bestProfit.totalProfit>=0?'+':''}$${bestProfit.totalProfit.toFixed(2)}</div>
      <div class="hof-winner-sub">${bestProfit.total} bets · ${pct(bestProfit.winRate)} win rate · $${bestProfit.totalStaked.toFixed(2)} staked</div>`;
  }
  const p5br = document.getElementById('p5BestROI');
  if (p5br && bestROI) {
    p5br.innerHTML = `
      <div class="hof-crown roi-crown">📈 BEST ROI</div>
      <div class="hof-winner-name">${escHtml(bestROI.user.name)}</div>
      <div class="hof-winner-val" style="color:${bestROI.roi>=0?'var(--accent3)':'var(--loss)'}">${pct(bestROI.roi)}</div>
      <div class="hof-winner-sub">${bestROI.total} bets · ${bestROI.totalProfit>=0?'+':''}$${bestROI.totalProfit.toFixed(2)} profit · $${bestROI.totalStaked.toFixed(2)} staked</div>`;
  }

  // Leaderboard table
  function thSort(col, label) {
    const isActive = _p5SortCol === col;
    const cls = isActive ? (_p5SortDir === -1 ? 'th-sort-desc' : 'th-sort-asc') : '';
    return `<th class="${cls}" onclick="_p5Sort('${col}')">${label}</th>`;
  }
  const profitRankMap = {};
  [...rows].sort((a,b)=>b.totalProfit-a.totalProfit).forEach((r,i)=>profitRankMap[r.user.id]=i+1);

  document.getElementById('profitLbTable').innerHTML = `<div class="table-wrap"><table>
    <thead><tr>
      <th>Rank</th>
      ${thSort('name','Player')}
      ${thSort('bal','Balance')}
      ${thSort('profit','Net Profit')}
      ${thSort('roi','ROI %')}
      ${thSort('wr','Win Rate')}
      ${thSort('bets','Total Bets')}
    </tr></thead>
    <tbody>
    ${sorted.map((r, i) => {
      const rank = profitRankMap[r.user.id];
      const isChampion = rank === 1 && r.totalProfit > 0;
      return `<tr ${isChampion?'style="background:rgba(255,215,0,0.04)"':''}>
        <td>
          <span class="plb-rank plb-rank-${rank<=3?rank:'n'}">${rank <= 3 ? ['🥇','🥈','🥉'][rank-1] : rank}</span>
        </td>
        <td>
          <strong>${escHtml(r.user.name)}</strong>
          ${isChampion ? ' <span class="fav-market-chip" style="font-size:9px">LEADER</span>' : ''}
        </td>
        <td class="${r.user.balance >= (r.user.initialBalance??100) ? 'val-pos' : 'val-neg'}">$${(r.user.balance??100).toFixed(2)}</td>
        <td class="${r.totalProfit>0?'val-pos':r.totalProfit<0?'val-neg':'val-zero'}">${r.totalProfit>=0?'+':''}$${r.totalProfit.toFixed(2)}</td>
        <td class="${r.roi>0?'val-pos':r.roi<0?'val-neg':'val-zero'}">${pct(r.roi)}</td>
        <td class="${r.winRate>50?'val-pos':r.winRate>0&&r.winRate<50?'val-neg':'val-zero'}">${pct(r.winRate)}</td>
        <td style="color:var(--text-secondary)">${r.total}</td>
      </tr>`;
    }).join('')}
    </tbody>
  </table></div>`;

  // Charts
  _p5BuildCharts(rows);

  // Monthly betting stats
  _p5BuildMonthly();

  // Part 6: dedicated ROI Leaderboard (all 3 bets counted separately)
  renderROILeaderboard();
}

function _p5Sort(col) {
  if (_p5SortCol === col) _p5SortDir *= -1;
  else { _p5SortCol = col; _p5SortDir = -1; }
  renderProfitLeaderboard();
}

function _p5BuildCharts(rows) {
  if (typeof Chart === 'undefined') {
    ensureChartJs().then(() => _p5BuildCharts(rows)).catch(() => {});
    return;
  }
  ['p5ChartProfit','p5ChartROI','p5ChartBalance'].forEach(id => {
    if (_p5Charts[id]) { _p5Charts[id].destroy(); delete _p5Charts[id]; }
  });
  const isDark = document.documentElement.dataset.theme !== 'light';
  const gc = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';
  const tc = isDark ? '#8890aa' : '#4a5568';
  const labels = rows.map(r => r.user.name);
  const base = (yTitle) => ({
    responsive:true, maintainAspectRatio:false,
    plugins:{ legend:{display:false} },
    scales:{
      x:{ ticks:{color:tc,font:{family:'Barlow Condensed',size:10}}, grid:{color:gc} },
      y:{ ticks:{color:tc,font:{family:'Barlow Condensed',size:10}}, grid:{color:gc}, title:{ display:!!yTitle, text:yTitle, color:tc, font:{size:11} } }
    }
  });

  const profits = rows.map(r => parseFloat(r.totalProfit.toFixed(2)));
  _p5Charts['p5ChartProfit'] = new Chart(document.getElementById('p5ChartProfit'), {
    type:'bar',
    data:{ labels, datasets:[{ data:profits,
      backgroundColor: profits.map(v=>v>=0?'rgba(0,230,118,0.55)':'rgba(255,82,82,0.55)'),
      borderColor:     profits.map(v=>v>=0?'#00e676':'#ff5252'),
      borderWidth:2, borderRadius:4 }] },
    options:base('$')
  });

  const rois = rows.map(r => parseFloat(r.roi.toFixed(1)));
  _p5Charts['p5ChartROI'] = new Chart(document.getElementById('p5ChartROI'), {
    type:'bar',
    data:{ labels, datasets:[{ data:rois,
      backgroundColor: rois.map(v=>v>=0?'rgba(79,195,247,0.55)':'rgba(255,107,53,0.55)'),
      borderColor:     rois.map(v=>v>=0?'#4fc3f7':'#ff6b35'),
      borderWidth:2, borderRadius:4 }] },
    options:base('%')
  });

  const curBal  = rows.map(r => parseFloat((r.user.balance??100).toFixed(2)));
  const initBal = rows.map(r => r.user.initialBalance??100);
  _p5Charts['p5ChartBalance'] = new Chart(document.getElementById('p5ChartBalance'), {
    type:'bar',
    data:{ labels, datasets:[
      { label:'Current Balance', data:curBal,  backgroundColor:'rgba(0,230,118,0.5)',  borderColor:'#00e676', borderWidth:2, borderRadius:4 },
      { label:'Initial Balance', data:initBal, backgroundColor:'rgba(255,255,255,0.08)', borderColor:'rgba(255,255,255,0.2)', borderWidth:2, borderRadius:4 },
    ]},
    options:{ responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{ display:true, labels:{ color:tc, font:{family:'Barlow Condensed',size:11} } } },
      scales:{ x:{ ticks:{color:tc,font:{family:'Barlow Condensed',size:10}}, grid:{color:gc} },
               y:{ ticks:{color:tc,font:{family:'Barlow Condensed',size:10}}, grid:{color:gc} } } }
  });
}

function _p5BuildMonthly() {
  const map = {};
  for (const mid in (db.bets||{})) {
    const m = db.matches.find(m=>m.id===mid);
    if (!m || m.status!=='finished') continue;
    const d = new Date(matchTimeMs(m));
    if (isNaN(d)) continue;
    const key = d.getFullYear()+'-'+(d.getMonth()+1).toString().padStart(2,'0');
    const lbl = d.toLocaleString('default',{month:'short',year:'numeric'});
    if (!map[key]) map[key]={ label:lbl, bets:0, won:0, lost:0, stake:0, profit:0 };
    for (const uid in db.bets[mid]) {
      for (const bet of db.bets[mid][uid]) {
        if (bet.status==='pending'||bet.status==='void') continue;
        map[key].bets++;
        map[key].stake += bet.stake;
        map[key].profit += (bet.profit||0);
        if (bet.status==='won') map[key].won++;
        else map[key].lost++;
      }
    }
  }
  const months = Object.values(map).sort((a,b)=>a.label.localeCompare(b.label));
  const el = document.getElementById('p5MonthlyStats');
  if (!el) return;
  if (!months.length) { el.innerHTML='<div class="empty-state"><div class="es-msg">No finished match bets yet</div></div>'; return; }
  el.innerHTML = `<div class="monthly-stats-grid">${months.map(m=>{
    const wr = (m.won+m.lost)>0 ? (m.won/(m.won+m.lost)*100).toFixed(0) : 0;
    const profColor = m.profit>=0?'var(--win)':'var(--loss)';
    return `<div class="monthly-stat-card">
      <div class="msc-month">${m.label}</div>
      <div class="msc-row"><span>Total Bets</span><strong style="color:var(--accent)">${m.bets}</strong></div>
      <div class="msc-row"><span>Won / Lost</span><strong><span style="color:var(--win)">${m.won}</span> / <span style="color:var(--loss)">${m.lost}</span></strong></div>
      <div class="msc-row"><span>Win Rate</span><strong style="color:var(--gold)">${wr}%</strong></div>
      <div class="msc-row"><span>Staked</span><strong style="color:var(--accent3)">$${m.stake.toFixed(2)}</strong></div>
      <div class="msc-row"><span>Net P&L</span><strong style="color:${profColor}">${m.profit>=0?'+':''}$${m.profit.toFixed(2)}</strong></div>
    </div>`;
  }).join('')}</div>`;
}

/* ── USER PROFILE TABS (Part 5) ── */
function switchProfileTab(uid, tab) {
  const el = document.getElementById('profileTabContent_'+uid);
  if (!el) return;
  // Update active tab
  el.closest('[id^="userProfileContent"]')?.querySelectorAll('.ptab').forEach(t => {
    t.classList.toggle('active', t.getAttribute('onclick')?.includes("'"+tab+"'"));
  });
  if (tab === 'bethistory')  el.innerHTML = _buildProfileBetHistory(uid);
  if (tab === 'plhistory')   el.innerHTML = _buildProfilePLHistory(uid);
  if (tab === 'walletlog')   el.innerHTML = _buildProfileWallet(uid);
}

function _getFavMarket(uid) {
  const mktCount = {};
  for (const mid in (db.bets||{})) {
    for (const bet of (db.bets[mid][uid]||[])) {
      mktCount[bet.market] = (mktCount[bet.market]||0)+1;
    }
  }
  const top = Object.entries(mktCount).sort((a,b)=>b[1]-a[1])[0];
  return top ? top[0] : null;
}

function _buildProfileBetHistory(uid) {
  const rows = collectUserBets(uid, {});
  const s    = getBettingStats(uid);
  const fav  = _getFavMarket(uid);
  const favLabels = { result:'Match Result', btts:'BTTS', goals:'Over/Under', exact:'Exact Score' };
  if (!rows.length) return `<div class="empty-state"><div class="es-icon">📭</div><div class="es-title">No bets yet</div><div class="es-msg">Place bets on upcoming matches</div></div>`;
  return `
    <div class="flex gap-8 mb-12 flex-wrap">
      ${fav ? `<div class="fav-market-chip">⭐ Favourite: ${favLabels[fav]||fav}</div>` : ''}
      <div class="stat-chip chip-green">${s.won}W</div>
      <div class="stat-chip chip-red">${s.lost}L</div>
      <div class="stat-chip chip-blue">${pct(s.winRate)} win rate</div>
    </div>
    <div class="card" style="padding:0;max-height:320px;overflow-y:auto">
      <div class="hist-table-wrap"><table class="hist-table">
        <thead><tr><th>Match</th><th>Market</th><th>Selection</th><th>Stake</th><th>Odds</th><th>Result</th><th>P&L</th></tr></thead>
        <tbody>
          ${rows.map(b=>`<tr>
            <td class="td-match">${escHtml(b.matchName)}</td>
            <td class="td-market">${marketLabel(b.market)}</td>
            <td class="td-sel">${escHtml(selectionLabel(b))}</td>
            <td class="td-stake">$${b.stake.toFixed(2)}</td>
            <td class="td-odds">${b.odds.toFixed(2)}</td>
            <td class="td-result">${resultChip(b.status)}</td>
            <td>${profitCell(b)}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
    </div>`;
}

function _buildProfilePLHistory(uid) {
  const rows = collectUserBets(uid, {}).filter(b=>b.status!=='pending'&&b.status!=='void');
  if (!rows.length) return `<div class="empty-state"><div class="es-icon">📊</div><div class="es-title">No settled bets</div><div class="es-msg">P&L history appears after bets are settled</div></div>`;
  let running = 0;
  const cumRows = rows.map(b=>{ running+=b.profit||0; return {...b,cumulative:running}; });
  return `<div class="card" style="padding:0;max-height:320px;overflow-y:auto">
    <table class="hist-table">
      <thead><tr><th>Match</th><th>Market</th><th>P&L</th><th>Cumulative</th><th>Balance After</th></tr></thead>
      <tbody>
        ${cumRows.map(b=>`<tr>
          <td class="td-match">${escHtml(b.matchName)}</td>
          <td class="td-market">${marketLabel(b.market)}</td>
          <td>${profitCell(b)}</td>
          <td class="${b.cumulative>=0?'td-profit-pos':'td-profit-neg'}">${b.cumulative>=0?'+':''}$${b.cumulative.toFixed(2)}</td>
          <td class="td-bal-after">${b.balanceAfter!==undefined?'$'+parseFloat(b.balanceAfter).toFixed(2):'—'}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  </div>`;
}

function _buildProfileWallet(uid) {
  const u = db.users.find(u=>u.id===uid);
  if (!u) return '';
  const s = getBettingStats(uid);
  const change = (u.balance??100) - (u.initialBalance??100);
  return `<div class="wallet-profile-strip">
    <div class="wps-title">🏦 Wallet Overview</div>
    <div class="wps-grid">
      <div class="wps-item"><div class="wps-val" style="color:var(--accent)">$${(u.balance??100).toFixed(2)}</div><div class="wps-lbl">Current Balance</div></div>
      <div class="wps-item"><div class="wps-val" style="color:var(--text-muted)">$${(u.initialBalance??100).toFixed(2)}</div><div class="wps-lbl">Initial Balance</div></div>
      <div class="wps-item"><div class="wps-val" style="color:var(--accent3)">$${(u.balance??100).toFixed(2)}</div><div class="wps-lbl">Available Balance</div></div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:14px">
      <div class="wps-item"><div class="wps-val ${change>=0?'text-win':'text-loss'}">${change>=0?'+':''}$${change.toFixed(2)}</div><div class="wps-lbl">Total P&amp;L</div></div>
      <div class="wps-item"><div class="wps-val text-accent">${s.total}</div><div class="wps-lbl">Total Bets</div></div>
      <div class="wps-item"><div class="wps-val" style="color:var(--accent3)">$${s.totalStaked.toFixed(2)}</div><div class="wps-lbl">Total Stake</div></div>
      <div class="wps-item"><div class="wps-val ${s.roi>=0?'text-win':'text-loss'}">${pct(s.roi)}</div><div class="wps-lbl">ROI %</div></div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:10px">
      <div class="wps-item"><div class="wps-val" style="color:var(--accent)">$${s.totalReturns.toFixed(2)}</div><div class="wps-lbl">Total Return</div></div>
      <div class="wps-item"><div class="wps-val" style="color:var(--win)">${s.won}</div><div class="wps-lbl">Winning Bets</div></div>
      <div class="wps-item"><div class="wps-val" style="color:var(--loss)">${s.lost}</div><div class="wps-lbl">Losing Bets</div></div>
      <div class="wps-item"><div class="wps-val" style="color:var(--gold)">${s.winRate.toFixed(1)}%</div><div class="wps-lbl">Win Rate %</div></div>
    </div>
    <div style="margin-top:12px"><button class="btn btn-sm btn-primary" onclick="openWalletEditForUser('${uid}')">⚙️ Edit Balance</button></div>
  </div>`;
}

/* ── CSV EXPORT ── */
function exportCSV() {
  const rows = [];
  const headers = ['Player','Match','Date','Market','Selection','Stake','Odds','Result','Profit/Loss','Balance After'];
  rows.push(headers);
  for (const mid in (db.bets||{})) {
    const m = db.matches.find(m=>m.id===mid);
    for (const uid in db.bets[mid]) {
      const u = db.users.find(u=>u.id===uid);
      for (const bet of db.bets[mid][uid]) {
        const dt = bet.placedAt ? new Date(bet.placedAt).toLocaleDateString('en-GB') : '';
        rows.push([
          u?.name||'', m?`${m.homeTeam} vs ${m.awayTeam}`:mid,
          dt, bet.market, bet.selection,
          bet.stake.toFixed(2), bet.odds.toFixed(2),
          bet.status, (bet.profit||0).toFixed(2),
          bet.balanceAfter !== undefined ? parseFloat(bet.balanceAfter).toFixed(2) : ''
        ]);
      }
    }
  }
  const csv = rows.map(r=>r.map(v=>'"'+String(v||'').replace(/"/g,'""')+'"').join(',')).join('\n');
  const blob = new Blob([csv],{type:'text/csv'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href=url; a.download=`footballiq_bets_${new Date().toISOString().slice(0,10)}.csv`;
  a.click(); URL.revokeObjectURL(url);
  toast('CSV exported ✓','success');
}

// ==========================================
// MULTI-PREDICTION SYSTEM
// ==========================================

const MAX_PREDS_PER_MATCH = 3;

/* ============================================================
   MULTI-PREDICTION STORAGE API  (Part 2)
   Centralized, backward-compatible access to:
       db.predictions[matchId][userId] = [ pred1, pred2, pred3 ]
   Rules enforced here, at the data layer:
     • Up to MAX_PREDS_PER_MATCH (3) predictions per user per match
     • Each prediction is stored independently as its own array item
     • Predictions can be edited / deleted only before the match starts
     • Predictions are locked once the match has started / finished
     • Legacy single-object predictions are read as a 1-element array
   These helpers are ADDITIVE — existing inline access keeps working
   unchanged; new/refactored code can route through this API to get
   the rules enforced consistently.
   ============================================================ */

/* Normalize any stored value (legacy single object OR new array) into an array. */
function mpNormalizePredList(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') return [{ type: 'result', ...raw }];
  return [];
}

/* Resolve a match argument that may be either a matchId string or a match object. */
function mpResolveMatch(matchOrId) {
  if (matchOrId && typeof matchOrId === 'object') return matchOrId;
  return db.matches.find(m => m.id === matchOrId) || null;
}

/* A match is locked once it is finished OR its kickoff time has passed. */
function mpIsMatchLocked(matchOrId) {
  const m = mpResolveMatch(matchOrId);
  if (!m) return false;
  if (m.status === 'finished') return true;
  return !!(m.date && realNowMs() > matchTimeMs(m));
}

/* Read a user's predictions for a match as a normalized array (never null). */
function mpGetPredictions(matchId, userId) {
  return mpNormalizePredList((db.predictions[matchId] || {})[userId]);
}

/* How many more predictions this user may still add for this match. */
function mpRemainingSlots(matchId, userId) {
  return Math.max(0, MAX_PREDS_PER_MATCH - mpGetPredictions(matchId, userId).length);
}

/* Whether a user can still add a prediction (match unlocked AND under the cap). */
function mpCanAddPrediction(matchId, userId) {
  return !mpIsMatchLocked(matchId) && mpRemainingSlots(matchId, userId) > 0;
}

/* Replace a user's full prediction list (enforces lock + 3-cap).
   Passing an empty list clears the user's predictions for the match.
   Returns the stored array, or null if the match is locked. */
function mpSetPredictions(matchId, userId, predictions) {
  if (mpIsMatchLocked(matchId)) return null;
  const list = (predictions || []).slice(0, MAX_PREDS_PER_MATCH);
  if (!db.predictions[matchId]) db.predictions[matchId] = {};
  if (list.length) db.predictions[matchId][userId] = list;
  else delete db.predictions[matchId][userId];
  save();
  return list;
}

/* Append one prediction (enforces lock + 3-cap).
   Returns the new array, or null if the match is locked or already full. */
function mpAddPrediction(matchId, userId, prediction) {
  if (!mpCanAddPrediction(matchId, userId)) return null;
  const list = mpGetPredictions(matchId, userId);
  list.push(prediction);
  return mpSetPredictions(matchId, userId, list);
}

/* Edit one prediction slot in place (enforces lock).
   Returns the new array, or null if the match is locked or index is invalid. */
function mpUpdatePrediction(matchId, userId, index, prediction) {
  if (mpIsMatchLocked(matchId)) return null;
  const list = mpGetPredictions(matchId, userId);
  if (index < 0 || index >= list.length) return null;
  list[index] = prediction;
  return mpSetPredictions(matchId, userId, list);
}

/* Delete one prediction slot (enforces lock).
   Returns the new array, or null if the match is locked or index is invalid. */
function mpDeletePrediction(matchId, userId, index) {
  if (mpIsMatchLocked(matchId)) return null;
  const list = mpGetPredictions(matchId, userId);
  if (index < 0 || index >= list.length) return null;
  list.splice(index, 1);
  return mpSetPredictions(matchId, userId, list);
}

/* ── LABEL HELPERS ── */
function mpSlotLabel(p) {
  const type = p.type || 'result';
  if (type === 'result' || p.outcome) {
    return p.outcome === 'home' ? 'H Win' : p.outcome === 'draw' ? 'Draw' : p.outcome === 'away' ? 'A Win' : '—';
  }
  if (type === 'exact') return `${p.homeGoals ?? 0}-${p.awayGoals ?? 0}`;
  if (type === 'btts') return p.value === 'yes' ? 'BTTS Y' : 'BTTS N';
  if (type === 'goals') {
    const gl = p.goalLine || 2.5;
    return p.value === 'over' ? `O${gl}` : `U${gl}`;
  }
  return '—';
}

/* ── EVALUATE SINGLE PREDICTION SLOT ── */
function mpEvalPred(p, m) {
  const type = p.type || 'result';
  const hs = m.homeScore ?? 0, as = m.awayScore ?? 0;
  const ao = getActualOutcome(m);
  if (type === 'result' || p.outcome) return p.outcome === ao;
  if (type === 'exact') {
    if (p.homeGoals === hs && p.awayGoals === as) return true;
    // Part 3: an exact-score pick also counts as correct when its implied
    // outcome (home/draw/away) matches the real result.
    return mpImpliedOutcome(p.homeGoals, p.awayGoals) === ao;
  }
  if (type === 'btts') {
    const btts = hs > 0 && as > 0;
    return p.value === 'yes' ? btts : !btts;
  }
  if (type === 'goals') {
    const gl = parseFloat(p.goalLine || 2.5);
    const total = hs + as;
    return p.value === 'over' ? total > gl : total < gl;
  }
  return false;
}

/* ── OUTCOME IMPLIED BY A SCORELINE (Part 3) ──
   Lets exact-score picks earn outcome credit when the precise score misses. */
function mpImpliedOutcome(hg, ag) {
  if (hg > ag) return 'home';
  if (hg < ag) return 'away';
  return 'draw';
}

/* ── SCORE A SINGLE PREDICTION SLOT (Part 3) ──
   Returns { correct, points }. Correctness comes from mpEvalPred (which now
   credits exact-score picks for a matching outcome). Points granularity:
     • exact scoreline hit ............ 3 pts
     • any other correct slot ......... 1 pt   (incl. outcome-only exact)
     • wrong .......................... 0 pts                                */
function mpScorePred(p, m) {
  const correct = mpEvalPred(p, m);
  if (!correct) return { correct: false, points: 0 };
  const type = p.type || 'result';
  if (type === 'exact' && !p.outcome) {
    const hs = m.homeScore ?? 0, as = m.awayScore ?? 0;
    const exactHit = p.homeGoals === hs && p.awayGoals === as;
    return { correct: true, points: exactHit ? 3 : 1 };
  }
  return { correct: true, points: 1 };
}

/* ── MULTI-PREDICTION MODAL STATE ── */
let _mpMatchId = null;
let _mpUserId  = null;      // null = all users
let _mpState   = {};        // uid → [{type,outcome,value,homeGoals,awayGoals,goalLine}]

function openMultiPredModal(matchId, userId) {
  // PART 1 — role scoping: non-admins may only manage their own predictions.
  if (window.Auth && !Auth.isAdmin()) {
    const ownId = Auth.currentUserId();
    if (!ownId) { toast('Your account is not linked to a player profile.', 'error'); return; }
    if (userId && userId !== ownId) { toast('You can only manage your own predictions.', 'warn'); return; }
    userId = ownId;
  }
  _mpMatchId = matchId;
  _mpUserId  = userId || null;
  const m = db.matches.find(m => m.id === matchId);
  if (!m) return;

  document.getElementById('multiPredTitle').textContent =
    `PREDICTIONS — ${escHtml(m.homeTeam)} vs ${escHtml(m.awayTeam)}`;

  _renderMultiPredBody(m);
  openModal('multiPredModal');
}

function _renderMultiPredBody(m) {
  const isLocked = m.status === 'finished' || (m.date && realNowMs() > matchTimeMs(m));
  const usersToShow = _mpUserId ? [db.users.find(u => u.id === _mpUserId)] : db.users;
  _mpState = {};

  let html = `<div class="mpm-match-header">
    <div style="text-align:center"><div style="font-size:28px">${m.homeEmoji||'🟢'}</div><div class="font-condensed fw-bold" style="font-size:13px">${escHtml(m.homeTeam)}</div></div>
    <div class="font-display" style="font-size:20px;color:var(--text-muted)">VS</div>
    <div style="text-align:center"><div style="font-size:28px">${m.awayEmoji||'🔵'}</div><div class="font-condensed fw-bold" style="font-size:13px">${escHtml(m.awayTeam)}</div></div>
  </div>`;

  if (isLocked) html += `<div class="mpm-locked">🔒 Match has started — predictions are locked and cannot be edited.</div>`;

  for (const u of usersToShow) {
    if (!u) continue;
    const rawPred = (db.predictions[m.id] || {})[u.id];
    const existing = Array.isArray(rawPred) ? JSON.parse(JSON.stringify(rawPred))
      : (rawPred ? [{ type:'result', outcome:rawPred.outcome||null, homeGoals:rawPred.homeGoals??0, awayGoals:rawPred.awayGoals??0 }] : []);

    // Ensure at least 1 slot shown; cap at MAX
    const slots = existing.length ? existing : [{ type:'result' }];
    _mpState[u.id] = slots;

    const slotsHtml = slots.map((sl, i) => _renderSlotHtml(u.id, i, sl, m, isLocked)).join('');
    const canAdd = !isLocked && slots.length < MAX_PREDS_PER_MATCH;

    html += `<div class="mpm-user-block" id="mpuBlock_${u.id}">
      <div class="mpm-user-title">
        <span>👤 ${escHtml(u.name)}</span>
        <span style="font-size:10px;color:var(--text-muted)">${slots.length}/${MAX_PREDS_PER_MATCH} predictions</span>
      </div>
      <div class="mpm-slots-list" id="mpSlots_${u.id}">${slotsHtml}</div>
      ${canAdd ? `<button class="mpm-add-slot" onclick="mpAddSlot('${u.id}')">+ Add Prediction</button>` : ''}
    </div>`;
  }
  document.getElementById('multiPredBody').innerHTML = html;
}

function _renderSlotHtml(uid, idx, sl, m, isLocked) {
  const type = sl.type || 'result';
  const gl = sl.goalLine || 2.5;
  const typeTabs = ['result','exact','btts','goals'].map(t =>
    `<button class="mpm-type-btn ${type===t?'active':''}" onclick="mpSwitchType('${uid}',${idx},'${t}')"
      ${isLocked?'disabled':''}>
      ${t==='result'?'Result':t==='exact'?'Score':t==='btts'?'BTTS':'O/U'}
    </button>`
  ).join('');

  let inputsHtml = '';
  if (type === 'result') {
    const sel = sl.outcome || '';
    inputsHtml = `<div class="mpm-outcome-btns">
      ${[['home',`🏠 ${escHtml(m.homeTeam)}`],['draw','🤝 Draw'],['away',`✈️ ${escHtml(m.awayTeam)}`]].map(([v,lbl])=>
        `<button class="mpm-ob ${sel===v?'sel-'+v:''}" onclick="mpSelect('${uid}',${idx},'outcome','${v}')" ${isLocked?'disabled':''}>${lbl}</button>`
      ).join('')}
    </div>`;
  } else if (type === 'exact') {
    inputsHtml = `<div class="mpm-score-row">
      <input class="mpm-score-in" type="number" min="0" max="20" value="${sl.homeGoals??0}"
        oninput="mpSetScore('${uid}',${idx},'homeGoals',this.value)" ${isLocked?'disabled':''}>
      <span class="mpm-dash">–</span>
      <input class="mpm-score-in" type="number" min="0" max="20" value="${sl.awayGoals??0}"
        oninput="mpSetScore('${uid}',${idx},'awayGoals',this.value)" ${isLocked?'disabled':''}>
    </div>`;
  } else if (type === 'btts') {
    const sel = sl.value || '';
    inputsHtml = `<div class="mpm-outcome-btns">
      <button class="mpm-ob ${sel==='yes'?'sel-yes':''}" onclick="mpSelect('${uid}',${idx},'value','yes')" ${isLocked?'disabled':''}>✅ Yes</button>
      <button class="mpm-ob ${sel==='no'?'sel-no':''}" onclick="mpSelect('${uid}',${idx},'value','no')" ${isLocked?'disabled':''}>❌ No</button>
    </div>`;
  } else if (type === 'goals') {
    const sel = sl.value || '';
    inputsHtml = `<div class="mpm-outcome-btns">
      <button class="mpm-ob ${sel==='over'?'sel-over':''}" onclick="mpSelect('${uid}',${idx},'value','over')" ${isLocked?'disabled':''}>📈 Over ${gl}</button>
      <button class="mpm-ob ${sel==='under'?'sel-under':''}" onclick="mpSelect('${uid}',${idx},'value','under')" ${isLocked?'disabled':''}>📉 Under ${gl}</button>
    </div>
    <select class="form-control" style="width:auto;margin-top:6px;font-size:12px" onchange="mpSetGL('${uid}',${idx},this.value)" ${isLocked?'disabled':''}>
      ${[0.5,1.5,2.5,3.5,4.5].map(g=>`<option value="${g}" ${g===gl?'selected':''}>${g} Goals</option>`).join('')}
    </select>`;
  }

  return `<div class="mpm-slot" id="mpSlot_${uid}_${idx}">
    <div class="mpm-slot-header">
      <span class="mpm-slot-label">Prediction #${idx+1}</span>
      <div style="display:flex;align-items:center;gap:6px">
        <div class="mpm-slot-type-tabs">${typeTabs}</div>
        ${!isLocked ? `<button class="mpm-del-slot" onclick="mpRemoveSlot('${uid}',${idx})" title="Delete this prediction">✕</button>` : ''}
      </div>
    </div>
    <div class="mpm-slot-inputs">${inputsHtml}</div>
  </div>`;
}

/* ── SLOT STATE MUTATIONS (re-render affected slot only) ── */
function mpSwitchType(uid, idx, type) {
  if (!_mpState[uid]) return;
  const gl = _mpState[uid][idx]?.goalLine || 2.5;
  _mpState[uid][idx] = { type, goalLine: gl };
  _reRenderSlots(uid);
}

function mpSelect(uid, idx, key, val) {
  if (!_mpState[uid]?.[idx]) return;
  _mpState[uid][idx][key] = val;
  _reRenderSlots(uid);
}

function mpSetScore(uid, idx, key, val) {
  if (!_mpState[uid]?.[idx]) return;
  _mpState[uid][idx][key] = parseInt(val) || 0;
}

function mpSetGL(uid, idx, val) {
  if (!_mpState[uid]?.[idx]) return;
  _mpState[uid][idx].goalLine = parseFloat(val);
  _reRenderSlots(uid);
}

function mpAddSlot(uid) {
  if (!_mpState[uid]) return;
  if (_mpState[uid].length >= MAX_PREDS_PER_MATCH) { toast(`Max ${MAX_PREDS_PER_MATCH} predictions per user`, 'warn'); return; }
  _mpState[uid].push({ type: 'result' });
  _reRenderSlots(uid);
}

function mpRemoveSlot(uid, idx) {
  if (!_mpState[uid]) return;
  _mpState[uid].splice(idx, 1);
  _reRenderSlots(uid);
}

function _reRenderSlots(uid) {
  const m = db.matches.find(m => m.id === _mpMatchId);
  if (!m) return;
  const isLocked = m.status === 'finished' || (m.date && realNowMs() > matchTimeMs(m));
  const slotsEl = document.getElementById('mpSlots_' + uid);
  if (!slotsEl) return;
  slotsEl.innerHTML = _mpState[uid].length
    ? _mpState[uid].map((sl, i) => _renderSlotHtml(uid, i, sl, m, isLocked)).join('')
    : `<div style="text-align:center;padding:14px;color:var(--text-muted);font-size:12px">No predictions — click "Add Prediction" below, or Save to clear this player's picks for this match.</div>`;
  // Update counter
  const block = document.getElementById('mpuBlock_' + uid);
  if (block) {
    const counter = block.querySelector('.mpm-user-title span:last-child');
    if (counter) counter.textContent = `${_mpState[uid].length}/${MAX_PREDS_PER_MATCH} predictions`;
    // Toggle add button
    const addBtn = block.querySelector('.mpm-add-slot');
    if (addBtn) addBtn.style.display = _mpState[uid].length < MAX_PREDS_PER_MATCH && !isLocked ? '' : 'none';
  }
}

/* ── SAVE MULTI-PREDICTIONS ── */
function saveMultiPredictions() {
  const matchId = _mpMatchId;
  if (!matchId) return;
  const m = db.matches.find(m => m.id === matchId);
  if (!m) return;
  if (m.status === 'finished' || (m.date && realNowMs() > matchTimeMs(m))) {
    toast('Match has started — predictions are locked', 'warn');
    closeModal('multiPredModal');
    return;
  }
  if (!db.predictions[matchId]) db.predictions[matchId] = {};
  let saved = 0, cleared = 0;
  for (const uid in _mpState) {
    const slots = _mpState[uid].filter(sl => {
      const t = sl.type || 'result';
      if (t === 'result') return !!sl.outcome;
      if (t === 'exact') return sl.homeGoals !== undefined && sl.awayGoals !== undefined;
      if (t === 'btts' || t === 'goals') return !!sl.value;
      return false;
    });
    if (!slots.length) {
      // User deleted all their predictions for this match — clear them out
      if (db.predictions[matchId][uid]) {
        delete db.predictions[matchId][uid];
        cleared++;
      }
      continue;
    }
    // Read exact score inputs directly from DOM (most current)
    slots.forEach((sl, i) => {
      if (sl.type === 'exact') {
        const hEl = document.querySelector(`#mpSlot_${uid}_${i} .mpm-score-in:first-of-type`);
        const aEl = document.querySelector(`#mpSlot_${uid}_${i} .mpm-score-in:last-of-type`);
        if (hEl) sl.homeGoals = parseInt(hEl.value) || 0;
        if (aEl) sl.awayGoals = parseInt(aEl.value) || 0;
      }
      sl.id = 'mp' + i + '_' + Date.now();
      sl.savedAt = new Date().toISOString();
    });
    db.predictions[matchId][uid] = slots.slice(0, MAX_PREDS_PER_MATCH);
    saved++;
  }
  save();
  closeModal('multiPredModal');
  const parts = [];
  if (saved)   parts.push(`${saved} player(s) saved`);
  if (cleared) parts.push(`${cleared} player(s) cleared`);
  toast(parts.length ? parts.join(' · ') + ' ✓' : 'No changes made', 'success');
  renderPage(getCurrentPage());
}

/* ── SMART LEADERBOARD ── */
function getSmartScore(uid) {
  // Part 7: prediction accuracy must count every slot independently.
  // getMultiPredStats iterates each of the up-to-3 slots per match, so
  // mp.acc = correct_slots / total_slots × 100.  Using it instead of
  // getUserStats().outRate (match-level) means all 3 predictions and
  // all 3 bets affect the score independently.
  const mp = getMultiPredStats(uid);
  const bs = getBettingStats(uid);
  const predAcc     = mp.acc || 0;                                  // per-slot accuracy %
  const roi         = bs.roi || 0;                                  // already multi-bet
  const profitScore = Math.min(Math.max(bs.totalProfit, -50), 50);  // capped ±50
  return parseFloat((predAcc + roi + profitScore).toFixed(2));
}

function renderSmartLeaderboard() {
  const el = document.getElementById('smartLeaderboardSection');
  if (!el) return;

  const scores = db.users.map(u => {
    const ps = getUserStats(u.id);
    const bs = getBettingStats(u.id);
    const mp = getMultiPredStats(u.id);   // per-slot; all 3 predictions count
    const ss = getSmartScore(u.id);
    return { u, ps, bs, mp, ss };
  }).sort((a, b) => b.ss - a.ss);

  const maxSS = scores[0]?.ss || 1;

  el.innerHTML = `
    <div class="smart-lb-card">
      <div class="smart-lb-title">⚡ Combined Smart Leaderboard</div>
      <div class="smart-lb-sub">Smart Score = Per-Slot Prediction Accuracy % + ROI % + Profit Score (max ±50) &nbsp;·&nbsp; all 3 predictions &amp; bets count independently</div>
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Rank</th><th>Player</th><th>Smart Score</th>
            <th>Pred Acc %</th><th>ROI %</th><th>Profit</th><th>Pred Points</th>
          </tr></thead>
          <tbody>
            ${scores.map(({ u, bs, mp, ss }, i) => `<tr>
              <td><span class="rank-badge rank-${i<3?i+1:'other'}">${i+1}</span></td>
              <td><strong>${escHtml(u.name)}</strong></td>
              <td>
                <div style="font-family:var(--font-display);font-size:18px;color:var(--accent)">${ss.toFixed(1)}</div>
                <div class="smart-score-bar"><div class="smart-score-fill" style="width:${Math.max(0,ss/Math.max(maxSS,1)*100).toFixed(0)}%"></div></div>
              </td>
              <td class="${mp.acc>=50?'text-win':mp.acc>0?'text-loss':''}">${pct(mp.acc)}</td>
              <td class="${bs.roi>=0?'text-win':'text-loss'}">${pct(bs.roi)}</td>
              <td class="${bs.totalProfit>=0?'text-win':'text-loss'}">${bs.totalProfit>=0?'+':''}$${bs.totalProfit.toFixed(2)}</td>
              <td style="color:var(--gold);font-family:var(--font-display);font-size:18px">${mp.points}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid-3 mt-20">
      <!-- Free Prediction Leaderboard (per-slot: Total/Correct/Accuracy/Points) -->
      <div class="card">
        <div class="card-title mb-12">🎯 Free Prediction Leaderboard</div>
        ${(() => {
          const mpScores = db.users.map(u => ({ u, mp: getMultiPredStats(u.id) }))
            .sort((a,b) => b.mp.points - a.mp.points || b.mp.acc - a.mp.acc);
          return mpScores.map(({u,mp},i)=>`
            <div class="lb-row">
              <div class="lb-rank"><span class="rank-badge rank-${i<3?i+1:'other'}">${i+1}</span></div>
              <div class="lb-user">${escHtml(u.name)}</div>
              <div style="font-family:var(--font-condensed);font-size:11px;color:var(--text-muted)" title="Correct / Total predictions">${mp.correctSlots}/${mp.totalSlots} · ${pct(mp.acc)}</div>
              <div style="font-family:var(--font-display);font-size:16px;color:var(--gold);margin-left:8px">${mp.points}pts</div>
            </div>`).join('') || '<div class="empty-state" style="padding:20px"><div class="es-msg">No predictions yet</div></div>';
        })()}
      </div>
      <!-- Betting Profit Leaderboard -->
      <div class="card">
        <div class="card-title mb-12">💰 Betting Profit Leaderboard</div>
        ${[...scores].sort((a,b)=>b.bs.totalProfit-a.bs.totalProfit).map(({u,bs},i)=>`
          <div class="lb-row">
            <div class="lb-rank"><span class="rank-badge rank-${i<3?i+1:'other'}">${i+1}</span></div>
            <div class="lb-user">${escHtml(u.name)}</div>
            <div style="font-size:11px;color:var(--text-muted)">${bs.total}b</div>
            <div class="${bs.totalProfit>=0?'text-win':'text-loss'} lb-val" style="margin-left:6px">${bs.totalProfit>=0?'+':''}$${bs.totalProfit.toFixed(2)}</div>
          </div>`).join('')}
      </div>
      <!-- ROI Leaderboard -->
      <div class="card">
        <div class="card-title mb-12">📈 ROI Leaderboard</div>
        ${[...scores].filter(d=>d.bs.total>0).sort((a,b)=>b.bs.roi-a.bs.roi).map(({u,bs},i)=>`
          <div class="lb-row">
            <div class="lb-rank"><span class="rank-badge rank-${i<3?i+1:'other'}">${i+1}</span></div>
            <div class="lb-user">${escHtml(u.name)}</div>
            <div style="font-size:11px;color:var(--text-muted)">$${bs.totalStaked.toFixed(0)}</div>
            <div class="${bs.roi>=0?'text-win':'text-loss'} lb-val" style="margin-left:6px">${pct(bs.roi)}</div>
          </div>`).join('')||'<div class="empty-state" style="padding:20px"><div class="es-msg">No settled bets yet</div></div>'}
      </div>
    </div>`;
}

/* ── PREDICTION LEADERBOARD  (Part 6) ─────────────────────────────────────
   Ranks all users by prediction performance.
   Uses getMultiPredStats which iterates every prediction slot, so all 3
   per-user per-match slots count as independent predictions automatically.
   ──────────────────────────────────────────────────────────────────────── */
function renderPredictionLeaderboard() {
  const el = document.getElementById('predictionLeaderboardSection');
  if (!el) return;

  const rows = db.users
    .map(u => ({ u, mp: getMultiPredStats(u.id) }))
    .sort((a, b) => b.mp.points - a.mp.points || b.mp.acc - a.mp.acc);

  const tbody = rows.map(({ u, mp }, i) => {
    const isFirst  = i === 0 && mp.totalSlots > 0;
    const rowCls   = isFirst ? 'lb-top-row' : i < 3 ? 'lb-podium-row' : '';
    const accCls   = mp.acc >= 60 ? 'val-pos' : mp.acc > 0 && mp.acc < 40 ? 'val-neg' : '';
    return `<tr class="${rowCls}">
      <td><span class="rank-badge rank-${i < 3 ? i + 1 : 'other'}">${i + 1}</span></td>
      <td><strong>${isFirst ? '👑 ' : ''}${escHtml(u.name)}</strong></td>
      <td>${mp.totalSlots}</td>
      <td class="text-win">${mp.correctSlots}</td>
      <td class="text-loss">${mp.wrongSlots}</td>
      <td class="${accCls}" style="font-family:var(--font-display)">${mp.acc.toFixed(1)}%</td>
      <td style="font-family:var(--font-display);font-size:18px;color:var(--gold)">${mp.points}</td>
    </tr>`;
  }).join('');

  el.innerHTML = `
    <div class="section-title mt-24 mb-16">
      <span class="icon">🎯</span> Prediction Leaderboard
      <span style="font-size:11px;font-weight:400;color:var(--text-muted);margin-left:8px">all 3 slots count separately</span>
    </div>
    <div class="table-wrap"><table>
      <thead><tr>
        <th>Rank</th><th>Player</th><th>Total Preds</th>
        <th>Correct</th><th>Incorrect</th><th>Accuracy %</th><th>Points</th>
      </tr></thead>
      <tbody>${tbody}</tbody>
    </table></div>`;
}

/* ── ROI LEADERBOARD  (Part 6) ─────────────────────────────────────────────
   Ranks all users by ROI %, then net profit as tiebreaker.
   Uses getBettingStats which iterates the full per-user bet array, so all 3
   bets per user per match count as independent bets automatically.
   ──────────────────────────────────────────────────────────────────────── */
function renderROILeaderboard() {
  const el = document.getElementById('roiLeaderboardSection');
  if (!el) return;

  const rows = db.users
    .map(u => ({ u, s: getBettingStats(u.id) }))
    .sort((a, b) => b.s.roi - a.s.roi || b.s.totalProfit - a.s.totalProfit);

  const tbody = rows.map(({ u, s }, i) => {
    const isFirst  = i === 0 && s.total > 0;
    const rowCls   = isFirst ? 'lb-top-row' : i < 3 ? 'lb-podium-row' : '';
    const roiCls   = s.roi > 0 ? 'val-pos' : s.roi < 0 ? 'val-neg' : '';
    const pnlCls   = s.totalProfit > 0 ? 'val-pos' : s.totalProfit < 0 ? 'val-neg' : '';
    return `<tr class="${rowCls}">
      <td><span class="rank-badge rank-${i < 3 ? i + 1 : 'other'}">${i + 1}</span></td>
      <td><strong>${isFirst ? '👑 ' : ''}${escHtml(u.name)}</strong></td>
      <td>${s.total}</td>
      <td class="text-win">${s.won}</td>
      <td class="text-loss">${s.lost}</td>
      <td style="color:var(--accent3)">$${s.totalStaked.toFixed(2)}</td>
      <td class="${pnlCls}">${s.totalProfit >= 0 ? '+' : ''}$${s.totalProfit.toFixed(2)}</td>
      <td class="${roiCls}" style="font-family:var(--font-display)">${s.roi.toFixed(1)}%</td>
      <td style="color:var(--gold)">${s.winRate.toFixed(1)}%</td>
    </tr>`;
  }).join('');

  el.innerHTML = `
    <div class="section-title mt-24 mb-16">
      <span class="icon">📈</span> ROI Leaderboard
      <span style="font-size:11px;font-weight:400;color:var(--text-muted);margin-left:8px">all 3 bets count separately</span>
    </div>
    <div class="table-wrap"><table>
      <thead><tr>
        <th>Rank</th><th>Player</th><th>Bets</th>
        <th>Won</th><th>Lost</th><th>Staked</th>
        <th>Net Profit</th><th>ROI %</th><th>Win Rate</th>
      </tr></thead>
      <tbody>${tbody}</tbody>
    </table></div>`;
}

/* ── MULTI-PRED STATS FOR PROFILE (extends getUserStats) ──
   Per-slot statistics across ALL prediction types (result, exact, btts, goals).
   This is the "official" multi-prediction stat block requested in Part 2:
     - Total Predictions
     - Correct Predictions
     - Incorrect Predictions
     - Prediction Accuracy %
     - Prediction Points
   Scoring: result=1pt, exact=3pts, btts=1pt, goals=1pt (per correct slot). */
function getMultiPredStats(uid) {
  const finished = db.matches.filter(m => m.status === 'finished');
  let totalSlots = 0, correctSlots = 0, wrongSlots = 0, points = 0;
  const marketCounts = { result:0, exact:0, btts:0, goals:0 };

  for (const m of finished) {
    const rawPred = (db.predictions[m.id] || {})[uid];
    const arr = Array.isArray(rawPred) ? rawPred : (rawPred ? [rawPred] : []);
    for (const p of arr) {
      totalSlots++;
      const t = p.type || 'result';
      marketCounts[t] = (marketCounts[t] || 0) + 1;
      const { correct, points: slotPts } = mpScorePred(p, m);
      if (correct) {
        correctSlots++;
        points += slotPts;
      } else {
        wrongSlots++;
      }
    }
  }

  const acc = totalSlots > 0 ? correctSlots / totalSlots * 100 : 0;
  const favMkt = Object.entries(marketCounts).sort((a,b)=>b[1]-a[1])[0]?.[0] || null;
  return { totalSlots, correctSlots, wrongSlots, acc, points, favMkt, marketCounts };
}

/* ── AGGREGATE MULTI-PRED STATS FOR ALL USERS (drives leaderboards) ── */
function getAllMultiPredStats() {
  return db.users.map(u => ({ user: u, stats: getMultiPredStats(u.id) }));
}

/* ── RENDER: PER-SLOT PREDICTION STATS CARD ──
   Shows the 5 required metrics for one user. Used in user profile
   and can be reused anywhere a compact stats summary is needed. */
function renderPredictionStatsCard(uid) {
  const s = getMultiPredStats(uid);
  const favLabels = { result:'Match Result', exact:'Exact Score', btts:'BTTS', goals:'Over/Under' };
  return `<div class="grid-4 mb-16">
    <div class="card card-sm text-center">
      <div class="card-title">Total Predictions</div>
      <div class="stat-value stat-accent" style="font-size:28px">${s.totalSlots}</div>
    </div>
    <div class="card card-sm text-center">
      <div class="card-title">Correct</div>
      <div class="stat-value" style="font-size:28px;color:var(--win)">${s.correctSlots}</div>
    </div>
    <div class="card card-sm text-center">
      <div class="card-title">Incorrect</div>
      <div class="stat-value" style="font-size:28px;color:var(--loss)">${s.wrongSlots}</div>
    </div>
    <div class="card card-sm text-center">
      <div class="card-title">Accuracy %</div>
      <div class="stat-value" style="font-size:28px;color:var(--accent3)">${pct(s.acc)}</div>
    </div>
  </div>
  <div class="flex gap-12 flex-wrap mb-12">
    <div class="stat-chip chip-gold" style="font-size:13px;padding:6px 14px">⭐ ${s.points} Prediction Points</div>
    ${s.favMkt ? `<div class="fav-market-chip">⭐ Favourite: ${favLabels[s.favMkt]||s.favMkt}</div>` : ''}
  </div>`;
}

init();
