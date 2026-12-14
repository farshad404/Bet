/* ============================================================
   KDB - METHOD LAB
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
    currentSeason: null,
    seasons: [],
    seasonsResetV1: true,
    users: DEFAULT_USERS.map((n,i)=>({ id:'u'+i, name:n, balance:100, initialBalance:100 })),
    matches: [],
    bets: {},
    methods: [],
    activeMethodId: null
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
    u.role = (u.role === 'admin') ? 'admin' : 'regular'; // VIP removed: former VIPs are regular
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
  // One-time migration (2026-12-13): clear all existing/default seasons.
  // Matches are kept and become unassigned/general. Seasons created
  // after this migration are kept (flag persists in the saved data).
  if (!d.seasonsResetV1) {
    d.seasons = [];
    d.currentSeason = null;
    d.seasonMatches = {};
    d.matches.forEach(m => { m.seasonId = null; m.seasonIds = []; m.global = false; });
    d.seasonsResetV1 = true;
  }
  if (!d.seasons.some(x => x.id === d.currentSeason))
    d.currentSeason = d.seasons.length ? d.seasons[0].id : null;
  // Points predictions removed (2026-12-13): drop legacy prediction stores.
  delete d.predictions; delete d.seasonPredictions; delete d.predSubmissions;
  ['bets', 'seasonBets'].forEach(k => {
    if (d[k] !== undefined && !isPlainObject(d[k])) throw new Error(k + ' must be an object');
    if (!d[k]) d[k] = {};
  });
  if (d.methods !== undefined && !Array.isArray(d.methods)) throw new Error('methods must be a list');
  d.methods = (d.methods || []).filter(m => isPlainObject(m) && m.id && m.name).map(m => ({
    id:String(m.id), name:String(m.name), color:m.color||'#ffd700', market:m.market||'all',
    rule:m.rule||'', oddsMin:(typeof m.oddsMin==='number'?m.oddsMin:null),
    oddsMax:(typeof m.oddsMax==='number'?m.oddsMax:null), league:m.league||'',
    bankroll:(typeof m.bankroll==='number'&&isFinite(m.bankroll))?m.bankroll:100,
    strategy:['flat','percent','kelly'].includes(m.strategy)?m.strategy:'flat',
    stakeValue:(typeof m.stakeValue==='number'&&isFinite(m.stakeValue))?m.stakeValue:5
  }));
  if (!d.methods.some(m => m.id === d.activeMethodId))
    d.activeMethodId = d.methods.length ? d.methods[0].id : null;
  // Legacy single-object bets -> arrays; drop orphan match refs.
  for (const store of [d.bets]) {
    for (const mid of Object.keys(store)) {
      if (!isPlainObject(store[mid])) { delete store[mid]; continue; }
      for (const uid of Object.keys(store[mid])) {
        const v = store[mid][uid];
        if (v && !Array.isArray(v)) store[mid][uid] = [v];
        if (!Array.isArray(store[mid][uid])) delete store[mid][uid];
      }
    }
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

function getUserStats(userId) {
  const bets = [];
  for (const mid in (db.bets || {})) (db.bets[mid][userId] || []).forEach(b => bets.push(b));
  const settledBets = bets.filter(b => b.status === 'won' || b.status === 'lost')
    .sort((x,y)=>new Date(x.placedAt||0)-new Date(y.placedAt||0));
  const won = settledBets.filter(b=>b.status==='won').length;
  const lost = settledBets.length - won;
  const staked = settledBets.reduce((s,b)=>s+(+b.stake||0),0);
  const profit = settledBets.reduce((s,b)=>s+(+b.profit||0),0);
  let curW=0,curL=0,maxW=0,maxL=0;
  settledBets.forEach(b=>{ if(b.status==='won'){curW++;curL=0;maxW=Math.max(maxW,curW);} else {curL++;curW=0;maxL=Math.max(maxL,curL);} });
  let cw=0,cl=0;
  for(let k=settledBets.length-1;k>=0;k--){ if(settledBets[k].status==='won'){if(cl===0)cw++;else break;} else {if(cw===0)cl++;else break;} }
  return { total:settledBets.length, totalBets:bets.length, won, lost,
    winRate:settledBets.length?won/settledBets.length*100:0,
    staked, profit, roi:staked>0?profit/staked*100:0,
    maxWinStreak:maxW, maxLossStreak:maxL, currentWinStreak:cw, currentLossStreak:cl };
}
function getAllUserStats() { return db.users.map(u => ({ user:u, stats:getUserStats(u.id) })); }

// ==========================================
// UI HELPERS
// ==========================================
function showPage(name) {
  // Legacy routes after tab merges
  if (name==='bethistory') name='methodlab';
  if (name==='rankings') name='dashboard';
  if (name==='data') { openDataSettings(); return; }
  const names = ['dashboard','matches','methodlab','teamlab','users'];
  if (!names.includes(name)) name='dashboard';
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.nav-tab').forEach(t=>t.classList.remove('active'));
  document.getElementById('page-'+name).classList.add('active');
  const tabs = document.querySelectorAll('.nav-tab');
  const idx = names.indexOf(name);
  if (tabs[idx]) tabs[idx].classList.add('active');
  document.querySelectorAll('.bottom-nav button').forEach(b=>b.classList.toggle('active', b.dataset.page===name));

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
  if (name==='dashboard') { renderDashboard(); renderRankings(); }
  else if (name==='matches') renderMatches();
  else if (name==='methodlab') { if (window.MethodLab) MethodLab.render(); renderBetHistory(); }
  else if (name==='teamlab') { if (window.TeamLab) TeamLab.render(); }
  else if (name==='users') renderUsers();
}
function openDataSettings() {
  if (window.Auth && !Auth.isAdmin()) { toast('Access Denied — Data settings are admin-only.','error'); return; }
  openModal('dataModal'); renderDataPage();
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
  const selects = ['matchSeason','matchSeasonFilter'];
  for (const id of selects) {
    const el = document.getElementById(id);
    if (!el) continue;
    const hasAll = el.querySelector('option[value=""]');
    const val = el.value;
    el.innerHTML = (hasAll ? '<option value="">All Seasons</option>' : '<option value="">No season</option>') +
      db.seasons.map(s=>`<option value="${escHtml(s.id)}">${escHtml(s.name)}</option>`).join('');
    el.value = [...el.options].some(o=>o.value===val) ? val : '';
  }
  // match season defaults to the current season when one exists
  const ms = document.getElementById('matchSeason');
  if (ms && !ms.value && db.currentSeason) ms.value = db.currentSeason;
}

function pct(v) { return v.toFixed(1)+'%'; }
function initials(name) { return name.split(' ').map(w=>w[0]||'').join('').substring(0,2).toUpperCase(); }

// ==========================================
// DASHBOARD
// ==========================================
function renderDashboard() {
  populateSeasonSelects();
  renderSeasonBadges();
  const totalMatches = db.matches.length;
  const finishedMatches = db.matches.filter(m=>m.status==='finished').length;
  const upcomingMatches = db.matches.filter(m=>m.status==='upcoming').length;
  const allBets = Object.values(db.bets||{}).flatMap(byUser=>Object.values(byUser).flat());
  const gs = getBettingStats();
  document.getElementById('heroStats').innerHTML = [
    {val:totalMatches,lbl:'Matches'},{val:upcomingMatches,lbl:'Upcoming'},
    {val:allBets.length,lbl:'Bets'},{val:(db.methods||[]).length,lbl:'Methods'},
  ].map(s=>`<div class="hero-stat"><div class="hero-stat-val">${s.val}</div><div class="hero-stat-lbl">${s.lbl}</div></div>`).join('');
  document.getElementById('dashStats').innerHTML = `
    <div class="card card-sm"><div class="card-title">🏦 Total Profit</div>
      <div class="stat-value ${gs.totalProfit>=0?'stat-accent':''}" style="${gs.totalProfit<0?'color:var(--loss)':''}">${gs.totalProfit>=0?'+':''}$${gs.totalProfit.toFixed(2)}</div>
      <div class="stat-label">${gs.settled} settled · ${gs.pending} pending</div></div>
    <div class="card card-sm"><div class="card-title">📈 Settled ROI</div>
      <div class="stat-value" style="color:${gs.roi>=0?'var(--accent3)':'var(--loss)'}">${pct(gs.roi)}</div>
      <div class="stat-label">settled bets only</div></div>
    <div class="card card-sm"><div class="card-title">🎯 Win Rate</div>
      <div class="stat-value" style="color:var(--accent2)">${pct(gs.winRate)}</div>
      <div class="stat-label">${gs.won}W / ${gs.lost}L</div></div>
    <div class="card card-sm"><div class="card-title">🧪 Methods</div>
      <div class="stat-value stat-accent">${(db.methods||[]).length}</div>
      <div class="stat-label">in Method Lab</div></div>`;
  const recent=[...db.matches].sort((x,y)=>new Date(y.date)-new Date(x.date)).slice(0,6);
  document.getElementById('dashRecentMatches').innerHTML = recent.length
    ? recent.map(renderMatchCard).join('')
    : `<div class="empty-state" style="grid-column:1/-1"><div class="es-icon">⚽</div><div class="es-title">No matches yet</div><div class="es-msg">Create your first match to get started</div></div>`;
}

function renderSeasonBadges() {
  const el = document.getElementById('seasonBadges');
  if (!db.seasons.length) {
    el.innerHTML = '<span class="season-empty-note">No seasons yet — matches are general. Add one when you need it.</span>';
    return;
  }
  el.innerHTML = db.seasons.map(s=>
    `<div class="season-badge ${s.id===db.currentSeason?'active-season':''}" onclick="setCurrentSeason('${s.id}')">${escHtml(s.name)}</div>`
  ).join('');
}

function setCurrentSeason(id) {
  db.currentSeason = id;
  save();
  renderDashboard();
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
  const seasonName = (db.seasons.find(s=>s.id===m.seasonId)||{name:''}).name;
  const dateStr = m.date ? new Date(matchTimeMs(m)).toLocaleDateString('en-GB',{timeZone:'Asia/Tehran',weekday:'short',day:'numeric',month:'short',year:'numeric'}) : '—';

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
      <div class="match-meta">${dateStr}${seasonName?' · '+escHtml(seasonName):''}${m.category?' · '+escHtml(m.category):''}${m.providerFixtureId?' · ⇩ API':''}</div>
      <span class="match-status-badge">${m.status==='finished'?'✓ Finished':'⏳ Upcoming'}</span>
    </div>
    <div class="match-body">
      <div class="match-teams">
        <div class="team-info">
          <div class="team-emoji">${m.providerHomeLogo?`<img class="provider-team-logo" src="${escHtml(m.providerHomeLogo)}" alt="" loading="lazy">`:(m.homeEmoji||'🟢')}</div>
          <div class="team-name">${escHtml(m.homeTeam)}</div>
        </div>
        <div>
          <div class="match-vs">VS</div>
          ${m.status==='finished'
            ? `<div class="match-score">${m.homeScore} – ${m.awayScore}</div>`
            : `<div class="match-score tbd">TBD</div>`}
        </div>
        <div class="team-info">
          <div class="team-emoji">${m.providerAwayLogo?`<img class="provider-team-logo" src="${escHtml(m.providerAwayLogo)}" alt="" loading="lazy">`:(m.awayEmoji||'🔵')}</div>
          <div class="team-name">${escHtml(m.awayTeam)}</div>
        </div>
      </div>
      ${oddsPills}
    </div>
    <div id="providerResult-${m.id}"></div>
    <div class="match-footer">
      <div class="prediction-dist" title="Bets on this match">
        <div class="pred-dist-item"><span class="pred-dist-label">BETS</span><span class="pred-dist-pct" style="color:var(--gold)">${matchBets.length}</span></div>
        <div class="pred-dist-item"><span class="pred-dist-label">PENDING</span><span class="pred-dist-pct">${pendingBets}</span></div>
        <div class="pred-dist-item"><span class="pred-dist-label">SETTLED</span><span class="pred-dist-pct">${settledBets}</span></div>
      </div>
      <div class="flex gap-8">
        ${(!window.Auth || Auth.isAdmin() || (window.SeasonAccess && SeasonAccess.canManageMatch(m))) ? `<button class="btn-icon" title="Edit Match" onclick="editMatch('${m.id}')">✏️</button>` : ''}
        ${(!window.Auth || Auth.isAdmin() || (window.SeasonAccess && SeasonAccess.canManageMatch(m))) && m.status==='upcoming' ? `<button class="odds-edit-btn" onclick="openQuickOdds('${m.id}')">📊 Odds</button>` : ''}
        ${m.providerFixtureId && m.status==='upcoming' && (!window.Auth || Auth.isAdmin() || (window.SeasonAccess && SeasonAccess.canManageMatch(m))) ? `<button class="odds-edit-btn" onclick="FixtureImport.checkResult('${m.id}')">↻ Check result</button>` : ''}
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
  const seasonId = document.getElementById('matchSeason').value || null;
  const providerMeta = {
    providerFixtureId: document.getElementById('providerFixtureId')?.value || null,
    provider: document.getElementById('providerName')?.value || null,
    providerCompetitionCode: document.getElementById('providerCompetitionCode')?.value || null,
    providerHomeTeamId: document.getElementById('providerHomeTeamId')?.value || null,
    providerAwayTeamId: document.getElementById('providerAwayTeamId')?.value || null,
    providerHomeLogo: document.getElementById('providerHomeLogo')?.value || null,
    providerAwayLogo: document.getElementById('providerAwayLogo')?.value || null,
    providerVenue: document.getElementById('providerVenue')?.value || null,
    providerOddsSource: document.getElementById('providerOddsSource')?.value || null,
  };
  if (providerMeta.providerFixtureId && db.matches.some(m=>m.providerFixtureId===providerMeta.providerFixtureId && m.id!==id)) {
    toast('This API fixture is already added','warn'); return;
  }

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
      Object.assign(m, {homeTeam,awayTeam,date:matchDate,status,category,homeEmoji,awayEmoji,seasonId,homeScore,awayScore,odds}, providerMeta);
      // AUTO-SETTLE: if match just became finished, settle all pending bets
      if (wasUpcoming && status === 'finished') {
        const settled = settleBetsForMatch(m);
        if (settled > 0) toast(`⚡ Auto-settled ${settled} bet${settled>1?'s':''} ✓`, 'success');
      }
    }
    toast('Match updated ✓','success');
  } else {
    const nm = { id:'m'+Date.now(), homeTeam, awayTeam, date:matchDate, status, category, homeEmoji, awayEmoji, seasonId, homeScore, awayScore, odds, ...providerMeta };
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
  document.getElementById('matchSeason').value = m.seasonId || '';
  const setHidden=(id,v)=>{const el=document.getElementById(id);if(el)el.value=v||'';};
  setHidden('providerFixtureId',m.providerFixtureId); setHidden('providerName',m.provider);
  setHidden('providerCompetitionCode',m.providerCompetitionCode); setHidden('providerHomeTeamId',m.providerHomeTeamId);
  setHidden('providerAwayTeamId',m.providerAwayTeamId); setHidden('providerHomeLogo',m.providerHomeLogo);
  setHidden('providerAwayLogo',m.providerAwayLogo); setHidden('providerVenue',m.providerVenue);
  setHidden('providerOddsSource',m.providerOddsSource);
  const importNote=document.getElementById('fixtureImportNote');
  if(importNote){importNote.style.display=m.providerFixtureId?'block':'none';
    importNote.textContent=m.providerFixtureId?('⇩ API fixture · '+(m.provider||'provider')+(m.providerVenue?' · '+m.providerVenue:'')+(m.providerOddsSource?' · Odds: '+m.providerOddsSource:' · Odds manual')):'';}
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
  confirm2('🗑️','Delete Match',`Delete "${m.homeTeam} vs ${m.awayTeam}"? Bets for this match are removed and pending stakes are refunded.`,()=>{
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
    if (db.bets) delete db.bets[id];
    if (db.seasonBets) for (const season in db.seasonBets) delete db.seasonBets[season][id];
    save();
    toast('Match deleted — pending stakes refunded','warn');
    renderPage(getCurrentPage());
  });
}

function generateUserId() {
  const ids = new Set(db.users.map(u => u.id));
  let n = 0;
  while (ids.has('u' + n)) n++;
  return 'u' + n;
}

function getActiveUserCount() {
  return db.users.filter(u => {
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
  // Full cleanup always: bets, wallet (with the profile),
  // season stores and the login account.
  const wipeFrom = (store) => {
    if (!store) return;
    for (const mid in store) if (store[mid]) delete store[mid][uid];
  };
  wipeFrom(db.bets);
  if (db.seasonBets) for (const season in db.seasonBets) wipeFrom(db.seasonBets[season]);
  // Season ownership: owned seasons become admin-managed, never orphaned.
  (db.seasons || []).forEach(season => { if (season.ownerId === uid) delete season.ownerId; });
  (db.matches || []).forEach(m => { if (m.createdBy === uid) delete m.createdBy; });
  db.users = db.users.filter(u => u.id !== uid);
  db.userManagement = true;
  save();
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
  document.getElementById('usersPageActions').innerHTML =
    `<div class="users-stats-bar">
      <div class="users-stats-bar-info">
        <span class="users-stat-chip">👥 Total: <strong>${total}</strong></span>
        <span class="users-stat-chip">✅ Active: <strong>${active}</strong></span>
      </div>
      ${isAdmin ? `<span class="flex gap-8 flex-wrap"><button class="btn btn-secondary" onclick="openWalletEditForUser(db.users[0] && db.users[0].id)">⚙️ Edit Balance</button><button class="btn btn-warning" onclick="confirmResetWallets()">↺ Reset Wallets</button><button class="btn btn-primary" onclick="openAddUserModal()">+ Add User</button></span>` : ''}
    </div>`;

  const allStats = getAllUserStats();
  const sorted = [...allStats].sort((a,b)=>b.stats.profit-a.stats.profit);
  const bestId = sorted[0]?.user.id;
  const worstId = sorted[sorted.length-1]?.user.id;

  document.getElementById('usersGrid').innerHTML = allStats.map(({user,stats})=>{
    const isBest = user.id===bestId && stats.total>0;
    const isWorst = user.id===worstId && stats.total>0 && user.id!==bestId;
    const streakHtml = stats.currentWinStreak>1 ? `<span class="streak streak-win">🔥 ${stats.currentWinStreak} win streak</span>`
      : stats.currentLossStreak>1 ? `<span class="streak streak-loss">❄️ ${stats.currentLossStreak} loss streak</span>` : '';
    const roleBadge = user.role === 'admin'
      ? `<span class="role-badge role-badge-admin">🛡️ Admin</span>`
      : `<span class="role-badge role-badge-regular">👤 Regular</span>`;
    return `<div class="user-card" onclick="openUserProfile('${user.id}')">
      <div class="user-avatar">${initials(user.name)}${isBest?'<div class="user-crown">👑</div>':''}</div>
      <div class="user-name">
        ${escHtml(user.name)}
        ${isBest?`<span class="badge-best">BEST</span>`:''}
        ${isWorst?`<span class="badge-worst">WORST</span>`:''}
      </div>
      <div class="user-rank">${roleBadge} ${streakHtml || `${stats.profit>=0?'+':''}$${stats.profit.toFixed(2)} · ROI ${pct(stats.roi)}`}</div>
      <div class="user-stats-mini">
        <div class="user-stat-mini"><div class="user-stat-mini-val">${stats.total}</div><div class="user-stat-mini-lbl">Bets</div></div>
        <div class="user-stat-mini"><div class="user-stat-mini-val text-win">${stats.won}</div><div class="user-stat-mini-lbl">Wins</div></div>
        <div class="user-stat-mini"><div class="user-stat-mini-val text-accent">$${(user.balance??100).toFixed(0)}</div><div class="user-stat-mini-lbl">Wallet</div></div>
      </div>
      ${isAdmin ? `<div class="user-card-actions" onclick="event.stopPropagation()">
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

  document.getElementById('userProfileContent').innerHTML = `
    <div class="profile-header">
      <div class="profile-avatar-lg">${initials(user.name)}</div>
      <div>
        <div class="profile-name">${escHtml(user.name)}</div>
        <div class="text-secondary mt-8">${stats.profit>=0?'+':''}$${stats.profit.toFixed(2)} profit · ROI ${pct(stats.roi)} · ${pct(stats.winRate)} win rate</div>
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
      <div class="card card-sm text-center"><div class="card-title">Settled Bets</div>
        <div class="stat-value stat-accent">${stats.total}</div><div class="stat-label">${stats.won}W / ${stats.lost}L</div></div>
      <div class="card card-sm text-center"><div class="card-title">Win Rate</div>
        <div class="stat-value" style="color:var(--accent)">${pct(stats.winRate)}</div><div class="stat-label">settled only</div></div>
      <div class="card card-sm text-center"><div class="card-title">Profit</div>
        <div class="stat-value" style="color:${stats.profit>=0?'var(--win)':'var(--loss)'}">${stats.profit>=0?'+':''}$${stats.profit.toFixed(2)}</div><div class="stat-label">staked $${stats.staked.toFixed(2)}</div></div>
      <div class="card card-sm text-center"><div class="card-title">ROI</div>
        <div class="stat-value text-gold">${pct(stats.roi)}</div><div class="stat-label">settled ROI</div></div>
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
  const rows = db.users.map(u=>({user:u,stats:getUserStats(u.id)}))
    .sort((x,y)=>y.stats.profit-x.stats.profit || y.stats.roi-x.stats.roi);
  const el=document.getElementById('rankingsBoard'); if(!el) return;
  el.innerHTML = `<div class="table-wrap"><table class="hist-table">
    <thead><tr><th>Rank</th><th>Player</th><th>Settled</th><th>Won</th><th>Lost</th>
    <th>Win%</th><th>Staked</th><th>Profit</th><th>ROI</th></tr></thead>
    <tbody>${rows.map((r,i)=>`<tr>
      <td><span class="rank-badge rank-${i<3?i+1:'other'}">${i+1}</span></td>
      <td><strong>${escHtml(r.user.name)}</strong></td><td>${r.stats.total}</td>
      <td class="text-win">${r.stats.won}</td><td class="text-loss">${r.stats.lost}</td>
      <td>${pct(r.stats.winRate)}</td><td>$${r.stats.staked.toFixed(2)}</td>
      <td class="${r.stats.profit>=0?'text-win':'text-loss'}">${r.stats.profit>=0?'+':''}$${r.stats.profit.toFixed(2)}</td>
      <td class="${r.stats.roi>=0?'text-win':'text-loss'}">${pct(r.stats.roi)}</td></tr>`).join('')}
    </tbody></table></div>`;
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
  if (!db.seasons.length) {
    el.innerHTML = `<div class="empty-state"><div class="es-icon">🗓️</div><div class="es-title">No seasons</div><div class="es-msg">Matches are general until you add a season.</div></div>
    <div class="mt-16"><button class="btn btn-primary" onclick="openQuickAddSeason()">+ Add Season</button></div>`;
    return;
  }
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
              <button class="btn btn-sm btn-danger" onclick="deleteSeason('${s.id}')">Delete</button>
            </div>
          </td>
        </tr>`;
      }).join('')}
    </tbody>
  </table></div>
  <div class="mt-16">
    <button class="btn btn-primary" onclick="openQuickAddSeason()">+ Add Season</button>
  </div>`;
}

function addSeason() {
  const name = document.getElementById('newSeasonName').value.trim();
  if (!name) { toast('Enter a season name','warn'); return; }
  if (db.seasons.some(s=>s.name.toLowerCase()===name.toLowerCase())) { toast('A season with that name already exists','warn'); return; }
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
  const s = db.seasons.find(s=>s.id===id);
  if (!s) return;
  confirm2('🗑️','Delete Season',`Delete "${s.name}"? Matches in this season will remain but will be unassigned.`,()=>{
    db.seasons = db.seasons.filter(s=>s.id!==id);
    db.matches.forEach(m=>{
      if (m.seasonId===id) m.seasonId = null;
      if (Array.isArray(m.seasonIds)) m.seasonIds = m.seasonIds.filter(x=>x!==id);
    });
    if (db.currentSeason===id) db.currentSeason = db.seasons.length ? db.seasons[0].id : null;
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
  a.download = `kdb_backup_${new Date().toISOString().slice(0,10)}.json`;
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
  confirm2('🗑️','Reset All Data','This permanently deletes ALL matches, bets, methods and accounts in this browser and logs you out. The next account created becomes admin. This cannot be undone.',()=>{
    db = defaultData();
    save();
    try {
      localStorage.removeItem(BACKUP_KEY);
      localStorage.removeItem(BACKUP_KEY + '_pre_restore');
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
// Quick-add: only the two team names are required. Date defaults to today
// (Tehran, next round hour), odds come pre-filled with sensible defaults,
// season is optional (general match when none is chosen).
function openAddMatchModal() {
  populateSeasonSelects();
  document.getElementById('matchModalTitle').textContent = 'ADD MATCH';
  document.getElementById('editMatchId').value = '';
  document.getElementById('homeTeam').value = '';
  document.getElementById('awayTeam').value = '';
  const now = new Date(realNowMs() + 60*60*1000);
  document.getElementById('matchDate').value =
    (window.Clock && Clock.toTehranInputValue) ? Clock.toTehranInputValue(now.toISOString()) : '';
  document.getElementById('matchStatus').value = 'upcoming';
  document.getElementById('matchCategory').value = '';
  document.getElementById('homeEmoji').value = '';
  document.getElementById('awayEmoji').value = '';
  document.getElementById('matchSeason').value = db.currentSeason || '';
  ['providerFixtureId','providerName','providerCompetitionCode','providerHomeTeamId','providerAwayTeamId','providerHomeLogo','providerAwayLogo','providerVenue','providerOddsSource']
    .forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});
  const importNote=document.getElementById('fixtureImportNote');
  if(importNote){importNote.style.display='none';importNote.textContent='';}
  const allBox = document.getElementById('matchAllSeasons');
  if (allBox) allBox.checked = false;
  const defaults = { oddsHome:'2.00', oddsDraw:'3.20', oddsAway:'2.80',
                     oddsOver:'1.90', oddsUnder:'1.90', oddsBttsYes:'1.90', oddsBttsNo:'1.90' };
  for (const id in defaults) document.getElementById(id).value = defaults[id];
  document.getElementById('oddsGoalLine').value='2.5';
  toggleScoreFields();
  openModal('addMatchModal');
  setTimeout(()=>document.getElementById('homeTeam').focus(), 50);
}
// Quick-add season: one field, sensible default name, Enter submits.
function openQuickAddSeason() {
  const input = document.getElementById('newSeasonName');
  input.value = '';
  input.placeholder = 'e.g. Season ' + (db.seasons.length + 1) + ' or 2026/27';
  openModal('addSeasonModal');
  setTimeout(()=>input.focus(), 50);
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
// WALLET (no tab — balances live on Users/profile; betting uses them directly)
// ==========================================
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
  if (getCurrentPage()==='users') renderUsers();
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
  if (getCurrentPage()==='users') renderUsers();
}

// Admin: reset everyone to $100
function confirmResetWallets() {
  confirm2('↺', 'Reset All Wallets',
    'Reset every player balance back to $100? This cannot be undone.',
    () => {
      db.users.forEach(u => { u.balance = 100; u.initialBalance = 100; });
      save();
      toast('All wallets reset to $100 ✓', 'success');
      if (getCurrentPage()==='users') renderUsers();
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
      ? existing.map(b => ({ market:b.market||'result', selection:b.selection||null, stake:String(b.stake||''), error:'', _origId:b.id, _origStake:b.stake||0, _exactOdds:b.odds||0, methodId:b.methodId||'', paper:!!b.paper, modelProb:b.modelProb||'', note:b.note||'', closingOdds:b.closingOdds||'' }))
      : [{ market:'result', selection:null, stake:'', error:'', methodId:(db.activeMethodId||''), paper:false, modelProb:'', note:'', closingOdds:'' }];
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
  </div>${window.MethodLab ? MethodLab.slotFields(uid, idx, sl) : ''}`;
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
  _mbState[uid].push({ market:'result', selection:null, stake:'', error:'', methodId:(db.activeMethodId||''), paper:false, modelProb:'', note:'', closingOdds:'' });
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
      const mlM=document.getElementById(`mlMethod_${u.id}_${i}`); if(mlM) sl.methodId=mlM.value;
      const mlP=document.getElementById(`mlPaper_${u.id}_${i}`); if(mlP) sl.paper=(mlP.value==='paper');
      const mlPr=document.getElementById(`mlProb_${u.id}_${i}`); if(mlPr) sl.modelProb=mlPr.value;
      const mlN=document.getElementById(`mlNote_${u.id}_${i}`); if(mlN) sl.note=mlN.value;
      const mlC=document.getElementById(`mlClose_${u.id}_${i}`); if(mlC) sl.closingOdds=mlC.value;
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
          finalBets.push({ ...orig, market:sl.market, selection:sl.selection, stake, odds, goalLine:o.goalLine||2.5, methodId:sl.methodId||null, paper:!!sl.paper, modelProb:parseFloat(sl.modelProb)||null, note:sl.note||'', closingOdds:parseFloat(sl.closingOdds)||null, updatedAt:new Date().toISOString() });
        } else {
          // Bet was already settled — treat as a new bet
          if (stake > u.balance) { errors.push(`${u.name} bet #${i+1}: insufficient balance`); return; }
          u.balance = parseFloat((u.balance - stake).toFixed(2));
          finalBets.push(_mbBuildBet(u.id, sl.market, sl.selection, stake, odds, o, finalBets.length, sl));
        }
      } else {
        // Brand-new bet
        if (stake > u.balance) { errors.push(`${u.name} bet #${i+1}: insufficient balance`); return; }
        u.balance = parseFloat((u.balance - stake).toFixed(2));
        finalBets.push(_mbBuildBet(u.id, sl.market, sl.selection, stake, odds, o, finalBets.length, sl));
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

function _mbBuildBet(uid, market, selection, stake, odds, o, seq, sl) {
  return {
    id:        'bet_' + Date.now() + '_' + uid + '_' + seq,
    matchId:   _betMatchId,
    userId:    uid,
    market, selection, stake, odds,
    goalLine:  o.goalLine || 2.5,
    status:    'pending',
    methodId:  (sl && sl.methodId) || null,
    paper:     !!(sl && sl.paper),
    modelProb: (sl && parseFloat(sl.modelProb)) || null,
    note:      (sl && sl.note) || '',
    closingOdds:(sl && parseFloat(sl.closingOdds)) || null,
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
  let totalStaked = 0, settledStaked = 0, totalProfit = 0, totalReturns = 0;

  for (const mid in (db.bets || {})) {
    const userMap = db.bets[mid];
    const uids = uid ? [uid] : Object.keys(userMap);
    for (const u of uids) {
      for (const bet of (userMap[u] || [])) {
        total++;
        totalStaked += bet.stake || 0;
        if (bet.status === 'won' || bet.status === 'lost') settledStaked += bet.stake || 0;
        if (bet.status === 'won')     { won++;     totalProfit  += bet.profit || 0;  totalReturns += bet.returns || 0; }
        else if (bet.status === 'lost')  { lost++;    totalProfit  += bet.profit || 0; }
        else if (bet.status === 'pending') pending++;
        else if (bet.status === 'void')    voided++;
      }
    }
  }

  const settled   = won + lost;
  const winRate   = settled > 0 ? (won / settled * 100) : 0;
  const roi       = settledStaked > 0 ? (totalProfit / settledStaked * 100) : 0; // settled only

  return { total, won, lost, pending, voided, settled,
           totalStaked, settledStaked, totalProfit, totalReturns, winRate, roi };
}

/* ── COLLECT ALL BETS FOR A USER (flat list, enriched) ── */
function collectUserBets(uid, filters = {}) {
  const rows = [];
  for (const mid in (db.bets || {})) {
    const ubets = (db.bets[mid][uid] || []);
    for (const bet of ubets) {
      if (filters.market && bet.market !== filters.market) continue;
      if (filters.status && bet.status !== filters.status)  continue;
      if (filters.method === '__none' && bet.methodId) continue;
      if (filters.method && filters.method !== '__none' && bet.methodId !== filters.method) continue;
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
  if (pf) {
    const cur = pf.value;
    pf.innerHTML = '<option value="">All Players</option>' + db.users.map(u=>`<option value="${escHtml(u.id)}">${escHtml(u.name)}</option>`).join('');
    pf.value = [...pf.options].some(o=>o.value===cur) ? cur : '';
  }
  const mf = document.getElementById('histMethodFilter');
  if (mf) {
    const cur = mf.value;
    mf.innerHTML = '<option value="">All Methods</option><option value="__none">Untagged</option>' +
      (db.methods||[]).map(m=>`<option value="${escHtml(m.id)}">${escHtml(m.name)}</option>`).join('');
    mf.value = [...mf.options].some(o=>o.value===cur) ? cur : '';
  }

  const filterPlayer = (document.getElementById('histPlayerFilter') || {}).value || '';
  const filterMarket = (document.getElementById('histMarketFilter') || {}).value || '';
  const filterStatus = (document.getElementById('histStatusFilter') || {}).value || '';
  const filterMethod = (document.getElementById('histMethodFilter') || {}).value || '';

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
  if (filterMethod) filters.method = filterMethod;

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
            <th>Method</th>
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
          <td class="td-method">${escHtml(((db.methods||[]).find(m=>m.id===bet.methodId)||{}).name || 'Untagged')}${bet.paper?' <span class="stat-chip">PAPER</span>':''}</td>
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
  const headers = ['Player','Match','Date','Market','Selection','Stake','Odds','Result','Profit/Loss','Balance After','Method','Paper','ModelProb','ClosingOdds','Note'];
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
          bet.balanceAfter !== undefined ? parseFloat(bet.balanceAfter).toFixed(2) : '',
          ((db.methods||[]).find(x=>x.id===bet.methodId)||{}).name||'', bet.paper?'paper':'real',
          bet.modelProb||'', bet.closingOdds||'', bet.note||''
        ]);
      }
    }
  }
  const csv = rows.map(r=>r.map(v=>'"'+String(v||'').replace(/"/g,'""')+'"').join(',')).join('\n');
  const blob = new Blob([csv],{type:'text/csv'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href=url; a.download=`kdb_bets_${new Date().toISOString().slice(0,10)}.csv`;
  a.click(); URL.revokeObjectURL(url);
  toast('CSV exported ✓','success');
}

init();
