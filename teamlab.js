/* KDB Team Lab — backend-powered team analysis (/api/team-lab/*). */
(function(){
'use strict';
var state={home:null,away:null,scope:'all',result:null,loading:false,refreshing:false,teams:[],matchOpen:{},matchDetails:{},matchLoading:{},matchErrors:{}};
function esc(s){return typeof escHtml==='function'?escHtml(String(s==null?'':s)):String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');}
function fmt(v,suffix){return v==null||v===''?'—':v+(suffix||'');}
function snapshots(){if(!Array.isArray(db.teamLabSnapshots))db.teamLabSnapshots=[];return db.teamLabSnapshots;}
function api(path){return fetch(path,{headers:{Accept:'application/json'}}).then(function(r){
  return r.json().catch(function(){return {};}).then(function(j){
    if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j;});});}
function teamOptions(selected){
  return '<option value="">Select team…</option>'+state.teams.map(function(t){
    return '<option value="'+esc(t.id)+'"'+(String(selected)===String(t.id)?' selected':'')+'>'+esc(t.name)+(t.leagueName?' · '+esc(t.leagueName):'')+'</option>';
  }).join('');
}
function controls(){
  return '<div class="card tl-controls">'
    +'<div class="tl-control-grid">'
    +'<div class="form-group"><label class="form-label">🔎 Search teams</label>'
    +'<input class="form-control" id="tlSearch" placeholder="Arsenal, Real Madrid, Bayern…" oninput="TeamLab.search(this.value)"></div>'
    +'<div class="form-group"><label class="form-label">🏠 Home team</label>'
    +'<select class="form-control" id="tlHome" onchange="TeamLab.pick(\'home\',this.value)">'+teamOptions(state.home)+'</select></div>'
    +'<div class="form-group"><label class="form-label">✈️ Away team</label>'
    +'<select class="form-control" id="tlAway" onchange="TeamLab.pick(\'away\',this.value)">'+teamOptions(state.away)+'</select></div>'
    +'<div class="form-group"><label class="form-label">Competition scope</label>'
    +'<select class="form-control" id="tlScope" onchange="TeamLab.setScope(this.value)">'
    +[['all','All competitions'],['league','League only'],['ucl','Champions League'],['europe','Europe (UCL/UEL/UECL)'],['cup','Domestic cup']]
      .map(function(x){return '<option value="'+x[0]+'"'+(state.scope===x[0]?' selected':'')+'>'+x[1]+'</option>';}).join('')
    +'</select></div></div>'
    +'<div class="tl-actions"><button class="btn btn-primary quick-add-btn" onclick="TeamLab.analyze()" '+(state.loading?'disabled':'')+'>'
    +(state.loading?'⏳ Analyzing…':'▶ Analyze Matchup')+'</button>'
    +'<span class="text-secondary" id="tlStatus">'+(state.teams.length?state.teams.length+' teams loaded':'Loading team catalog…')+'</span></div>'
    +'<div class="tl-source-note">Source: ESPN public fallback via KDB backend cache. Analysis/schedules refresh every 6 hours (not live); use REFRESH DATA after a result for a manual update (5-minute cooldown). xG appears only when API-Football supplies it; unavailable metrics show —.</div>'
    +'</div>';
}
function render(){
  var root=document.getElementById('teamLabRoot');if(!root)return;
  root.innerHTML=controls()+'<div id="tlResult">'+(state.result?resultHtml(state.result):emptyHtml())+'</div>'+snapshotHtml();
  if(!state.teams.length)loadTeams('');
}
function emptyHtml(){
  return '<div class="empty-state"><div class="es-icon">📊</div><div class="es-title">Pick two teams</div>'
    +'<div class="es-msg">Home/away splits, attack vs defence, style radar, league vs Champions League, matchup edges and transparent probabilities.</div></div>';
}
var searchTimer=null;
function search(q){
  clearTimeout(searchTimer);
  searchTimer=setTimeout(function(){loadTeams(q);},300);
}
function loadTeams(q){
  api('/api/team-lab/teams?q='+encodeURIComponent(q||'')).then(function(j){
    state.teams=j.teams||[];
    var home=document.getElementById('tlHome'),away=document.getElementById('tlAway'),status=document.getElementById('tlStatus');
    if(home)home.innerHTML=teamOptions(state.home);
    if(away)away.innerHTML=teamOptions(state.away);
    if(status)status.textContent=state.teams.length+' teams · '+j.source;
  }).catch(function(e){
    var status=document.getElementById('tlStatus');
    if(status)status.textContent='⚠️ Team catalog unavailable: '+e.message;
  });
}
function pick(side,id){state[side]=id||null;}
function setScope(scope){state.scope=scope;}
function analyze(force){
  var home=document.getElementById('tlHome'),away=document.getElementById('tlAway');
  state.home=home?home.value:state.home;state.away=away?away.value:state.away;
  if(!state.home||!state.away){toast('Select both teams','warn');return;}
  if(state.home===state.away){toast('Choose two different teams','warn');return;}
  if(force)state.refreshing=true;else state.loading=true;
  render();
  api('/api/team-lab/analyze?homeId='+encodeURIComponent(state.home)+'&awayId='+encodeURIComponent(state.away)+'&scope='+encodeURIComponent(state.scope)+(force?'&refresh=1':''))
    .then(function(j){
      state.result=j;state.loading=false;state.refreshing=false;render();
      if(force&&j.freshness&&j.freshness.refreshCooldownRemainingSeconds>0)
        toast('Refresh cooldown: try again in '+Math.ceil(j.freshness.refreshCooldownRemainingSeconds/60)+' min','warn');
      else if(force)toast('Team Lab data refreshed ✓','success');
    })
    .catch(function(e){state.loading=false;state.refreshing=false;render();toast('Team Lab: '+e.message,'error');});
}
function refresh(){analyze(true);}
function helsinkiTime(v){
  if(!v)return '—';
  try{return new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Helsinki',year:'numeric',month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(v))+' Europe/Helsinki';}
  catch(e){return new Date(v).toLocaleString();}
}
function ageText(sec){
  sec=Math.max(0,Number(sec||0));
  if(sec<60)return sec+'s old';
  if(sec<3600)return Math.floor(sec/60)+'m old';
  return Math.floor(sec/3600)+'h '+Math.floor(sec%3600/60)+'m old';
}
function freshnessHtml(r){
  var f=r.freshness||{};
  return '<div class="card tl-panel tl-freshness"><div class="chart-section-hd">🕒 Data Freshness</div>'
    +'<div class="tl-fresh-grid">'
    +'<div><span>Source</span><strong>ESPN public fallback</strong><small>'+esc(f.source||r.source.primary)+'</small></div>'
    +'<div><span>Last updated</span><strong>'+esc(helsinkiTime(f.lastUpdatedAt||r.generatedAt))+'</strong><small>'+esc(ageText(f.cacheAgeSeconds))+(r.cached?' · served from cache':' · freshly fetched')+'</small></div>'
    +'<div><span>Next automatic refresh</span><strong>'+esc(helsinkiTime(f.nextRefreshAt))+'</strong><small>6-hour analysis/schedule cache · not live</small></div>'
    +'</div><div class="tl-actions"><button class="btn btn-primary" onclick="TeamLab.refresh()" '+(state.refreshing?'disabled':'')+'>'
    +(state.refreshing?'⏳ Refreshing…':'↻ REFRESH DATA')+'</button>'
    +'<span class="text-secondary">Manual refresh bypasses schedule/analysis cache; 5-minute cooldown. Finished-match stats stay cached up to 7 days.</span></div></div>';
}
function statRow(label,a,b,suffix){
  return '<tr><td>'+esc(label)+'</td><td>'+fmt(a,suffix)+'</td><td>'+fmt(b,suffix)+'</td></tr>';
}
function splitTable(title,h,a){
  return '<div class="card tl-panel"><div class="chart-section-hd">'+esc(title)+'</div><div class="table-wrap"><table class="hist-table tl-table"><thead><tr><th>Metric</th><th>Home team</th><th>Away team</th></tr></thead><tbody>'
    +statRow('Played',h.played,a.played)+statRow('W-D-L',h.won+'-'+h.drawn+'-'+h.lost,a.won+'-'+a.drawn+'-'+a.lost)
    +statRow('Points / match',h.ppg,a.ppg)+statRow('Goals for / match',h.gfPerMatch,a.gfPerMatch)
    +statRow('Goals against / match',h.gaPerMatch,a.gaPerMatch)
    +statRow('Clean sheets',h.cleanSheetRate,a.cleanSheetRate,'%')
    +statRow('BTTS',h.bttsRate,a.bttsRate,'%')+statRow('Over 2.5',h.over25Rate,a.over25Rate,'%')
    +'</tbody></table></div></div>';
}
function radarSvg(home,away){
  var keys=['attack','defence','possession','pressing','directness','width'];
  var labels={attack:'ATT',defence:'DEF',possession:'POSS',pressing:'PRESS',directness:'DIRECT',width:'WIDTH'};
  function points(r){
    return keys.map(function(k,i){
      var ang=-Math.PI/2+i*Math.PI/3,rad=(r[k]||0)/100*78;
      return (110+Math.cos(ang)*rad).toFixed(1)+','+(96+Math.sin(ang)*rad).toFixed(1);
    }).join(' ');
  }
  var grid=[25,50,75,100].map(function(v){
    var r={};keys.forEach(function(k){r[k]=v;});
    return '<polygon points="'+points(r)+'" class="tl-radar-grid"/>';
  }).join('');
  var text=keys.map(function(k,i){
    var ang=-Math.PI/2+i*Math.PI/3;
    return '<text x="'+(110+Math.cos(ang)*96)+'" y="'+(100+Math.sin(ang)*88)+'" text-anchor="middle">'+labels[k]+'</text>';
  }).join('');
  return '<svg class="tl-radar" viewBox="0 0 220 192" role="img" aria-label="Style radar">'+grid
    +'<polygon points="'+points(home.style.radar)+'" class="tl-radar-home"/>'
    +'<polygon points="'+points(away.style.radar)+'" class="tl-radar-away"/>'+text+'</svg>';
}
function teamCard(t,side){
  var o=t.overall;
  return '<div class="card tl-team-card"><div class="tl-team-head">'
    +(t.team.logo?'<img src="'+esc(t.team.logo)+'" alt="" loading="lazy">':'')
    +'<div><div class="tl-team-name">'+esc(t.team.name)+'</div><div class="text-secondary">'+esc(side)+' · '+esc(t.team.leagueName||'Europe')+' · sample '+t.sample+'</div></div></div>'
    +'<div class="tl-form">Last 5 <strong>'+esc(t.last5.sequence||'—')+'</strong> · Last 10 <strong>'+esc(t.last10.sequence||'—')+'</strong></div>'
    +'<div class="tl-chips">'+t.style.labels.map(function(x){return '<span class="stat-chip chip-blue">'+esc(x)+'</span>';}).join('')+'</div>'
    +'<div class="tl-mini-grid">'
    +'<div><span>Attack</span><strong>'+fmt(o.gfPerMatch)+' GF</strong></div>'
    +'<div><span>Defence</span><strong>'+fmt(o.gaPerMatch)+' GA</strong></div>'
    +'<div><span>Possession</span><strong>'+fmt(o.possession,'%')+'</strong></div>'
    +'<div><span>Shots</span><strong>'+fmt(o.shots)+' / '+fmt(o.shotsOnTarget)+' OT</strong></div>'
    +'<div><span>xG / xGA</span><strong>'+fmt(o.xg)+' / '+fmt(o.xga)+'</strong></div>'
    +'<div><span>1st / 2nd half GF</span><strong>'+fmt(o.firstHalfFor)+' / '+fmt(o.secondHalfFor)+'</strong></div>'
    +'</div></div>';
}
function profilePanel(t,label,profile){
  var p=profile||t.profile||t.overall;
  function extreme(x){return x?esc(x.score)+' vs '+esc(x.opponent)+' ('+(x.home?'H':'A')+')':'—';}
  var rows=[
    ['Played / W-D-L',p.played+' · '+p.won+'-'+p.drawn+'-'+p.lost],['Points / PPG',fmt(p.points)+' · '+fmt(p.ppg)],
    ['Goals / GD',p.goalsFor+'-'+p.goalsAgainst+' · '+(p.goalDifference>0?'+':'')+fmt(p.goalDifference)],
    ['GF / GA per match',fmt(p.gfPerMatch)+' / '+fmt(p.gaPerMatch)],
    ['Clean sheets',p.cleanSheets+' · '+fmt(p.cleanSheetRate,'%')],['Failed to score',p.failedToScore+' · '+fmt(p.failedToScoreRate,'%')],
    ['BTTS / Over 2.5',fmt(p.bttsRate,'%')+' / '+fmt(p.over25Rate,'%')],
    ['Possession / Pass acc.',fmt(p.possession,'%')+' / '+fmt(p.passAccuracy,'%')],
    ['Shots / On target',fmt(p.shots)+' / '+fmt(p.shotsOnTarget)],['Corners / Fouls',fmt(p.corners)+' / '+fmt(p.fouls)],
    ['1st-half GF/GA avg',fmt(p.firstHalfFor)+' / '+fmt(p.firstHalfAgainst)],
    ['2nd-half GF/GA avg',fmt(p.secondHalfFor)+' / '+fmt(p.secondHalfAgainst)],
    ['Unbeaten / Winless streak',fmt(p.unbeatenStreak)+' / '+fmt(p.winlessStreak)],
    ['Scoring / Conceding streak',fmt(p.scoringStreak)+' / '+fmt(p.concedingStreak)],
    ['Biggest win',extreme(p.biggestWin)],['Biggest loss',extreme(p.biggestLoss)]
  ];
  return '<div class="card tl-panel"><div class="chart-section-hd">📋 '+esc(t.team.name)+' — '+esc(label)+'</div>'
    +'<div class="tl-profile-grid">'+rows.map(function(x){return '<div><span>'+esc(x[0])+'</span><strong>'+x[1]+'</strong></div>';}).join('')+'</div>'
    +'<div class="text-secondary">Match-stat averages use latest '+fmt(p.statsSample)+' matches with provider stats; results/goals use all '+p.played+' in this profile.</div></div>';
}
function matchKey(m){return (m.competitionCode||'')+':'+m.id;}
function eventList(title,rows,renderRow){
  return '<div class="tl-match-section"><h4>'+esc(title)+'</h4>'
    +(rows&&rows.length?rows.map(renderRow).join(''):'<div class="text-secondary">Unavailable / none supplied by provider.</div>')+'</div>';
}
function matchDetailHtml(m){
  var key=matchKey(m),d=state.matchDetails[key];
  if(state.matchLoading[key])return '<div class="tl-match-detail"><div class="text-secondary">⏳ Loading match details…</div></div>';
  if(state.matchErrors[key])return '<div class="tl-match-detail"><div class="tl-warning">⚠️ '+esc(state.matchErrors[key])+'</div></div>';
  if(!d)return '<div class="tl-match-detail"><div class="text-secondary">Open to load match details.</div></div>';
  var home=d.teams[0]||{},away=d.teams[1]||{};
  var info=[
    ['Competition',d.competition],['Date',helsinkiTime(d.date)],['Status',d.status],
    ['Venue',d.venue],['City / Country',[d.city,d.country].filter(Boolean).join(', ')],
    ['Attendance',d.attendance==null?null:Number(d.attendance).toLocaleString()],
    ['Referee',d.referee],['Half-time',(home.halfTimeScore==null||away.halfTimeScore==null)?null:home.halfTimeScore+'-'+away.halfTimeScore],
    ['Full-time',(home.score==null||away.score==null)?null:home.score+'-'+away.score]
  ];
  var stats=(d.stats||[]).map(function(x){
    return '<tr><td>'+fmt(x.values[0],x.suffix)+'</td><th>'+esc(x.label)+'</th><td>'+fmt(x.values[1],x.suffix)+'</td></tr>';
  }).join('');
  var lineups=(d.lineups||[]).map(function(l){
    function player(x){return '<li><span>'+esc(x.jersey||'—')+'</span> '+esc(x.name)+' <small>'+esc(x.position||'')+(x.subbedOut?' · subbed out':'')+(x.subbedIn?' · subbed in':'')+'</small></li>';}
    return '<div class="tl-lineup"><h4>'+esc(l.team)+(l.formation?' · '+esc(l.formation):' · formation unavailable')+'</h4>'
      +'<strong>Starters</strong><ul>'+(l.starters.length?l.starters.map(player).join(''):'<li>Unavailable</li>')+'</ul>'
      +'<strong>Bench</strong><ul>'+(l.bench.length?l.bench.map(player).join(''):'<li>Unavailable</li>')+'</ul></div>';
  }).join('');
  return '<div class="tl-match-detail">'
    +'<div class="tl-match-title">'+esc(home.name||'Home')+' '+fmt(home.score)+' – '+fmt(away.score)+' '+esc(away.name||'Away')+'</div>'
    +'<div class="tl-profile-grid">'+info.map(function(x){return '<div><span>'+esc(x[0])+'</span><strong>'+fmt(x[1])+'</strong></div>';}).join('')+'</div>'
    +'<div class="tl-match-grid">'
    +eventList('⚽ Goals',d.goals,function(e){return '<div class="tl-match-event"><strong>'+esc(e.minute||'—')+'</strong><span>'+esc(e.player||'Unknown')+' · '+esc(e.team||'')+(e.assist?' · assist '+esc(e.assist):'')+'<small>'+esc(e.label||'')+'</small></span></div>';})
    +eventList('🟨 Cards',d.cards,function(e){return '<div class="tl-match-event"><strong>'+esc(e.minute||'—')+'</strong><span>'+esc(e.player||'Unknown')+' · '+esc(e.team||'')+'<small>'+esc(e.label||'')+'</small></span></div>';})
    +eventList('🔁 Substitutions',d.substitutions,function(e){return '<div class="tl-match-event"><strong>'+esc(e.minute||'—')+'</strong><span>'+esc(e.playerIn||'Unknown')+' on · '+esc(e.playerOut||'Unknown')+' off<small>'+esc(e.team||'')+'</small></span></div>';})
    +'</div>'
    +'<div class="tl-match-section"><h4>📊 Team Stats</h4><div class="table-wrap"><table class="hist-table tl-table tl-match-stats"><thead><tr><th>'+esc(home.name||'Home')+'</th><th>Metric</th><th>'+esc(away.name||'Away')+'</th></tr></thead><tbody>'
    +(stats||'<tr><td colspan="3">Unavailable from provider.</td></tr>')+'</tbody></table></div></div>'
    +'<div class="tl-match-section"><h4>👥 Lineups / Formations / Bench</h4>'
    +(lineups?'<div class="tl-lineup-grid">'+lineups+'</div>':'<div class="text-secondary">Lineups unavailable from provider.</div>')+'</div>'
    +'<div class="text-secondary">'+esc(d.source||'')+(d.cached?' · cached':'')+' · Finished-match detail cache: 7 days. — / unavailable means provider did not supply it.</div>'
    +'</div>';
}
function previousHtml(t){
  var rows=t.previousMatches||[];
  var body=rows.map(function(m){
    var key=matchKey(m),open=!!state.matchOpen[key];
    var row='<tr class="tl-match-row"><td>'+esc(helsinkiTime(m.date).replace(' Europe/Helsinki',''))+'</td><td>'+esc(m.competition)+'</td>'
      +'<td>'+(m.home?'H':'A')+' vs '+esc(m.opponent)+'</td><td><strong class="tl-result-'+esc(m.result.toLowerCase())+'">'+esc(m.result)+' '+esc(m.score)+'</strong></td>'
      +'<td>'+fmt(m.halfTime)+'</td><td>'+fmt(m.possession,'%')+'</td><td>'+fmt(m.shots)+' / '+fmt(m.shotsOnTarget)+'</td>'
      +'<td>'+fmt(m.corners)+'</td><td>'+fmt(m.fouls)+'</td><td>'+fmt(m.passAccuracy,'%')+'</td><td>'+fmt(m.xg)+' / '+fmt(m.xga)+'</td>'
      +'<td><button type="button" class="btn btn-secondary tl-match-toggle" aria-expanded="'+open+'" onclick="TeamLab.toggleMatch(\''+esc(m.competitionCode||'')+'\',\''+esc(m.id)+'\')">'+(open?'▲ Hide':'▼ Details')+'</button></td></tr>';
    if(open)row+='<tr class="tl-match-detail-row"><td colspan="12">'+matchDetailHtml(m)+'</td></tr>';
    return row;
  }).join('');
  return '<details class="card tl-panel tl-previous" open><summary>🗓️ '+esc(t.team.name)+' — Previous '+rows.length+' Matches</summary>'
    +'<div class="text-secondary tl-previous-hint">Tap Details on any match for venue, goals, cards, substitutions, lineups and both-team stats.</div>'
    +'<div class="table-wrap"><table class="hist-table tl-table tl-previous-table"><thead><tr><th>Date</th><th>Competition</th><th>Opponent</th><th>Result</th><th>HT</th><th>Poss.</th><th>Shots/OT</th><th>Corn.</th><th>Fouls</th><th>Pass</th><th>xG/xGA</th><th>Info</th></tr></thead><tbody>'
    +(body||'<tr><td colspan="12">No finished matches in this scope.</td></tr>')+'</tbody></table></div>'
    +'<div class="text-secondary">— means the provider did not supply that stat for the match.</div></details>';
}
function toggleMatch(competition,eventId){
  var key=competition+':'+eventId;
  state.matchOpen[key]=!state.matchOpen[key];
  render();
  if(!state.matchOpen[key]||state.matchDetails[key]||state.matchLoading[key])return;
  state.matchLoading[key]=true;delete state.matchErrors[key];render();
  api('/api/team-lab/match?competition='+encodeURIComponent(competition)+'&eventId='+encodeURIComponent(eventId))
    .then(function(j){state.matchDetails[key]=j;state.matchLoading[key]=false;render();})
    .catch(function(e){state.matchLoading[key]=false;state.matchErrors[key]='Match details unavailable: '+e.message;render();});
}
function breakdownHtml(r){
  var kinds=[['league','League'],['ucl','Champions League'],['europe','Europe'],['cup','Cup']];
  var rows=kinds.filter(function(k){return r.home.breakdown[k[0]]||r.away.breakdown[k[0]];}).map(function(k){
    var h=r.home.breakdown[k[0]],a=r.away.breakdown[k[0]];
    function cell(x){return x?x.played+'P · '+x.won+'-'+x.drawn+'-'+x.lost+' · '+fmt(x.gfPerMatch)+'/'+fmt(x.gaPerMatch)+' GF/GA':'—';}
    return '<tr><td>'+k[1]+'</td><td>'+cell(h)+'</td><td>'+cell(a)+'</td></tr>';
  }).join('');
  if(!rows)return '';
  return '<div class="card tl-panel"><div class="chart-section-hd">🏆 Competition Split</div><div class="table-wrap"><table class="hist-table tl-table"><thead><tr><th>Scope</th><th>'+esc(r.home.team.name)+'</th><th>'+esc(r.away.team.name)+'</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>';
}
function resultHtml(r){
  var p=r.probabilities;
  return freshnessHtml(r)+'<div class="tl-team-grid">'+teamCard(r.home,'HOME')+teamCard(r.away,'AWAY')+'</div>'
    +'<div class="card tl-panel tl-prob"><div class="chart-section-hd">🎯 Transparent Probabilities</div>'
    +'<div class="tl-prob-grid">'
    +'<div><span>'+esc(r.home.team.name)+'</span><strong>'+p.homeWin+'%</strong></div>'
    +'<div><span>Draw</span><strong>'+p.draw+'%</strong></div>'
    +'<div><span>'+esc(r.away.team.name)+'</span><strong>'+p.awayWin+'%</strong></div>'
    +'<div><span>BTTS</span><strong>'+p.btts+'%</strong></div>'
    +'<div><span>Over 2.5</span><strong>'+p.over25+'%</strong></div>'
    +'<div><span>Expected goals</span><strong>'+p.expectedGoals.home+' – '+p.expectedGoals.away+'</strong></div></div>'
    +'<div class="text-secondary">'+esc(p.model)+' Confidence: '+esc(p.confidence)+'. Top scores: '
    +p.topScores.map(function(s){return esc(s.score)+' '+s.probability+'%';}).join(' · ')+'</div>'
    +(p.sampleWarning?'<div class="tl-warning">⚠️ '+esc(p.sampleWarning)+'</div>':'')
    +'<div class="tl-actions"><button class="btn btn-primary" onclick="TeamLab.saveSnapshot()">💾 Save Signal</button>'
    +'<button class="btn btn-secondary" onclick="TeamLab.createMethod()">🧪 Create Method From Signal</button></div></div>'
    +'<div class="tl-two-col"><div class="card tl-panel"><div class="chart-section-hd">🕸️ Style Radar</div>'+radarSvg(r.home,r.away)
    +'<div class="tl-legend"><span class="tl-dot-home"></span>'+esc(r.home.team.name)+' <span class="tl-dot-away"></span>'+esc(r.away.team.name)+'</div></div>'
    +'<div class="card tl-panel"><div class="chart-section-hd">⚔️ Matchup Edges</div>'
    +(r.matchup.length?r.matchup.map(function(m){
      return '<div class="tl-edge"><strong>'+esc(m.label)+'</strong><span>'+fmt(m.home,m.unit)+' vs '+fmt(m.away,m.unit)+' · edge '+esc(m.edge)+'</span></div>';
    }).join(''):'<div class="text-secondary">No clear metric edges in this sample.</div>')+'</div></div>'
    +splitTable('🏠 Home Split vs ✈️ Away Split',r.home.home,r.away.away)
    +splitTable('📊 Overall Attack / Defence',r.home.overall,r.away.overall)
    +breakdownHtml(r)
    +'<div class="tl-two-col">'+profilePanel(r.home,'Season Profile (selected scope)',r.home.profile)+profilePanel(r.away,'Season Profile (selected scope)',r.away.profile)+'</div>'
    +(r.scope!=='all'?'<div class="tl-two-col">'+profilePanel(r.home,'All Competitions Profile',r.home.allCompetitions)+profilePanel(r.away,'All Competitions Profile',r.away.allCompetitions)+'</div>':'')
    +previousHtml(r.home)+previousHtml(r.away)
    +'<div class="tl-source-note">Generated '+esc(new Date(r.generatedAt).toLocaleString())+(r.cached?' · cached':'')+' · '+esc(r.source.primary)+' '+esc(r.source.limits)+' '+esc(r.source.apiFootball)+'</div>';
}
function signalText(){
  var r=state.result;if(!r)return '';
  var p=r.probabilities;
  return r.home.team.name+' vs '+r.away.team.name+' ['+r.scope+'] model '+p.homeWin+'/'+p.draw+'/'+p.awayWin
    +', BTTS '+p.btts+'%, O2.5 '+p.over25+'%, xG-model '+p.expectedGoals.home+'-'+p.expectedGoals.away
    +', confidence '+p.confidence+', samples '+r.home.sample+'/'+r.away.sample;
}
function saveSnapshot(){
  if(!state.result)return;
  snapshots().unshift({id:'tl_'+Date.now(),at:new Date().toISOString(),text:signalText(),
    home:state.result.home.team.name,away:state.result.away.team.name,scope:state.scope,
    probabilities:state.result.probabilities});
  db.teamLabSnapshots=snapshots().slice(0,30);save();render();toast('Team Lab signal saved ✓','success');
}
function createMethod(){
  if(!state.result)return;
  saveSnapshotSilent();
  showPage('methodlab');
  setTimeout(function(){
    if(window.MethodLab)MethodLab.openMethodModal();
    var name=document.getElementById('mlName'),rule=document.getElementById('mlRule'),market=document.getElementById('mlMarket');
    if(name)name.value='Team Lab: '+state.result.home.team.name+' vs '+state.result.away.team.name;
    if(rule)rule.value=signalText();
    if(market)market.value='all';
  },50);
}
function saveSnapshotSilent(){
  snapshots().unshift({id:'tl_'+Date.now(),at:new Date().toISOString(),text:signalText()});
  db.teamLabSnapshots=snapshots().slice(0,30);save();
}
function snapshotHtml(){
  var rows=snapshots().slice(0,8);
  if(!rows.length)return '';
  return '<div class="section-title mt-24 mb-16"><span class="icon">💾</span> Saved Team Lab Signals</div>'
    +'<div class="card tl-panel">'+rows.map(function(s){
      return '<div class="tl-edge"><strong>'+esc(new Date(s.at).toLocaleString())+'</strong><span>'+esc(s.text)+'</span></div>';
    }).join('')+'</div>';
}
window.TeamLab={render:render,search:search,pick:pick,setScope:setScope,analyze:analyze,refresh:refresh,toggleMatch:toggleMatch,
  saveSnapshot:saveSnapshot,createMethod:createMethod};
window.renderTeamLab=render;
})();
