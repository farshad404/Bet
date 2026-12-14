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
