'use strict';
/* KDB Team Lab API. No dependencies; Node >= 20.
   Provider order: ESPN public fallback always available for identity/results;
   API-Football / football-data.org adapters activate only from server env keys.
   Fixed provider hosts only — this is never an arbitrary URL proxy. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 8092);
const CACHE_DIR = process.env.CACHE_DIR || path.join(__dirname, '.cache');
const API_FOOTBALL_KEY = process.env.API_FOOTBALL_KEY || '';
const FOOTBALL_DATA_KEY = process.env.FOOTBALL_DATA_KEY || '';
const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const API_FOOTBALL_BASE = 'https://v3.football.api-sports.io';
const FOOTBALL_DATA_BASE = 'https://api.football-data.org/v4';
const USER_AGENT = 'Mozilla/5.0 (compatible; KDB-TeamLab/1.0)';

const COMPETITIONS = [
  { code:'eng.1', name:'Premier League', country:'England', kind:'league', cup:'eng.fa' },
  { code:'esp.1', name:'La Liga', country:'Spain', kind:'league', cup:'esp.copa_del_rey' },
  { code:'ger.1', name:'Bundesliga', country:'Germany', kind:'league', cup:'ger.dfb_pokal' },
  { code:'ita.1', name:'Serie A', country:'Italy', kind:'league', cup:'ita.coppa_italia' },
  { code:'fra.1', name:'Ligue 1', country:'France', kind:'league', cup:'fra.coupe_de_france' },
  { code:'ned.1', name:'Eredivisie', country:'Netherlands', kind:'league' },
  { code:'por.1', name:'Primeira Liga', country:'Portugal', kind:'league' },
  { code:'eng.2', name:'Championship', country:'England', kind:'league', cup:'eng.fa' },
  { code:'sco.1', name:'Scottish Premiership', country:'Scotland', kind:'league' },
  { code:'tur.1', name:'Süper Lig', country:'Türkiye', kind:'league' },
  { code:'uefa.champions', name:'UEFA Champions League', country:'Europe', kind:'ucl' },
  { code:'uefa.europa', name:'UEFA Europa League', country:'Europe', kind:'europe' },
  { code:'uefa.europa.conf', name:'UEFA Conference League', country:'Europe', kind:'europe' },
];
const CUPS = {
  'eng.fa': { code:'eng.fa', name:'FA Cup', kind:'cup' },
  'esp.copa_del_rey': { code:'esp.copa_del_rey', name:'Copa del Rey', kind:'cup' },
  'ger.dfb_pokal': { code:'ger.dfb_pokal', name:'DFB-Pokal', kind:'cup' },
  'ita.coppa_italia': { code:'ita.coppa_italia', name:'Coppa Italia', kind:'cup' },
  'fra.coupe_de_france': { code:'fra.coupe_de_france', name:'Coupe de France', kind:'cup' },
};
const COMP_BY_CODE = Object.fromEntries([...COMPETITIONS, ...Object.values(CUPS)].map(c => [c.code, c]));
const SCOPES = new Set(['all','league','ucl','europe','cup']);
const TTL = { catalog:24*3600e3, schedule:6*3600e3, analysis:6*3600e3, fixtures:6*3600e3, summary:7*24*3600e3 };
const REFRESH_COOLDOWN_MS = 5*60e3;

fs.mkdirSync(CACHE_DIR, { recursive:true });
const memoryCache = new Map();
const inflight = new Map();
let providerChain = Promise.resolve();
let lastProviderAt = 0;

function cacheFile(key){ return path.join(CACHE_DIR, crypto.createHash('sha256').update(key).digest('hex') + '.json'); }
function readCacheRecord(key, maxAgeMs){
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && now - mem.at <= maxAgeMs) return mem;
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile(key), 'utf8'));
    if (raw && now - raw.at <= maxAgeMs) { memoryCache.set(key, raw); return raw; }
  } catch (_) {}
  return null;
}
function readCache(key, maxAgeMs){
  const rec = readCacheRecord(key, maxAgeMs);
  return rec ? rec.value : null;
}
function writeCache(key, value){
  const rec = { at:Date.now(), value };
  memoryCache.set(key, rec);
  try { fs.writeFileSync(cacheFile(key), JSON.stringify(rec)); } catch (_) {}
  return value;
}
function throttled(fn){
  const run = providerChain.then(async () => {
    const wait = Math.max(0, 260 - (Date.now() - lastProviderAt));
    if (wait) await new Promise(r => setTimeout(r, wait));
    lastProviderAt = Date.now();
    return fn();
  });
  providerChain = run.catch(() => {});
  return run;
}
async function fetchJson(url, headers = {}){
  return throttled(async () => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    try {
      const res = await fetch(url, { headers:{ 'User-Agent':USER_AGENT, Accept:'application/json', ...headers }, signal:ctl.signal });
      if (!res.ok) throw new Error(`provider HTTP ${res.status}`);
      return await res.json();
    } finally { clearTimeout(timer); }
  });
}
async function cachedJson(key, maxAgeMs, loader, options = {}){
  const hit = options.force ? null : readCacheRecord(key, maxAgeMs);
  if (hit) return { value:hit.value, cached:true, cachedAt:hit.at, expiresAt:hit.at + maxAgeMs };
  if (inflight.has(key)) {
    const value = await inflight.get(key);
    const rec = readCacheRecord(key, maxAgeMs);
    return { value, cached:true, cachedAt:rec?.at || Date.now(), expiresAt:(rec?.at || Date.now()) + maxAgeMs };
  }
  const p = (async () => writeCache(key, await loader()))();
  inflight.set(key, p);
  try {
    const value = await p;
    const rec = readCacheRecord(key, maxAgeMs);
    return { value, cached:false, cachedAt:rec?.at || Date.now(), expiresAt:(rec?.at || Date.now()) + maxAgeMs };
  } finally { inflight.delete(key); }
}
function seasonYear(now = new Date()){
  return now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}
function num(v){ const n = Number(v); return Number.isFinite(n) ? n : null; }
function round(v, d = 2){ return v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d; }
function pct(part, total){ return total ? round(part / total * 100, 1) : null; }
function avg(values){ const xs = values.filter(v => v != null && Number.isFinite(v)); return xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : null; }
function normalizeName(s){ return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(); }

async function espnCatalog(){
  const { value } = await cachedJson('espn:catalog:v2', TTL.catalog, async () => {
    const teams = new Map();
    for (const comp of COMPETITIONS) {
      const data = await fetchJson(`${ESPN_BASE}/${comp.code}/teams?limit=100`);
      const list = data?.sports?.[0]?.leagues?.[0]?.teams || [];
      for (const row of list) {
        const t = row.team || {};
        if (!t.id || !t.displayName) continue;
        const id = String(t.id);
        const cur = teams.get(id) || {
          id, provider:'espn', name:t.displayName, shortName:t.shortDisplayName || t.name || t.displayName,
          abbreviation:t.abbreviation || '', logo:t.logos?.[0]?.href || '', competitions:[], leagueCode:null, leagueName:null,
        };
        if (!cur.competitions.includes(comp.code)) cur.competitions.push(comp.code);
        if (comp.kind === 'league' && !cur.leagueCode) { cur.leagueCode = comp.code; cur.leagueName = comp.name; cur.country = comp.country; }
        if (!cur.logo && t.logos?.[0]?.href) cur.logo = t.logos[0].href;
        teams.set(id, cur);
      }
    }
    return [...teams.values()].sort((a,b)=>a.name.localeCompare(b.name));
  });
  return value;
}
async function espnSchedule(compCode, teamId, force = false){
  const season = seasonYear();
  const { value } = await cachedJson(`espn:schedule:${compCode}:${teamId}:${season}`, TTL.schedule, async () => {
    const data = await fetchJson(`${ESPN_BASE}/${compCode}/teams/${encodeURIComponent(teamId)}/schedule?season=${season}`);
    return (data.events || []).map(ev => normalizeEspnEvent(ev, compCode, teamId)).filter(Boolean);
  }, { force });
  return value;
}
function normalizeEspnEvent(ev, compCode, teamId){
  const comp = ev?.competitions?.[0];
  const rows = comp?.competitors || [];
  const me = rows.find(x => String(x.team?.id) === String(teamId));
  const opp = rows.find(x => String(x.team?.id) !== String(teamId));
  if (!me || !opp) return null;
  const status = comp.status?.type?.name || ev.status?.type?.name || '';
  const finished = /FULL_TIME|FINAL|STATUS_FINAL/i.test(status) || comp.status?.type?.completed === true;
  const gf = num(me.score?.value ?? me.score);
  const ga = num(opp.score?.value ?? opp.score);
  return {
    id:String(ev.id), date:ev.date, competition:compCode,
    competitionName:COMP_BY_CODE[compCode]?.name || compCode,
    kind:COMP_BY_CODE[compCode]?.kind || 'other',
    home:me.homeAway === 'home', opponentId:String(opp.team?.id || ''), opponent:opp.team?.displayName || 'Unknown',
    gf:finished ? gf : null, ga:finished ? ga : null, finished, status,
  };
}
async function espnSummary(compCode, eventId, teamId){
  const { value } = await cachedJson(`espn:summary:${compCode}:${eventId}`, TTL.summary, async () => {
    const data = await fetchJson(`${ESPN_BASE}/${compCode}/summary?event=${encodeURIComponent(eventId)}`);
    const teams = data?.boxscore?.teams || [];
    const details = data?.header?.competitions?.[0]?.details || [];
    return { teams:teams.map(t => ({
      id:String(t.team?.id || ''),
      stats:Object.fromEntries((t.statistics || []).map(s => [s.name, num(s.displayValue)])),
    })), goals:details.filter(d => d.scoringPlay).map(d => ({
      teamId:String(d.team?.id || ''), minute:num(d.clock?.value) == null ? null : Math.floor(num(d.clock.value)/60)+1,
    })) };
  });
  const mine = value.teams.find(t => t.id === String(teamId));
  const opp = value.teams.find(t => t.id !== String(teamId));
  if (!mine) return null;
  const s = mine.stats, o = opp?.stats || {};
  return {
    possession:s.possessionPct ?? null, shots:s.totalShots ?? null, shotsOnTarget:s.shotsOnTarget ?? null,
    shotsAgainst:o.totalShots ?? null, shotsOnTargetAgainst:o.shotsOnTarget ?? null,
    corners:s.wonCorners ?? null, fouls:s.foulsCommitted ?? null,
    passAccuracy:s.passPct == null ? null : (s.passPct <= 1 ? s.passPct*100 : s.passPct),
    longBalls:s.totalLongBalls ?? null, crosses:s.totalCrosses ?? null,
    tackles:s.totalTackles ?? null, interceptions:s.interceptions ?? null, clearances:s.totalClearance ?? null,
    firstHalfFor:value.goals.filter(g => g.teamId === String(teamId) && g.minute != null && g.minute <= 45).length,
    secondHalfFor:value.goals.filter(g => g.teamId === String(teamId) && g.minute != null && g.minute > 45).length,
    firstHalfAgainst:value.goals.filter(g => g.teamId !== String(teamId) && g.minute != null && g.minute <= 45).length,
    secondHalfAgainst:value.goals.filter(g => g.teamId !== String(teamId) && g.minute != null && g.minute > 45).length,
    xg:null, xga:null,
  };
}

function participantNames(event){
  return (event?.participants || []).map(x=>x?.athlete?.displayName || x?.athlete?.fullName).filter(Boolean);
}
function normalizeMatchDetail(data, compCode, eventId){
  const headerComp = data?.header?.competitions?.[0] || {};
  const competitors = headerComp.competitors || [];
  const teamNameById = {};
  const teams = competitors.map(c=>{
    const id=String(c.team?.id || '');
    const name=c.team?.displayName || c.team?.name || 'Unknown';
    teamNameById[id]=name;
    const linescores=(c.linescores || []).map(x=>num(x.value ?? x.displayValue));
    return { id, name, abbreviation:c.team?.abbreviation || '', logo:c.team?.logo || c.team?.logos?.[0]?.href || '',
      homeAway:c.homeAway || null, score:num(c.score?.value ?? c.score), winner:c.winner ?? null,
      halfTimeScore:linescores.length ? linescores[0] : null, linescores };
  });
  const statDefs=[
    ['possessionPct','Possession','%'],['totalShots','Shots',''],['shotsOnTarget','Shots on target',''],
    ['blockedShots','Blocked shots',''],['wonCorners','Corners',''],['offsides','Offsides',''],
    ['foulsCommitted','Fouls',''],['yellowCards','Yellow cards',''],['redCards','Red cards',''],
    ['saves','Saves',''],['totalPasses','Passes',''],['accuratePasses','Accurate passes',''],
    ['passPct','Pass accuracy','%'],['totalCrosses','Crosses',''],['accurateCrosses','Accurate crosses',''],
    ['totalLongBalls','Long balls',''],['accurateLongBalls','Accurate long balls',''],
    ['totalTackles','Tackles',''],['effectiveTackles','Effective tackles',''],
    ['interceptions','Interceptions',''],['totalClearance','Clearances',''],
    ['penaltyKickShots','Penalties taken',''],['penaltyKickGoals','Penalty goals','']
  ];
  const boxTeams=data?.boxscore?.teams || [];
  const statsByTeam={};
  for(const row of boxTeams){
    const id=String(row.team?.id || '');
    statsByTeam[id]=Object.fromEntries((row.statistics || []).map(x=>[x.name,num(x.displayValue)]));
  }
  const stats=statDefs.map(([key,label,suffix])=>{
    const values=teams.map(t=>{
      let v=statsByTeam[t.id]?.[key] ?? null;
      if(key==='passPct' && v!=null && v<=1) v=round(v*100,1);
      return v;
    });
    return {key,label,suffix,values};
  }).filter(x=>x.values.some(v=>v!=null));
  stats.push({key:'xg',label:'Expected goals (xG)',suffix:'',values:teams.map(()=>null)});
  const events=(data?.keyEvents || []).map(e=>{
    const type=e?.type?.type || '';
    const names=participantNames(e);
    let category=null;
    if(e.scoringPlay || /goal|penalty---scored/.test(type)) category='goal';
    else if(/yellow-card|red-card|second-yellow/.test(type)) category='card';
    else if(type==='substitution') category='substitution';
    if(!category) return null;
    return { id:String(e.id || ''), category, type, label:e?.type?.text || category,
      minute:e?.clock?.displayValue || null, period:num(e?.period?.number),
      teamId:String(e?.team?.id || ''), team:e?.team?.displayName || teamNameById[String(e?.team?.id || '')] || null,
      player:names[0] || null, assist:category==='goal' ? (names[1] || null) : null,
      playerIn:category==='substitution' ? (names[0] || null) : null,
      playerOut:category==='substitution' ? (names[1] || null) : null,
      text:e.text || e.shortText || null };
  }).filter(Boolean);
  const lineups=(data?.rosters || []).map(r=>{
    const players=(r.roster || []).map(x=>({
      name:x?.athlete?.displayName || x?.athlete?.fullName || 'Unknown',
      jersey:x.jersey || null, position:x?.position?.abbreviation || x?.position?.displayName || null,
      starter:!!x.starter, subbedIn:!!x.subbedIn, subbedOut:!!x.subbedOut,
      formationPlace:x.formationPlace || null
    }));
    return { teamId:String(r.team?.id || ''), team:r.team?.displayName || teamNameById[String(r.team?.id || '')] || 'Unknown',
      homeAway:r.homeAway || null, formation:r.formation || null,
      starters:players.filter(x=>x.starter), bench:players.filter(x=>!x.starter) };
  });
  const officials=(data?.gameInfo?.officials || []).map(o=>({
    name:o.displayName || o.fullName || o.name || null,
    role:o.position?.displayName || o.position?.name || o.role || null
  })).filter(o=>o.name);
  const venue=data?.gameInfo?.venue || {};
  return {
    id:String(eventId), competitionCode:compCode,
    competition:COMP_BY_CODE[compCode]?.name || data?.header?.league?.name || compCode,
    date:headerComp.date || null, status:headerComp.status?.type?.description || headerComp.status?.type?.name || null,
    neutralSite:headerComp.neutralSite ?? null,
    venue:venue.fullName || venue.name || null,
    city:venue.address?.city || null, country:venue.address?.country || null,
    attendance:num(data?.gameInfo?.attendance),
    referee:officials.find(o=>/referee/i.test(o.role || ''))?.name || officials[0]?.name || null,
    officials, teams, stats, events,
    goals:events.filter(e=>e.category==='goal'),
    cards:events.filter(e=>e.category==='card'),
    substitutions:events.filter(e=>e.category==='substitution'),
    lineups,
    unavailable:{
      referee:officials.length?null:'Referee unavailable from provider',
      attendance:num(data?.gameInfo?.attendance)==null?'Attendance unavailable from provider':null,
      lineups:lineups.length?null:'Lineups unavailable from provider',
      xg:'xG unavailable unless API-Football supplies it'
    },
    source:'ESPN public match summary via KDB backend cache'
  };
}
async function apiFootballMatchXg(detail){
  if(!API_FOOTBALL_KEY || !detail.date || detail.teams.length<2) return detail;
  try{
    const date=String(detail.date).slice(0,10);
    const fixtures=await apiFootball(`/fixtures?date=${encodeURIComponent(date)}`);
    const wanted=detail.teams.map(t=>normalizeName(t.name));
    const row=(fixtures?.response || []).find(f=>{
      const names=[normalizeName(f.teams?.home?.name),normalizeName(f.teams?.away?.name)];
      return wanted.every(w=>names.some(n=>n===w || n.includes(w) || w.includes(n)));
    });
    if(!row) return detail;
    const stats=await apiFootball(`/fixtures/statistics?fixture=${row.fixture.id}`);
    const xgStat=detail.stats.find(s=>s.key==='xg');
    let found=false;
    detail.teams.forEach((team,i)=>{
      const apiRow=(stats?.response || []).find(r=>{
        const n=normalizeName(r.team?.name), w=normalizeName(team.name);
        return n===w || n.includes(w) || w.includes(n);
      });
      const v=num((apiRow?.statistics || []).find(s=>/expected_goals/i.test(s.type))?.value);
      if(v!=null){ xgStat.values[i]=v; found=true; }
    });
    if(found){ detail.unavailable.xg=null; detail.source += ' + API-Football xG'; }
  }catch(_){ /* keep labelled unavailable */ }
  return detail;
}
async function espnMatchDetail(compCode,eventId){
  const {value,cached,cachedAt,expiresAt}=await cachedJson(
    `espn:match-detail:v1:${compCode}:${eventId}:${API_FOOTBALL_KEY?'xg1':'xg0'}`,TTL.summary,async()=>{
      const data=await fetchJson(`${ESPN_BASE}/${compCode}/summary?event=${encodeURIComponent(eventId)}`);
      return apiFootballMatchXg(normalizeMatchDetail(data,compCode,eventId));
    });
  return {...value,cached,cachedAt:new Date(cachedAt).toISOString(),expiresAt:new Date(expiresAt).toISOString(),
    cacheTtlSeconds:TTL.summary/1000};
}

