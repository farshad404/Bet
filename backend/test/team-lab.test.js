'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.CACHE_DIR = '/tmp/kdb-team-lab-test-cache';
const { aggregate, seasonProfile, previousMatches, probabilities, styleProfile, TTL, REFRESH_COOLDOWN_MS } = require('../server');

const matches = [
  { gf:2, ga:0, home:true, stats:{ possession:60, shots:15, shotsOnTarget:6, shotsAgainst:8, firstHalfFor:1, secondHalfFor:1, firstHalfAgainst:0, secondHalfAgainst:0 } },
  { gf:1, ga:1, home:false, stats:{ possession:45, shots:10, shotsOnTarget:3, shotsAgainst:14, firstHalfFor:0, secondHalfFor:1, firstHalfAgainst:1, secondHalfAgainst:0 } },
  { gf:3, ga:2, home:true, stats:null },
];
test('aggregate computes splits inputs and rates', () => {
  const a = aggregate(matches);
  assert.equal(a.played, 3);
  assert.equal(a.won, 2);
  assert.equal(a.drawn, 1);
  assert.equal(a.gfPerMatch, 2);
  assert.equal(a.bttsRate, 66.7);
  assert.equal(a.possession, 52.5);
  assert.equal(a.xg, null);
});
test('style radar is bounded and labelled', () => {
  const s = styleProfile(aggregate(matches));
  for (const v of Object.values(s.radar)) assert.ok(v >= 0 && v <= 100);
  assert.ok(s.labels.length >= 1);
});
test('probabilities sum near 100 and warn on small sample', () => {
  const team = { sample:3, overall:aggregate(matches), home:aggregate(matches.filter(m=>m.home)),
    away:aggregate(matches.filter(m=>!m.home)), breakdown:{} };
  const p = probabilities(team, team, 'all');
  assert.ok(Math.abs(p.homeWin + p.draw + p.awayWin - 100) < 0.3);
  assert.match(p.sampleWarning, /Small sample/);
  assert.equal(p.topScores.length, 5);
});

test('season profile and previous matches expose streaks/extremes/stats', () => {
  const dated = matches.map((m,i)=>({ ...m, id:String(i), date:`2026-12-${10-i}T20:00:00Z`,
    competitionName:'League', kind:'league', opponent:'Opponent '+i }));
  const profile = seasonProfile(dated);
  assert.equal(profile.goalDifference, 3);
  assert.equal(profile.unbeatenStreak, 3);
  assert.equal(profile.biggestWin.score, '2-0');
  const prev = previousMatches(dated);
  assert.equal(prev.length, 3);
  assert.equal(prev[0].result, 'W');
  assert.equal(prev[0].halfTime, '1-0');
  assert.equal(prev[0].possession, 60);
});
test('freshness TTL is six-hour analysis with five minute manual cooldown', () => {
  assert.equal(TTL.analysis, 6*3600e3);
  assert.equal(TTL.schedule, 6*3600e3);
  assert.equal(REFRESH_COOLDOWN_MS, 5*60e3);
});
test('match detail normalizes venue/events/lineups/stats and labels unavailable', () => {
  const { normalizeMatchDetail } = require('../server');
  const d = normalizeMatchDetail({
    gameInfo:{venue:{fullName:'Stadium',address:{city:'London',country:'England'}},attendance:12345},
    header:{competitions:[{date:'2026-12-13T14:00Z',status:{type:{description:'Full Time'}},competitors:[
      {homeAway:'home',score:{value:2},linescores:[{value:1}],team:{id:'1',displayName:'Home'}},
      {homeAway:'away',score:{value:1},linescores:[{value:0}],team:{id:'2',displayName:'Away'}}]}]},
    boxscore:{teams:[{team:{id:'1'},statistics:[{name:'possessionPct',displayValue:'60'},{name:'passPct',displayValue:'0.9'}]},
      {team:{id:'2'},statistics:[{name:'possessionPct',displayValue:'40'}]}]},
    keyEvents:[
      {id:'a',scoringPlay:true,type:{type:'goal',text:'Goal'},clock:{displayValue:"10'"},team:{id:'1',displayName:'Home'},participants:[{athlete:{displayName:'Scorer'}},{athlete:{displayName:'Creator'}}],text:'Goal text'},
      {id:'b',type:{type:'yellow-card',text:'Yellow Card'},clock:{displayValue:"20'"},team:{id:'2',displayName:'Away'},participants:[{athlete:{displayName:'Booked'}}]},
      {id:'c',type:{type:'substitution',text:'Substitution'},clock:{displayValue:"70'"},team:{id:'1',displayName:'Home'},participants:[{athlete:{displayName:'In'}},{athlete:{displayName:'Out'}}]}],
    rosters:[{homeAway:'home',formation:'4-3-3',team:{id:'1',displayName:'Home'},roster:[
      {starter:true,jersey:'1',athlete:{displayName:'Keeper'},position:{abbreviation:'G'}},
      {starter:false,subbedIn:true,jersey:'9',athlete:{displayName:'Sub'},position:{abbreviation:'F'}}]}]
  },'eng.1','999');
  assert.equal(d.venue,'Stadium');
  assert.equal(d.attendance,12345);
  assert.equal(d.goals[0].assist,'Creator');
  assert.equal(d.cards[0].player,'Booked');
  assert.equal(d.substitutions[0].playerIn,'In');
  assert.equal(d.lineups[0].formation,'4-3-3');
  assert.equal(d.stats.find(s=>s.key==='passAccuracy' || s.key==='passPct').values[0],90);
  assert.match(d.unavailable.referee,/unavailable/);
  assert.deepEqual(d.stats.find(s=>s.key==='xg').values,[null,null]);
});

