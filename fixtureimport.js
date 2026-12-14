/* KDB API fixture import — fills Add Match from backend fixtures. */
(function(){
'use strict';
var state={fixtures:[],loading:false,competitions:null,searchTimer:null,results:{}};
var fallbackCompetitions=[
  ['all','All competitions'],['league','All leagues'],['ucl','Champions League'],
  ['europe','Europe (UCL/UEL/UECL)'],['cup','Domestic cups'],
  ['eng.1','Premier League'],['esp.1','La Liga'],['ger.1','Bundesliga'],
  ['ita.1','Serie A'],['fra.1','Ligue 1'],['ned.1','Eredivisie'],
  ['por.1','Primeira Liga'],['eng.2','Championship'],['sco.1','Scottish Premiership'],
  ['tur.1','Süper Lig'],['uefa.champions','UEFA Champions League'],
  ['uefa.europa','UEFA Europa League'],['uefa.europa.conf','UEFA Conference League'],
  ['eng.fa','FA Cup'],['esp.copa_del_rey','Copa del Rey'],['ger.dfb_pokal','DFB-Pokal'],
  ['ita.coppa_italia','Coppa Italia'],['fra.coupe_de_france','Coupe de France']
];
function esc(s){return typeof escHtml==='function'?escHtml(String(s==null?'':s)):String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');}
function api(path){return fetch(path,{headers:{Accept:'application/json'}}).then(function(r){
  return r.json().catch(function(){return {};}).then(function(j){
    if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j;});});}
function tehranTime(v){
  try{return new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tehran',weekday:'short',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(v))+' Tehran';}
  catch(e){return new Date(v).toLocaleString();}
}
function fillCompetitions(){
  var sel=document.getElementById('fixtureCompetition');if(!sel||sel.options.length)return;
  sel.innerHTML=fallbackCompetitions.map(function(x){
    return '<option value="'+esc(x[0])+'">'+esc(x[1])+'</option>';}).join('');
}
function open(){
  fillCompetitions();openModal('fixtureImportModal');load();
}
function search(){clearTimeout(state.searchTimer);state.searchTimer=setTimeout(load,300);}
function load(){
  var list=document.getElementById('fixtureList'),source=document.getElementById('fixtureSource');
  if(!list)return;
  var competition=document.getElementById('fixtureCompetition').value||'all';
  var days=document.getElementById('fixtureDays').value||'14';
  var q=document.getElementById('fixtureSearch').value.trim();
  var dateFrom=document.getElementById('fixtureDateFrom').value;
  var params=new URLSearchParams();
  if(['all','league','ucl','europe','cup'].indexOf(competition)>=0)params.set('scope',competition);
  else params.set('competition',competition);
  params.set('days',days);if(q)params.set('q',q);
  if(dateFrom){
    var end=new Date(dateFrom+'T00:00:00Z');end.setUTCDate(end.getUTCDate()+Number(days)-1);
    params.set('dateFrom',dateFrom);params.set('dateTo',end.toISOString().slice(0,10));
  }
  state.loading=true;list.innerHTML='<div class="empty-state"><div class="es-icon">⏳</div><div class="es-title">Loading fixtures…</div></div>';
  if(source)source.textContent='Loading from KDB backend cache…';
  api('/api/team-lab/fixtures?'+params.toString()).then(function(j){
    state.fixtures=j.fixtures||[];state.loading=false;
    if(source)source.textContent=state.fixtures.length+' fixtures · '+j.source+' · '+j.oddsNote;
    render();
  }).catch(function(e){
    state.loading=false;state.fixtures=[];
    if(source)source.textContent='⚠️ Fixtures unavailable: '+e.message;
    list.innerHTML='<div class="empty-state"><div class="es-icon">⚽</div><div class="es-title">No fixtures loaded</div><div class="es-msg">Try another competition or date.</div></div>';
  });
}
function alreadyAdded(f){return (db.matches||[]).some(function(m){return m.providerFixtureId===f.providerFixtureId;});}
function teamHtml(t){
  return '<div class="fixture-team">'+(t.logo?'<img src="'+esc(t.logo)+'" alt="" loading="lazy">':'<span>⚽</span>')
    +'<strong>'+esc(t.name)+'</strong></div>';
}
function render(){
  var list=document.getElementById('fixtureList');if(!list)return;
  if(!state.fixtures.length){
    list.innerHTML='<div class="empty-state"><div class="es-icon">⚽</div><div class="es-title">No upcoming fixtures</div><div class="es-msg">Try 14 days, another competition, or clear search.</div></div>';return;
  }
  list.innerHTML=state.fixtures.map(function(f,i){
    var added=alreadyAdded(f);
    return '<article class="fixture-card"><div class="fixture-meta"><span>'+esc(f.competition)+'</span><span>'+esc(tehranTime(f.kickoff))+'</span></div>'
      +'<div class="fixture-teams">'+teamHtml(f.home)+'<span class="fixture-vs">VS</span>'+teamHtml(f.away)+'</div>'
      +'<div class="fixture-sub">'+esc(f.statusLabel||f.status)+(f.venue?' · '+esc(f.venue):'')+(f.city?' · '+esc(f.city):'')
      +(f.odds?' · Odds: '+esc(f.oddsSource||'provider'):' · Odds manual')+'</div>'
      +'<button class="btn '+(added?'btn-secondary':'btn-primary')+' fixture-import-btn" '+(added?'disabled':'onclick="FixtureImport.select('+i+')"')+'>'
      +(added?'✓ ALREADY ADDED':'⇩ IMPORT')+'</button></article>';
  }).join('');
}
function setVal(id,v){var el=document.getElementById(id);if(el)el.value=v==null?'':v;}
function select(i){
  var f=state.fixtures[i];if(!f)return;
  if(alreadyAdded(f)){toast('This API fixture is already added','warn');render();return;}
  closeModal('fixtureImportModal');
  openAddMatchModal();
  setVal('homeTeam',f.home.name);setVal('awayTeam',f.away.name);
  setVal('matchDate',(window.Clock&&Clock.toTehranInputValue)?Clock.toTehranInputValue(f.kickoff):'');
  setVal('matchCategory',f.competition);setVal('matchStatus','upcoming');
  setVal('providerFixtureId',f.providerFixtureId);setVal('providerName',f.provider);
  setVal('providerCompetitionCode',f.competitionCode);setVal('providerHomeTeamId',f.home.id);
  setVal('providerAwayTeamId',f.away.id);setVal('providerHomeLogo',f.home.logo);
  setVal('providerAwayLogo',f.away.logo);setVal('providerVenue',f.venue||'');
  setVal('providerOddsSource',f.oddsSource||'');
  var odds=f.odds||{};
  setVal('oddsHome',odds.home||'');setVal('oddsDraw',odds.draw||'');setVal('oddsAway',odds.away||'');
  setVal('oddsGoalLine',odds.goalLine||'2.5');setVal('oddsOver',odds.over||'');setVal('oddsUnder',odds.under||'');
  setVal('oddsBttsYes',odds.bttsYes||'');setVal('oddsBttsNo',odds.bttsNo||'');
  var note=document.getElementById('fixtureImportNote');
  if(note){note.style.display='block';note.textContent='⇩ Imported from '+(f.provider||'API')+' · '+f.competition
    +(f.venue?' · '+f.venue:'')+(f.odds?' · Odds prefilled from '+(f.oddsSource||'provider')+' — check before saving':' · Enter odds manually');}
  toggleScoreFields();
  toast('Fixture imported — enter odds and save ✓','success');
}
function providerParts(m){
  var parts=String(m.providerFixtureId||'').split(':');
  return {provider:m.provider||parts[0]||'espn',competition:m.providerCompetitionCode||parts[1]||'',fixtureId:parts.slice(2).join(':')};
}
function checkResult(matchId){
  var m=(db.matches||[]).find(function(x){return x.id===matchId;});if(!m)return;
  var slot=document.getElementById('providerResult-'+matchId);
  var p=providerParts(m);
  if(slot)slot.innerHTML='<div class="provider-result">⏳ Checking provider result…</div>';
  api('/api/team-lab/fixtures/result?provider='+encodeURIComponent(p.provider)
    +'&competition='+encodeURIComponent(p.competition)+'&fixtureId='+encodeURIComponent(p.fixtureId))
    .then(function(f){
      state.results[matchId]=f;
      if(!slot)return;
      if(f.status==='finished'&&f.score){
        slot.innerHTML='<div class="provider-result"><strong>Provider result: '+esc(f.score.home)+' – '+esc(f.score.away)+'</strong>'
          +'<span>Bets are not settled automatically.</span>'
          +'<button class="btn btn-primary btn-sm" onclick="FixtureImport.applyResult(\''+esc(matchId)+'\')">Apply result</button></div>';
      }else{
        slot.innerHTML='<div class="provider-result"><strong>'+esc(f.statusLabel||f.status)+'</strong>'
          +(f.score?'<span>Current score '+esc(f.score.home)+' – '+esc(f.score.away)+'</span>':'<span>No final result yet.</span>')+'</div>';
      }
    }).catch(function(e){
      if(slot)slot.innerHTML='<div class="provider-result">⚠️ Result check failed: '+esc(e.message)+'</div>';
    });
}
function applyResult(matchId){
  var m=(db.matches||[]).find(function(x){return x.id===matchId;});
  var f=state.results[matchId];
  if(!m||!f||f.status!=='finished'||!f.score)return;
  m.status='finished';m.homeScore=f.score.home;m.awayScore=f.score.away;
  m.providerResultCheckedAt=new Date().toISOString();
  save();renderPage(getCurrentPage());
  toast('Result applied — bets not settled automatically','success');
}
window.FixtureImport={open:open,load:load,search:search,select:select,checkResult:checkResult,applyResult:applyResult};
})();