/* Optional provider adapters. Keys stay in server env only. */
async function apiFootball(pathname, ttlMs = 24*3600e3){
  if (!API_FOOTBALL_KEY) return null;
  const { value } = await cachedJson(`apifootball:${pathname}`, ttlMs, () =>
    fetchJson(`${API_FOOTBALL_BASE}${pathname}`, { 'x-apisports-key':API_FOOTBALL_KEY }));
  return value;
}
async function footballData(pathname, ttlMs = TTL.fixtures){
  if (!FOOTBALL_DATA_KEY) return null;
  const { value } = await cachedJson(`footballdata:${pathname}`, ttlMs, () =>
    fetchJson(`${FOOTBALL_DATA_BASE}${pathname}`, { 'X-Auth-Token':FOOTBALL_DATA_KEY }));
  return value;
}
async function apiFootballXg(teamName){
  if (!API_FOOTBALL_KEY) return { xg:null, xga:null, sample:0, note:'API_FOOTBALL_KEY not configured' };
  try {
    const found = await apiFootball(`/teams?search=${encodeURIComponent(teamName)}`);
    const teamId = found?.response?.[0]?.team?.id;
    if (!teamId) return { xg:null, xga:null, sample:0, note:'team not found in API-Football' };
    const fixtures = await apiFootball(`/fixtures?team=${teamId}&last=10&status=FT`);
    const rows = (fixtures?.response || []).slice(0, 10);
    const xgs = [], xgas = [];
    for (const f of rows) {
      const stats = await apiFootball(`/fixtures/statistics?fixture=${f.fixture.id}`);
      const mine = (stats?.response || []).find(r => r.team?.id === teamId);
      const opp = (stats?.response || []).find(r => r.team?.id !== teamId);
      const get = r => num((r?.statistics || []).find(s => /expected_goals/i.test(s.type))?.value);
      if (get(mine) != null) xgs.push(get(mine));
      if (get(opp) != null) xgas.push(get(opp));
    }
    return { xg:round(avg(xgs)), xga:round(avg(xgas)), sample:Math.max(xgs.length, xgas.length),
      note:xgs.length ? 'API-Football fixture statistics' : 'provider returned no xG for recent fixtures' };
  } catch (e) {
    return { xg:null, xga:null, sample:0, note:`API-Football unavailable: ${e.message}` };
  }
}
async function footballDataStatus(){
  if (!FOOTBALL_DATA_KEY) return { configured:false };
  try {
    const { value } = await cachedJson('footballdata:competitions', 24*3600e3, () =>
      fetchJson(`${FOOTBALL_DATA_BASE}/competitions`, { 'X-Auth-Token':FOOTBALL_DATA_KEY }));
    return { configured:true, competitions:value?.competitions?.length || 0 };
  } catch (e) { return { configured:true, error:e.message }; }
}