test('fixture import normalizes ESPN/API providers and labelled odds', () => {
  const { normalizeEspnFixture, normalizeApiFootballFixture, normalizeFootballDataFixture,
    parseApiFootballOdds, fixtureCompetitions } = require('../server');
  const espn = normalizeEspnFixture({id:'401',date:'2026-12-19T15:00Z',competitions:[{
    venue:{fullName:'Stadium',address:{city:'London',country:'England'}},
    status:{type:{name:'STATUS_SCHEDULED',state:'pre',description:'Scheduled'}},
    competitors:[
      {homeAway:'home',score:'0',team:{id:'1',displayName:'Arsenal',logo:'a.png'}},
      {homeAway:'away',score:'0',team:{id:'2',displayName:'Chelsea',logo:'c.png'}}]}]},'eng.1');
  assert.equal(espn.providerFixtureId,'espn:eng.1:401');
  assert.equal(espn.home.name,'Arsenal');
  assert.equal(espn.odds,null);
  const api = normalizeApiFootballFixture({fixture:{id:99,date:'2026-12-20T18:00:00Z',venue:{name:'Arena',city:'Madrid'},status:{short:'NS',long:'Not Started'}},
    league:{name:'La Liga',country:'Spain'},teams:{home:{id:10,name:'Real Madrid',logo:'r.png'},away:{id:11,name:'Sevilla',logo:'s.png'}},goals:{home:null,away:null}},'esp.1');
  assert.equal(api.providerFixtureId,'api-football:esp.1:99');
  const fd = normalizeFootballDataFixture({id:77,utcDate:'2026-12-20T18:00:00Z',status:'TIMED',
    competition:{name:'Premier League'},homeTeam:{id:1,name:'Arsenal',crest:'a.png'},awayTeam:{id:2,name:'Chelsea',crest:'c.png'},
    odds:{homeWin:2.1,draw:3.4,awayWin:3.2}},'eng.1');
  assert.equal(fd.odds.home,2.1);
  assert.match(fd.oddsSource,/football-data/);
  const parsed = parseApiFootballOdds({response:[{bookmakers:[{name:'Book',bets:[
    {name:'Match Winner',values:[{value:'Home',odd:'2.00'},{value:'Draw',odd:'3.30'},{value:'Away',odd:'3.60'}]},
    {name:'Goals Over/Under',values:[{value:'Over 2.5',odd:'1.90'},{value:'Under 2.5',odd:'1.90'}]},
    {name:'Both Teams Score',values:[{value:'Yes',odd:'1.80'},{value:'No',odd:'1.95'}]}]}]}]});
  assert.equal(parsed.odds.home,2);
  assert.match(parsed.source,/API-Football/);
  assert.ok(fixtureCompetitions('','ucl').every(c=>c.kind==='ucl'));
  assert.equal(fixtureCompetitions('eng.1','all')[0].code,'eng.1');
});