/* Fixture import for Add Match. ESPN month scoreboards are the no-key source;
   keyed providers are used for a single mapped competition when configured. */
const API_FOOTBALL_LEAGUES = {
  'eng.1':39,'esp.1':140,'ger.1':78,'ita.1':135,'fra.1':61,'ned.1':88,'por.1':94,
  'eng.2':40,'sco.1':179,'tur.1':203,'uefa.champions':2,'uefa.europa':3,
  'uefa.europa.conf':848,'eng.fa':45,'esp.copa_del_rey':143,'ger.dfb_pokal':81,
  'ita.coppa_italia':137,'fra.coupe_de_france':66,
};
const FOOTBALL_DATA_CODES = {
  'eng.1':'PL','esp.1':'PD','ger.1':'BL1','ita.1':'SA','fra.1':'FL1',
  'ned.1':'DED','por.1':'PPL','eng.2':'ELC','uefa.champions':'CL',
};
function fixtureCompetitions(competition, scope){
  if (competition && COMP_BY_CODE[competition]) return [COMP_BY_CODE[competition]];
  const all=[...COMPETITIONS,...Object.values(CUPS)];
  if(scope==='league') return all.filter(c=>c.kind==='league');
  if(scope==='ucl') return all.filter(c=>c.kind==='ucl');
  if(scope==='europe') return all.filter(c=>['ucl','europe'].includes(c.kind));
  if(scope==='cup') return all.filter(c=>c.kind==='cup');
  return all;
}
function fixtureTeam(row){
  const t=row?.team || row || {};
  return { id:String(t.id ?? ''), name:t.displayName || t.name || 'Unknown',
    shortName:t.shortDisplayName || t.shortName || t.name || t.displayName || 'Unknown',
    abbreviation:t.abbreviation || t.tla || '', logo:t.logo || t.logos?.[0]?.href || t.crest || '' };
}
function normalizeEspnFixture(ev, compCode){
  const comp=ev?.competitions?.[0] || {};
  const rows=comp.competitors || [];
  const home=rows.find(x=>x.homeAway==='home') || rows[0];
  const away=rows.find(x=>x.homeAway==='away') || rows[1];
  if(!ev?.id || !ev.date || !home || !away) return null;
  const type=comp.status?.type || ev.status?.type || {};
  const finished=type.completed===true || /FULL_TIME|FINAL/i.test(type.name||'');
  const live=type.state==='in';
  return {
    id:String(ev.id), provider:'espn', providerFixtureId:`espn:${compCode}:${ev.id}`,
    competitionCode:compCode, competition:COMP_BY_CODE[compCode]?.name || compCode,
    kind:COMP_BY_CODE[compCode]?.kind || 'other', kickoff:new Date(ev.date).toISOString(),
    home:fixtureTeam(home), away:fixtureTeam(away),
    venue:comp.venue?.fullName || comp.venue?.name || null,
    city:comp.venue?.address?.city || null, country:comp.venue?.address?.country || null,
    status:finished?'finished':live?'live':'scheduled', statusLabel:type.description || type.shortDetail || type.name || 'Scheduled',
    score:finished||live?{home:num(home.score?.value ?? home.score),away:num(away.score?.value ?? away.score)}:null,
    odds:null, oddsSource:null,
  };
}
function parseApiFootballOdds(payload){
  const bookmaker=payload?.response?.[0]?.bookmakers?.[0];
  if(!bookmaker) return null;
  const bet=name=>(bookmaker.bets||[]).find(b=>normalizeName(b.name)===normalizeName(name));
  const value=(b,label)=>num((b?.values||[]).find(v=>normalizeName(v.value)===normalizeName(label))?.odd);
  const winner=bet('Match Winner'), goals=bet('Goals Over/Under'), btts=bet('Both Teams Score');
  const odds={home:value(winner,'Home'),draw:value(winner,'Draw'),away:value(winner,'Away'),
    goalLine:2.5,over:value(goals,'Over 2.5'),under:value(goals,'Under 2.5'),
    bttsYes:value(btts,'Yes'),bttsNo:value(btts,'No')};
  return Object.values(odds).some(v=>v!=null && v>1) ? {odds,source:`API-Football · ${bookmaker.name || 'bookmaker'}`} : null;
}
function normalizeApiFootballFixture(row, compCode){
  const f=row?.fixture || {};
  if(!f.id || !f.date || !row.teams?.home || !row.teams?.away) return null;
  const statusCode=f.status?.short || '';
  const finished=['FT','AET','PEN'].includes(statusCode);
  const live=['1H','HT','2H','ET','BT','P','LIVE'].includes(statusCode);
  return { id:String(f.id), provider:'api-football', providerFixtureId:`api-football:${compCode}:${f.id}`,
    competitionCode:compCode, competition:row.league?.name || COMP_BY_CODE[compCode]?.name || compCode,
    kind:COMP_BY_CODE[compCode]?.kind || 'other', kickoff:new Date(f.date).toISOString(),
    home:fixtureTeam(row.teams.home), away:fixtureTeam(row.teams.away),
    venue:f.venue?.name || null, city:f.venue?.city || null, country:row.league?.country || null,
    status:finished?'finished':live?'live':'scheduled', statusLabel:f.status?.long || statusCode || 'Scheduled',
    score:finished||live?{home:num(row.goals?.home),away:num(row.goals?.away)}:null, odds:null, oddsSource:null };
}
function normalizeFootballDataFixture(row, compCode){
  if(!row?.id || !row.utcDate || !row.homeTeam || !row.awayTeam) return null;
  const finished=row.status==='FINISHED';
  const live=['IN_PLAY','PAUSED'].includes(row.status);
  const rawOdds=row.odds || {};
  const odds={home:num(rawOdds.homeWin),draw:num(rawOdds.draw),away:num(rawOdds.awayWin)};
  const hasOdds=Object.values(odds).some(v=>v!=null&&v>1);
  return { id:String(row.id), provider:'football-data', providerFixtureId:`football-data:${compCode}:${row.id}`,
    competitionCode:compCode, competition:row.competition?.name || COMP_BY_CODE[compCode]?.name || compCode,
    kind:COMP_BY_CODE[compCode]?.kind || 'other', kickoff:new Date(row.utcDate).toISOString(),
    home:fixtureTeam(row.homeTeam), away:fixtureTeam(row.awayTeam), venue:row.venue || null,
    city:null, country:row.competition?.area?.name || null,
    status:finished?'finished':live?'live':'scheduled', statusLabel:String(row.status||'Scheduled').replaceAll('_',' '),
    score:finished||live?{home:num(row.score?.fullTime?.home),away:num(row.score?.fullTime?.away)}:null,
    odds:hasOdds?odds:null, oddsSource:hasOdds?'football-data.org odds add-on':null };
}
function monthsInRange(fromMs,toMs){
  const months=[]; const d=new Date(fromMs); d.setUTCDate(1); d.setUTCHours(0,0,0,0);
  while(d.getTime()<=toMs){
    months.push(`${d.getUTCFullYear()}${String(d.getUTCMonth()+1).padStart(2,'0')}`);
    d.setUTCMonth(d.getUTCMonth()+1);
  }
  return months;
}
async function espnFixtures(comp, fromMs, toMs){
  const rows=[];
  for(const month of monthsInRange(fromMs,toMs)){
    const {value}=await cachedJson(`espn:fixtures:${comp.code}:${month}`,TTL.fixtures,async()=>{
      const data=await fetchJson(`${ESPN_BASE}/${comp.code}/scoreboard?dates=${month}&limit=500`);
      return (data.events||[]).map(ev=>normalizeEspnFixture(ev,comp.code)).filter(Boolean);
    });
    rows.push(...value);
  }
  return rows;
}
async function providerFixtures(comp, fromMs, toMs){
  const from=new Date(fromMs).toISOString().slice(0,10), to=new Date(toMs).toISOString().slice(0,10);
  if(API_FOOTBALL_KEY && API_FOOTBALL_LEAGUES[comp.code]){
    try{
      const league=API_FOOTBALL_LEAGUES[comp.code];
      const data=await apiFootball(`/fixtures?league=${league}&season=${seasonYear()}&from=${from}&to=${to}`,TTL.fixtures);
      const rows=(data?.response||[]).map(r=>normalizeApiFootballFixture(r,comp.code)).filter(Boolean);
      if(rows.length) return {rows,source:'API-Football (server key, cached 6h)'};
    }catch(_){/* fall through to ESPN */}
  }
  if(FOOTBALL_DATA_KEY && FOOTBALL_DATA_CODES[comp.code]){
    try{
      const code=FOOTBALL_DATA_CODES[comp.code];
      const data=await footballData(`/competitions/${code}/matches?dateFrom=${from}&dateTo=${to}`,TTL.fixtures);
      const rows=(data?.matches||[]).map(r=>normalizeFootballDataFixture(r,comp.code)).filter(Boolean);
      if(rows.length) return {rows,source:'football-data.org (server key, cached 6h)'};
    }catch(_){/* fall through to ESPN */}
  }
  return {rows:await espnFixtures(comp,fromMs,toMs),source:'ESPN public scoreboard via KDB backend cache (6h; odds left manual)'};
}
async function enrichApiFootballOdds(fixtures){
  if(!API_FOOTBALL_KEY) return fixtures;
  const candidates=fixtures.filter(f=>f.provider==='api-football').slice(0,12);
  for(const fixture of candidates){
    try{
      const parsed=parseApiFootballOdds(await apiFootball(`/odds?fixture=${encodeURIComponent(fixture.id)}`,TTL.fixtures));
      if(parsed){ fixture.odds=parsed.odds; fixture.oddsSource=parsed.source; }
    }catch(_){/* odds stay manual */}
  }
  return fixtures;
}
async function listFixtures({competition='',scope='all',q='',days=14,fromMs,toMs}){
  const comps=fixtureCompetitions(competition,scope);
  const single=competition && COMP_BY_CODE[competition];
  let rows=[], sources=new Set();
  for(const comp of comps){
    try{
      const result=single ? await providerFixtures(comp,fromMs,toMs)
        : {rows:await espnFixtures(comp,fromMs,toMs),source:'ESPN public scoreboard via KDB backend cache (6h; odds left manual)'};
      rows.push(...result.rows); sources.add(result.source);
    }catch(_){/* one unavailable competition must not break the picker */}
  }
  const needle=normalizeName(q);
  const seen=new Map();
  for(const f of rows){
    const t=Date.parse(f.kickoff);
    if(!(t>=fromMs && t<=toMs) || f.status==='finished') continue;
    if(needle && !normalizeName(`${f.home.name} ${f.away.name} ${f.competition}`).includes(needle)) continue;
    seen.set(f.providerFixtureId,f);
  }
  rows=[...seen.values()].sort((a,b)=>Date.parse(a.kickoff)-Date.parse(b.kickoff)).slice(0,120);
  if(single) rows=await enrichApiFootballOdds(rows);
  return {fixtures:rows,source:[...sources].join(' + ') || 'No provider data available',
    generatedAt:new Date().toISOString(),from:new Date(fromMs).toISOString(),to:new Date(toMs).toISOString(),
    days,competition:competition||null,scope,query:q||null,cacheTtlSeconds:TTL.fixtures/1000,
    oddsNote:API_FOOTBALL_KEY||FOOTBALL_DATA_KEY?'Provider odds are prefilled only when supplied and labelled; otherwise enter odds manually.':'ESPN fallback: odds are not prefilled; enter odds manually.'};
}
async function fixtureResult(provider,competition,fixtureId){
  if(provider==='api-football' && API_FOOTBALL_KEY){
    const data=await apiFootball(`/fixtures?id=${encodeURIComponent(fixtureId)}`,60e3);
    const f=normalizeApiFootballFixture(data?.response?.[0],competition);
    if(f) return f;
  }
  if(provider==='football-data' && FOOTBALL_DATA_KEY){
    const data=await footballData(`/matches/${encodeURIComponent(fixtureId)}`,60e3);
    const f=normalizeFootballDataFixture(data,competition);
    if(f) return f;
  }
  const detail=await espnMatchDetail(competition,fixtureId);
  const home=detail.teams.find(t=>t.homeAway==='home') || detail.teams[0];
  const away=detail.teams.find(t=>t.homeAway==='away') || detail.teams[1];
  const finished=/full time|final/i.test(detail.status||'');
  return {id:String(fixtureId),provider:'espn',providerFixtureId:`espn:${competition}:${fixtureId}`,
    competitionCode:competition,competition:detail.competition,kickoff:detail.date,
    home:home?{id:home.id,name:home.name,logo:home.logo}:null,
    away:away?{id:away.id,name:away.name,logo:away.logo}:null,
    venue:detail.venue,status:finished?'finished':'scheduled',statusLabel:detail.status,
    score:home&&away&&home.score!=null&&away.score!=null?{home:home.score,away:away.score}:null,
    odds:null,oddsSource:null,source:detail.source,cached:detail.cached};
}

function competitionsForTeam(team, scope){
  const codes = [];
  const league = team.leagueCode;
  const europe = team.competitions.filter(c => ['ucl','europe'].includes(COMP_BY_CODE[c]?.kind));
  const ucl = team.competitions.filter(c => COMP_BY_CODE[c]?.kind === 'ucl');
  const cupCode = COMPETITIONS.find(c => c.code === league)?.cup;
  if (scope === 'league' && league) codes.push(league);
  else if (scope === 'ucl') codes.push(...ucl);
  else if (scope === 'europe') codes.push(...europe);
  else if (scope === 'cup' && cupCode) codes.push(cupCode);
  else if (scope === 'all') { if (league) codes.push(league); codes.push(...europe); if (cupCode) codes.push(cupCode); }
  return [...new Set(codes)];
}
async function teamMatches(team, scope, force = false){
  const codes = competitionsForTeam(team, scope);
  const all = [];
  for (const code of codes) {
    try { all.push(...await espnSchedule(code, team.id, force)); } catch (_) {}
  }
  const seen = new Map();
  for (const m of all) if (!seen.has(m.id)) seen.set(m.id, m);
  return [...seen.values()].filter(m => m.finished && m.gf != null && m.ga != null)
    .sort((a,b)=>new Date(b.date)-new Date(a.date));
}
async function enrichStats(team, matches){
  const recent = matches.slice(0, 15);
  const out = [];
  for (const m of recent) {
    let stats = null;
    try { stats = await espnSummary(m.competition, m.id, team.id); } catch (_) {}
    out.push({ ...m, stats });
  }
  return out;
}
function aggregate(matches){
  const n = matches.length;
  const w = matches.filter(m=>m.gf>m.ga).length, d = matches.filter(m=>m.gf===m.ga).length, l = n-w-d;
  const gf = matches.reduce((a,m)=>a+m.gf,0), ga = matches.reduce((a,m)=>a+m.ga,0);
  const withStats = matches.filter(m=>m.stats);
  const statAvg = key => round(avg(withStats.map(m=>m.stats[key])));
  return {
    played:n, won:w, drawn:d, lost:l, points:w*3+d, ppg:n?round((w*3+d)/n):null,
    winRate:pct(w,n), drawRate:pct(d,n), lossRate:pct(l,n), goalsFor:gf, goalsAgainst:ga, goalDifference:gf-ga,
    gfPerMatch:n?round(gf/n):null, gaPerMatch:n?round(ga/n):null,
    cleanSheets:matches.filter(m=>m.ga===0).length, cleanSheetRate:pct(matches.filter(m=>m.ga===0).length,n),
    failedToScore:matches.filter(m=>m.gf===0).length, failedToScoreRate:pct(matches.filter(m=>m.gf===0).length,n), scoredRate:pct(matches.filter(m=>m.gf>0).length,n),
    bttsRate:pct(matches.filter(m=>m.gf>0&&m.ga>0).length,n),
    over15Rate:pct(matches.filter(m=>m.gf+m.ga>1.5).length,n),
    over25Rate:pct(matches.filter(m=>m.gf+m.ga>2.5).length,n),
    over35Rate:pct(matches.filter(m=>m.gf+m.ga>3.5).length,n),
    possession:statAvg('possession'), shots:statAvg('shots'), shotsOnTarget:statAvg('shotsOnTarget'),
    shotsAgainst:statAvg('shotsAgainst'), shotsOnTargetAgainst:statAvg('shotsOnTargetAgainst'),
    corners:statAvg('corners'), fouls:statAvg('fouls'), passAccuracy:statAvg('passAccuracy'),
    longBalls:statAvg('longBalls'), crosses:statAvg('crosses'), tackles:statAvg('tackles'),
    interceptions:statAvg('interceptions'), clearances:statAvg('clearances'),
    firstHalfFor:round(avg(withStats.map(m=>m.stats.firstHalfFor))),
    secondHalfFor:round(avg(withStats.map(m=>m.stats.secondHalfFor))),
    firstHalfAgainst:round(avg(withStats.map(m=>m.stats.firstHalfAgainst))),
    secondHalfAgainst:round(avg(withStats.map(m=>m.stats.secondHalfAgainst))),
    statsSample:withStats.length, xg:null, xga:null,
  };
}
function form(matches, count){
  const rows = matches.slice(0,count);
  return { sample:rows.length, sequence:rows.map(m=>m.gf>m.ga?'W':m.gf===m.ga?'D':'L').join(''),
    points:rows.reduce((a,m)=>a+(m.gf>m.ga?3:m.gf===m.ga?1:0),0),
    gf:rows.reduce((a,m)=>a+m.gf,0), ga:rows.reduce((a,m)=>a+m.ga,0) };
}
function currentStreak(matches, predicate){
  let n=0;
  for(const m of matches){ if(!predicate(m)) break; n++; }
  return n;
}
function extremeMatch(matches, best){
  if(!matches.length) return null;
  const sorted=[...matches].sort((a,b)=>{
    const marginA=a.gf-a.ga, marginB=b.gf-b.ga;
    return best ? ((marginB-marginA) || (b.gf-a.gf)) : ((marginA-marginB) || (b.ga-a.ga));
  });
  const m=sorted[0];
  return { date:m.date, competition:m.competitionName, opponent:m.opponent, home:m.home, gf:m.gf, ga:m.ga,
    score:`${m.gf}-${m.ga}`, margin:m.gf-m.ga };
}
function seasonProfile(matches){
  const a=aggregate(matches);
  return { ...a,
    unbeatenStreak:currentStreak(matches,m=>m.gf>=m.ga),
    winStreak:currentStreak(matches,m=>m.gf>m.ga),
    winlessStreak:currentStreak(matches,m=>m.gf<=m.ga),
    scoringStreak:currentStreak(matches,m=>m.gf>0),
    concedingStreak:currentStreak(matches,m=>m.ga>0),
    cleanSheetStreak:currentStreak(matches,m=>m.ga===0),
    biggestWin:extremeMatch(matches.filter(m=>m.gf>m.ga),true),
    biggestLoss:extremeMatch(matches.filter(m=>m.gf<m.ga),false),
    lastMatchAt:matches[0]?.date || null,
  };
}
function previousMatches(matches){
  return matches.slice(0,15).map(m=>{
    const s=m.stats || {};
    const htFor=s.firstHalfFor ?? null, htAgainst=s.firstHalfAgainst ?? null;
    return { id:m.id, date:m.date, competition:m.competitionName, competitionCode:m.competition, kind:m.kind, home:m.home,
      opponent:m.opponent, gf:m.gf, ga:m.ga, score:`${m.gf}-${m.ga}`,
      result:m.gf>m.ga?'W':m.gf===m.ga?'D':'L',
      halfTime:htFor==null||htAgainst==null?null:`${htFor}-${htAgainst}`,
      possession:s.possession ?? null, shots:s.shots ?? null, shotsOnTarget:s.shotsOnTarget ?? null,
      shotsAgainst:s.shotsAgainst ?? null, shotsOnTargetAgainst:s.shotsOnTargetAgainst ?? null,
      corners:s.corners ?? null, fouls:s.fouls ?? null, passAccuracy:s.passAccuracy ?? null,
      xg:s.xg ?? null, xga:s.xga ?? null };
  });
}
function styleProfile(a){
  const clamp = v => Math.max(0, Math.min(100, Math.round(v)));
  const radar = {
    attack:clamp(((a.gfPerMatch||0)/2.6)*55 + ((a.shots||0)/18)*25 + ((a.shotsOnTarget||0)/7)*20),
    defence:clamp(100 - ((a.gaPerMatch||0)/2.2)*55 - ((a.shotsAgainst||0)/18)*25 + (a.cleanSheetRate||0)*0.2),
    possession:clamp(((a.possession||50)-35)/35*100),
    pressing:clamp(((a.tackles||0)/22)*45 + ((a.interceptions||0)/12)*35 + ((a.fouls||0)/16)*20),
    directness:clamp(((a.longBalls||0)/70)*55 + (100-(a.possession||50))*0.45),
    width:clamp(((a.crosses||0)/28)*70 + ((a.corners||0)/8)*30),
  };
  const labels = [];
  if ((a.possession||0) >= 57) labels.push('Possession-heavy');
  else if ((a.possession||100) <= 44) labels.push('Low-possession / counter');
  if ((a.gfPerMatch||0) >= 2) labels.push('High-output attack');
  if ((a.gaPerMatch||9) <= 0.9) labels.push('Strong defence');
  if ((a.gaPerMatch||0) >= 1.8) labels.push('Leaky defence');
  if (radar.pressing >= 65) labels.push('Active pressing indicators');
  if (radar.directness >= 65) labels.push('Direct build-up');
  if (radar.width >= 65) labels.push('Wide / crossing threat');
  if (!labels.length) labels.push('Balanced profile');
  return { radar, labels };
}
async function analyzeTeam(team, scope, force = false){
  const matches = await teamMatches(team, scope, force);
  const allMatches = scope === 'all' ? matches : await teamMatches(team, 'all', force);
  const enrichedRecent = await enrichStats(team, matches);
  const enrichedAllRecent = scope === 'all' ? enrichedRecent : await enrichStats(team, allMatches);
  const byId = new Map([...enrichedAllRecent, ...enrichedRecent].map(m=>[m.id,m]));
  const full = matches.map(m=>byId.get(m.id)||m);
  const fullAll = allMatches.map(m=>byId.get(m.id)||m);
  const overall = aggregate(full);
  const xg = await apiFootballXg(team.name);
  overall.xg = xg.xg; overall.xga = xg.xga;
  const allCompetitions = seasonProfile(fullAll);
  allCompetitions.xg = xg.xg; allCompetitions.xga = xg.xga;
  const breakdown = {};
  for (const kind of ['league','ucl','europe','cup']) {
    const rows = fullAll.filter(m=>m.kind===kind);
    if (rows.length) breakdown[kind] = seasonProfile(rows);
  }
  return {
    team:{ id:team.id, name:team.name, shortName:team.shortName, abbreviation:team.abbreviation,
      logo:team.logo, leagueName:team.leagueName, country:team.country || null,
      competitions:team.competitions.map(c=>COMP_BY_CODE[c]?.name||c) },
    sample:matches.length,
    allSample:allMatches.length,
    overall,
    profile:seasonProfile(full),
    allCompetitions,
    home:aggregate(full.filter(m=>m.home)),
    away:aggregate(full.filter(m=>!m.home)),
    allHome:aggregate(fullAll.filter(m=>m.home)),
    allAway:aggregate(fullAll.filter(m=>!m.home)),
    last5:form(full,5), last10:form(full,10),
    breakdown,
    style:styleProfile(overall),
    previousMatches:previousMatches(full),
    previousAllMatches:previousMatches(fullAll),
    recent:full.slice(0,10).map(m=>({ date:m.date, competition:m.competitionName, home:m.home,
      opponent:m.opponent, gf:m.gf, ga:m.ga })),
    xgSource:xg,
  };
}
function poisson(lambda, k){
  let f=1; for(let i=2;i<=k;i++) f*=i;
  return Math.exp(-lambda)*lambda**k/f;
}
function probabilities(home, away, scope){
  const h = scope==='ucl' && home.breakdown.ucl ? home.breakdown.ucl : home.home.played>=3 ? home.home : home.overall;
  const a = scope==='ucl' && away.breakdown.ucl ? away.breakdown.ucl : away.away.played>=3 ? away.away : away.overall;
  const leagueAvg = 1.35;
  let lambdaHome = ((h.gfPerMatch ?? leagueAvg) + (a.gaPerMatch ?? leagueAvg)) / 2 * 1.08;
  let lambdaAway = ((a.gfPerMatch ?? leagueAvg) + (h.gaPerMatch ?? leagueAvg)) / 2 * 0.94;
  lambdaHome = Math.max(.15, Math.min(4.2, lambdaHome));
  lambdaAway = Math.max(.12, Math.min(4, lambdaAway));
  let homeWin=0, draw=0, awayWin=0, btts=0, over25=0, over15=0;
  const scores=[];
  for(let i=0;i<=8;i++) for(let j=0;j<=8;j++){
    const p=poisson(lambdaHome,i)*poisson(lambdaAway,j);
    if(i>j)homeWin+=p; else if(i===j)draw+=p; else awayWin+=p;
    if(i>0&&j>0)btts+=p;
    if(i+j>2.5)over25+=p;
    if(i+j>1.5)over15+=p;
    scores.push({score:`${i}-${j}`,probability:round(p*100,1)});
  }
  scores.sort((x,y)=>y.probability-x.probability);
  const sample = Math.min(home.sample, away.sample);
  return {
    model:'Transparent Poisson from home/away goals for/against (scope split when sample allows); no odds, lineups or injuries.',
    expectedGoals:{ home:round(lambdaHome), away:round(lambdaAway) },
    homeWin:round(homeWin*100,1), draw:round(draw*100,1), awayWin:round(awayWin*100,1),
    btts:round(btts*100,1), over15:round(over15*100,1), over25:round(over25*100,1),
    topScores:scores.slice(0,5),
    confidence:sample>=12?'medium':sample>=6?'low-medium':'low',
    sampleWarning:sample<10?`Small sample: minimum team sample is ${sample} matches. Treat probabilities as directional.` : null,
  };
}
function matchup(home, away){
  const out=[];
  const cmp=(label,a,b,unit='',higherBetter=true)=>{
    if(a==null||b==null)return;
    const diff=round(a-b);
    if(Math.abs(diff)<0.15)return;
    const leader=(diff>0)===higherBetter?home.team.name:away.team.name;
    out.push({label,home:a,away:b,unit,edge:leader,difference:Math.abs(diff)});
  };
  cmp('Home attack vs away attack (GF/match)',home.home.gfPerMatch,away.away.gfPerMatch);
  cmp('Defensive record (GA/match, lower better)',home.overall.gaPerMatch,away.overall.gaPerMatch,'',false);
  cmp('Possession',home.overall.possession,away.overall.possession,'%');
  cmp('Shots per match',home.overall.shots,away.overall.shots);
  cmp('Shots on target',home.overall.shotsOnTarget,away.overall.shotsOnTarget);
  cmp('Clean-sheet rate',home.overall.cleanSheetRate,away.overall.cleanSheetRate,'%');
  cmp('BTTS rate',home.overall.bttsRate,away.overall.bttsRate,'%');
  cmp('Over 2.5 rate',home.overall.over25Rate,away.overall.over25Rate,'%');
  cmp('Pressing indicators',home.style.radar.pressing,away.style.radar.pressing,'/100');
  cmp('Directness',home.style.radar.directness,away.style.radar.directness,'/100');
  return out.slice(0,8);
}

const rate = new Map();
const refreshCooldown = new Map();
function rateLimited(ip){
  const now=Date.now(), rec=rate.get(ip)||{at:now,count:0};
  if(now-rec.at>60000){rec.at=now;rec.count=0;}
  rec.count++; rate.set(ip,rec);
  return rec.count>90;
}
function send(res, status, body){
  const raw=JSON.stringify(body);
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(raw);
}
const server=http.createServer(async (req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    if(req.method!=='GET') return send(res,405,{error:'GET only'});
    if(rateLimited(req.socket.remoteAddress||'unknown')) return send(res,429,{error:'Rate limit: try again in a minute'});
    if(url.pathname==='/api/team-lab/health'){
      return send(res,200,{ok:true,service:'kdb-team-lab',season:seasonYear(),
        providers:{espn:'fallback',apiFootball:API_FOOTBALL_KEY?'configured':'not configured',
          footballData:FOOTBALL_DATA_KEY?'configured':'not configured'},ttlSeconds:{catalog:TTL.catalog/1000,schedule:TTL.schedule/1000,analysis:TTL.analysis/1000,fixtures:TTL.fixtures/1000,summary:TTL.summary/1000},refreshCooldownSeconds:REFRESH_COOLDOWN_MS/1000,time:new Date().toISOString()});
    }
    if(url.pathname==='/api/team-lab/competitions'){
      return send(res,200,{competitions:COMPETITIONS,scopes:[...SCOPES],
        providers:{espn:'public fallback, cached',apiFootball:API_FOOTBALL_KEY?'configured':'add API_FOOTBALL_KEY on server',
          footballData:await footballDataStatus()}});
    }
    if(url.pathname==='/api/team-lab/teams'){
      const q=normalizeName(url.searchParams.get('q')||'');
      if(q.length>60) return send(res,400,{error:'query too long'});
      const catalog=await espnCatalog();
      const rows=catalog.filter(t=>!q||normalizeName(`${t.name} ${t.shortName} ${t.abbreviation}`).includes(q)).slice(0,40);
      return send(res,200,{teams:rows,source:'ESPN public catalog (cached 24h)',season:seasonYear()});
    }

    if(url.pathname==='/api/team-lab/fixtures'){
      const competition=String(url.searchParams.get('competition')||'');
      const scope=String(url.searchParams.get('scope')||'all');
      const q=String(url.searchParams.get('q')||'').trim();
      if(competition && !COMP_BY_CODE[competition]) return send(res,400,{error:'unsupported competition'});
      if(!SCOPES.has(scope)) return send(res,400,{error:'invalid scope'});
      if(q.length>60) return send(res,400,{error:'query too long'});
      const daysRaw=Number(url.searchParams.get('days')||14);
      if(!Number.isInteger(daysRaw)||daysRaw<1||daysRaw>14) return send(res,400,{error:'days must be 1-14'});
      const now=Date.now();
      let fromMs=now-2*3600e3, toMs=now+daysRaw*24*3600e3;
      const dateFrom=String(url.searchParams.get('dateFrom')||'');
      const dateTo=String(url.searchParams.get('dateTo')||'');
      if(dateFrom||dateTo){
        if(!/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)||!/^\d{4}-\d{2}-\d{2}$/.test(dateTo))
          return send(res,400,{error:'dateFrom/dateTo must be YYYY-MM-DD'});
        fromMs=Date.parse(dateFrom+'T00:00:00Z'); toMs=Date.parse(dateTo+'T23:59:59Z');
        if(!Number.isFinite(fromMs)||!Number.isFinite(toMs)||toMs<fromMs||toMs-fromMs>14*24*3600e3)
          return send(res,400,{error:'date range must be within 14 days'});
      }
      return send(res,200,await listFixtures({competition,scope,q,days:daysRaw,fromMs,toMs}));
    }
    if(url.pathname==='/api/team-lab/fixtures/result'){
      const provider=String(url.searchParams.get('provider')||'espn');
      const competition=String(url.searchParams.get('competition')||'');
      const fixtureId=String(url.searchParams.get('fixtureId')||'');
      if(!['espn','api-football','football-data'].includes(provider)) return send(res,400,{error:'unsupported provider'});
      if(!COMP_BY_CODE[competition]) return send(res,400,{error:'unsupported competition'});
      if(!/^[A-Za-z0-9-]{1,32}$/.test(fixtureId)) return send(res,400,{error:'invalid fixtureId'});
      return send(res,200,await fixtureResult(provider,competition,fixtureId));
    }
    if(url.pathname==='/api/team-lab/match'){
      const competition=String(url.searchParams.get('competition')||'');
      const eventId=String(url.searchParams.get('eventId')||'');
      if(!COMP_BY_CODE[competition]) return send(res,400,{error:'unsupported competition'});
      if(!/^\d{1,16}$/.test(eventId)) return send(res,400,{error:'eventId must be numeric'});
      return send(res,200,await espnMatchDetail(competition,eventId));
    }
    if(url.pathname==='/api/team-lab/analyze'){
      const homeId=String(url.searchParams.get('homeId')||'');
      const awayId=String(url.searchParams.get('awayId')||'');
      const scope=String(url.searchParams.get('scope')||'all');
      if(!/^\d{1,12}$/.test(homeId)||!/^\d{1,12}$/.test(awayId)) return send(res,400,{error:'homeId and awayId must be numeric team ids'});
      if(homeId===awayId) return send(res,400,{error:'choose two different teams'});
      if(!SCOPES.has(scope)) return send(res,400,{error:'invalid scope'});
      const catalog=await espnCatalog();
      const homeTeam=catalog.find(t=>t.id===homeId), awayTeam=catalog.find(t=>t.id===awayId);
      if(!homeTeam||!awayTeam) return send(res,404,{error:'team not in supported catalog'});
      const forceRequested = ['1','true','yes'].includes(String(url.searchParams.get('refresh')||'').toLowerCase());
      const cooldownKey = `${req.socket.remoteAddress||'unknown'}:${homeId}:${awayId}:${scope}`;
      const now = Date.now();
      const lastRefresh = refreshCooldown.get(cooldownKey) || 0;
      const cooldownRemainingMs = Math.max(0, REFRESH_COOLDOWN_MS - (now - lastRefresh));
      const force = forceRequested && cooldownRemainingMs === 0;
      if (force) refreshCooldown.set(cooldownKey, now);
      const cacheKey=`analyze:v3:${homeId}:${awayId}:${scope}:${seasonYear()}:${API_FOOTBALL_KEY?'xg1':'xg0'}`;
      const {value,cached,cachedAt,expiresAt}=await cachedJson(cacheKey,TTL.analysis,async()=>{
        const home=await analyzeTeam(homeTeam,scope,force);
        const away=await analyzeTeam(awayTeam,scope,force);
        return {generatedAt:new Date().toISOString(),season:seasonYear(),scope,
          source:{primary:'ESPN public endpoints via KDB backend cache (not a live feed; schedules and analysis refresh every 6 hours, finished-match stats cached 7 days)',
            apiFootball:API_FOOTBALL_KEY?'configured for xG enrichment when provider returns it':'not configured — xG unavailable',
            footballData:FOOTBALL_DATA_KEY?'configured':'not configured',
            limits:'Major leagues + UEFA competitions catalog; no injuries/lineups in fallback; xG only from API-Football when supplied.'},
          home,away,matchup:matchup(home,away),probabilities:probabilities(home,away,scope)};
      },{force});
      const generatedMs = Date.parse(value.generatedAt) || cachedAt;
      const nextRefreshMs = Math.max(expiresAt || 0, generatedMs + TTL.analysis);
      return send(res,200,{...value,cached,servedAt:new Date().toISOString(),
        freshness:{source:value.source.primary,lastUpdatedAt:new Date(generatedMs).toISOString(),
          cacheAgeSeconds:Math.max(0,Math.round((Date.now()-generatedMs)/1000)),
          nextRefreshAt:new Date(nextRefreshMs).toISOString(),ttlSeconds:TTL.analysis/1000,
          scheduleTtlSeconds:TTL.schedule/1000,summaryTtlSeconds:TTL.summary/1000,
          timezone:'Europe/Helsinki',manualRefreshCooldownSeconds:REFRESH_COOLDOWN_MS/1000,
          refreshAvailableAt:new Date((refreshCooldown.get(cooldownKey)||0)+REFRESH_COOLDOWN_MS).toISOString(),
          refreshApplied:force,refreshCooldownRemainingSeconds:forceRequested&&!force?Math.ceil(cooldownRemainingMs/1000):0}});
    }
    return send(res,404,{error:'not found'});
  }catch(e){
    console.error(e);
    return send(res,502,{error:'Team Lab provider error',detail:String(e.message||e).slice(0,180)});
  }
});
if(require.main===module) server.listen(PORT,'0.0.0.0',()=>console.log(`KDB Team Lab API on ${PORT}`));
module.exports={server,aggregate,seasonProfile,previousMatches,normalizeMatchDetail,normalizeEspnFixture,normalizeApiFootballFixture,normalizeFootballDataFixture,parseApiFootballOdds,fixtureCompetitions,probabilities,styleProfile,seasonYear,COMPETITIONS,CUPS,TTL,REFRESH_COOLDOWN_MS};
