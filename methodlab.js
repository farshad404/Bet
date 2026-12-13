/* KDB Method Lab — test betting methods with separate bankrolls.
   Data: db.methods[] + bet fields {methodId,paper,modelProb,note,closingOdds}.
   Stats use settled bets only for ROI (pending stakes excluded). */
(function(){
'use strict';
var filters={method:'',market:'',league:'',oddsMin:'',oddsMax:'',from:'',to:'',mode:'all'};
var chart=null;
function esc(s){return typeof escHtml==='function'?escHtml(String(s==null?'':s)):String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;');}
function money(v){return (v<0?'-$':'+$')+Math.abs(v).toFixed(2);}
function methods(){if(!Array.isArray(db.methods))db.methods=[];return db.methods;}
function getMethod(id){return methods().find(function(m){return m.id===id;})||null;}
function activeMethod(){return getMethod(db.activeMethodId)||methods()[0]||null;}
function allBets(){
  var rows=[];
  Object.keys(db.bets||{}).forEach(function(mid){
    var match=(db.matches||[]).find(function(m){return m.id===mid;})||{};
    Object.keys(db.bets[mid]||{}).forEach(function(uid){
      (db.bets[mid][uid]||[]).forEach(function(b){
        rows.push(Object.assign({},b,{matchId:mid,userId:uid,league:match.category||'',
          matchName:(match.homeTeam&&match.awayTeam)?match.homeTeam+' vs '+match.awayTeam:'Unknown Match',
          matchDate:match.date||b.placedAt||''}));
      });
    });
  });
  return rows.sort(function(a,b){return new Date(a.placedAt||a.matchDate||0)-new Date(b.placedAt||b.matchDate||0);});
}
function settled(bets){return bets.filter(function(b){return b.status==='won'||b.status==='lost';});}
function computeStats(bets,method){
  var s=settled(bets),won=s.filter(function(b){return b.status==='won';}).length;
  var staked=s.reduce(function(a,b){return a+(+b.stake||0);},0);
  var profit=s.reduce(function(a,b){return a+(+b.profit||0);},0);
  var units=s.reduce(function(a,b){return a+((+b.profit||0)/((+b.stake)||1));},0);
  var avgOdds=s.length?s.reduce(function(a,b){return a+(+b.odds||0);},0)/s.length:0;
  var peak=0,run=0,maxDD=0,streak=0,maxStreak=0,series=[];
  var start=method?(+method.bankroll||0):0;run=start;peak=start;
  s.forEach(function(b){
    run+=(+b.profit||0);series.push(run);
    if(run>peak)peak=run;maxDD=Math.max(maxDD,peak-run);
    if(b.status==='lost'){streak++;maxStreak=Math.max(maxStreak,streak);}else streak=0;
  });
  return {sample:s.length,total:bets.length,pending:bets.filter(function(b){return b.status==='pending';}).length,
    won:won,lost:s.length-won,winRate:s.length?won/s.length*100:0,avgOdds:avgOdds,
    breakeven:avgOdds>0?100/avgOdds:0,staked:staked,profit:profit,units:units,
    roi:staked>0?profit/staked*100:0,maxDrawdown:maxDD,losingStreak:maxStreak,
    bankrollNow:start+profit,series:series,sufficient:s.length>=30};
}
function methodBets(id){return allBets().filter(function(b){return (b.methodId||'')===id;});}
function suggestedStake(method,odds,modelProb){
  if(!method)return '';
  var st=computeStats(methodBets(method.id),method);
  var bank=Math.max(0,st.bankrollNow);
  var v=+method.stakeValue||0,out=0;
  if(method.strategy==='percent')out=bank*v/100;
  else if(method.strategy==='kelly'){
    var p=(+modelProb||0)/100,o=+odds||0;
    if(p>0&&o>1){var f=(p*(o-1)-(1-p))/(o-1);out=bank*Math.max(0,f)*(v>0?v:0.25);}
    else out=bank*0.01;
  }else out=v;
  return out>0?out.toFixed(2):'';
}
function applyFilters(bets){
  return bets.filter(function(b){
    if(filters.method==='__none'&&b.methodId)return false;
    if(filters.method&&filters.method!=='__none'&&b.methodId!==filters.method)return false;
    if(filters.market&&b.market!==filters.market)return false;
    if(filters.league&&(b.league||'')!==filters.league)return false;
    if(filters.oddsMin&&(+b.odds)<+filters.oddsMin)return false;
    if(filters.oddsMax&&(+b.odds)>+filters.oddsMax)return false;
    var d=String(b.matchDate||b.placedAt||'').slice(0,10);
    if(filters.from&&d<filters.from)return false;
    if(filters.to&&d>filters.to)return false;
    if(filters.mode==='paper'&&!b.paper)return false;
    if(filters.mode==='real'&&b.paper)return false;
    return true;
  });
}
function slotFields(uid,idx,sl){
  var ms=methods(),sel=sl.methodId||(activeMethod()?activeMethod().id:'');
  var opts='<option value="">Untagged</option>'+ms.map(function(m){
    return '<option value="'+esc(m.id)+'"'+(m.id===sel?' selected':'')+'>'+esc(m.name)+'</option>';}).join('');
  return '<div class="ml-slot-fields">'
    +'<div class="form-group"><label class="form-label">🧪 Method</label>'
    +'<select class="form-control" id="mlMethod_'+uid+'_'+idx+'" onchange="MethodLab.slotSet(\''+uid+'\','+idx+',\'methodId\',this.value)">'+opts+'</select></div>'
    +'<div class="form-group"><label class="form-label">Mode</label>'
    +'<select class="form-control" id="mlPaper_'+uid+'_'+idx+'" onchange="MethodLab.slotSet(\''+uid+'\','+idx+',\'paper\',this.value===\'paper\')">'
    +'<option value="real"'+(!sl.paper?' selected':'')+'>Real</option><option value="paper"'+(sl.paper?' selected':'')+'>Paper</option></select></div>'
    +'<div class="form-group"><label class="form-label">Model prob %</label>'
    +'<input type="number" min="1" max="99" step="0.1" class="form-control" id="mlProb_'+uid+'_'+idx+'" value="'+esc(sl.modelProb||'')+'" placeholder="e.g. 55" oninput="MethodLab.slotSet(\''+uid+'\','+idx+',\'modelProb\',this.value)"></div>'
    +'<div class="form-group"><label class="form-label">Closing odds</label>'
    +'<input type="number" min="1.01" step="0.01" class="form-control" id="mlClose_'+uid+'_'+idx+'" value="'+esc(sl.closingOdds||'')+'" placeholder="optional" oninput="MethodLab.slotSet(\''+uid+'\','+idx+',\'closingOdds\',this.value)"></div>'
    +'<div class="form-group ml-note"><label class="form-label">Note / reason</label>'
    +'<input type="text" class="form-control" id="mlNote_'+uid+'_'+idx+'" value="'+esc(sl.note||'')+'" placeholder="Why this bet?" oninput="MethodLab.slotSet(\''+uid+'\','+idx+',\'note\',this.value)"></div>'
    +'</div>';
}
function slotSet(uid,idx,key,val){
  if(typeof _mbState==='undefined'||!_mbState[uid]||!_mbState[uid][idx])return;
  _mbState[uid][idx][key]=val;
  if(key==='methodId'){
    db.activeMethodId=val||null;save();
    var sl=_mbState[uid][idx],m=getMethod(val);
    if(m&&!parseFloat(sl.stake)){
      var sug=suggestedStake(m,0,sl.modelProb);
      if(sug){sl.stake=sug;var el=document.getElementById('mbStake_'+uid+'_'+idx);if(el){el.value=sug;if(typeof _mbOnStake==='function')_mbOnStake(uid,idx);}}
    }
  }
}
function openMethodModal(id){
  var m=id?getMethod(id):null;
  document.getElementById('methodModalTitle').textContent=m?'EDIT METHOD':'NEW METHOD';
  document.getElementById('mlId').value=m?m.id:'';
  document.getElementById('mlName').value=m?m.name:'';
  document.getElementById('mlColor').value=m?(m.color||'#ffd700'):'#ffd700';
  document.getElementById('mlMarket').value=m?(m.market||'all'):'all';
  document.getElementById('mlRule').value=m?(m.rule||''):'';
  document.getElementById('mlOddsMin').value=m&&m.oddsMin?m.oddsMin:'';
  document.getElementById('mlOddsMax').value=m&&m.oddsMax?m.oddsMax:'';
  document.getElementById('mlLeague').value=m?(m.league||''):'';
  document.getElementById('mlBankroll').value=m?m.bankroll:100;
  document.getElementById('mlStrategy').value=m?(m.strategy||'flat'):'flat';
  document.getElementById('mlStakeValue').value=m?m.stakeValue:5;
  openModal('methodModal');
}
function saveMethod(){
  var name=document.getElementById('mlName').value.trim();
  if(!name){toast('Give the method a name','warn');return;}
  var id=document.getElementById('mlId').value;
  var data={name:name,color:document.getElementById('mlColor').value,
    market:document.getElementById('mlMarket').value,rule:document.getElementById('mlRule').value.trim(),
    oddsMin:parseFloat(document.getElementById('mlOddsMin').value)||null,
    oddsMax:parseFloat(document.getElementById('mlOddsMax').value)||null,
    league:document.getElementById('mlLeague').value.trim(),
    bankroll:parseFloat(document.getElementById('mlBankroll').value)||0,
    strategy:document.getElementById('mlStrategy').value,
    stakeValue:parseFloat(document.getElementById('mlStakeValue').value)||0};
  if(id){Object.assign(getMethod(id),data);}
  else{data.id='method_'+Date.now();methods().push(data);db.activeMethodId=data.id;}
  save();closeModal('methodModal');renderMethodLab();toast('Method saved ✓','success');
}
function deleteMethod(id){
  var m=getMethod(id);if(!m)return;
  confirm2('🗑️','Delete Method','Delete "'+m.name+'"? Its bets stay and become Untagged.',function(){
    db.methods=methods().filter(function(x){return x.id!==id;});
    if(db.activeMethodId===id)db.activeMethodId=db.methods.length?db.methods[0].id:null;
    save();renderMethodLab();
  });
}
function setActive(id){db.activeMethodId=id;save();renderMethodLab();}
function setFilter(key,val){filters[key]=val;renderMethodLab();}
function renderMethodLab(){
  var root=document.getElementById('methodLabRoot');if(!root)return;
  var bets=applyFilters(allBets());
  var leagues=[...new Set(allBets().map(function(b){return b.league;}).filter(Boolean))];
  var rows=methods().map(function(m){
    return {method:m,stats:computeStats(bets.filter(function(b){return b.methodId===m.id;}),m)};
  });
  var untagged=bets.filter(function(b){return !b.methodId;});
  if(untagged.length)rows.push({method:{id:'',name:'Untagged',color:'#888',bankroll:0},stats:computeStats(untagged,null)});
  var fHtml='<div class="ml-filters">'
    +'<select class="form-control" onchange="MethodLab.setFilter(\'method\',this.value)"><option value="">All methods</option><option value="__none"'+(filters.method==='__none'?' selected':'')+'>Untagged</option>'
    +methods().map(function(m){return '<option value="'+esc(m.id)+'"'+(filters.method===m.id?' selected':'')+'>'+esc(m.name)+'</option>';}).join('')+'</select>'
    +'<select class="form-control" onchange="MethodLab.setFilter(\'market\',this.value)"><option value="">All markets</option>'
    +['result','btts','goals','exact'].map(function(k){return '<option value="'+k+'"'+(filters.market===k?' selected':'')+'>'+marketLabel(k)+'</option>';}).join('')+'</select>'
    +'<select class="form-control" onchange="MethodLab.setFilter(\'league\',this.value)"><option value="">All leagues</option>'
    +leagues.map(function(l){return '<option'+(filters.league===l?' selected':'')+'>'+esc(l)+'</option>';}).join('')+'</select>'
    +'<input class="form-control" type="number" step="0.01" placeholder="Odds min" value="'+esc(filters.oddsMin)+'" onchange="MethodLab.setFilter(\'oddsMin\',this.value)">'
    +'<input class="form-control" type="number" step="0.01" placeholder="Odds max" value="'+esc(filters.oddsMax)+'" onchange="MethodLab.setFilter(\'oddsMax\',this.value)">'
    +'<input class="form-control" type="date" value="'+esc(filters.from)+'" onchange="MethodLab.setFilter(\'from\',this.value)">'
    +'<input class="form-control" type="date" value="'+esc(filters.to)+'" onchange="MethodLab.setFilter(\'to\',this.value)">'
    +'<select class="form-control" onchange="MethodLab.setFilter(\'mode\',this.value)">'
    +['all','real','paper'].map(function(k){return '<option value="'+k+'"'+(filters.mode===k?' selected':'')+'>'+(k==='all'?'Paper + Real':k)+'</option>';}).join('')+'</select></div>';
  var cards=methods().map(function(m){
    var st=computeStats(methodBets(m.id),m);
    return '<div class="card ml-card" style="border-top:4px solid '+esc(m.color||'#ffd700')+'">'
      +'<div class="ml-card-head"><strong>'+esc(m.name)+'</strong>'+(db.activeMethodId===m.id?'<span class="stat-chip chip-green">ACTIVE</span>':'')+'</div>'
      +'<div class="text-secondary">'+esc(m.market==='all'?'All markets':marketLabel(m.market))+(m.league?' · '+esc(m.league):'')+(m.oddsMin||m.oddsMax?' · odds '+(m.oddsMin||'—')+'–'+(m.oddsMax||'—'):'')+'</div>'
      +(m.rule?'<div class="ml-rule">'+esc(m.rule)+'</div>':'')
      +'<div class="ml-bank">Bankroll <strong>$'+st.bankrollNow.toFixed(2)+'</strong> <span class="'+(st.profit>=0?'text-win':'text-loss')+'">'+money(st.profit)+'</span></div>'
      +'<div class="text-secondary">'+esc(m.strategy)+' stake '+esc(m.stakeValue)+(m.strategy==='percent'?'%':'')+' · '+st.sample+' settled'+(st.sufficient?'':' · ⚠️ sample < 30')+'</div>'
      +'<div class="ml-actions"><button class="btn btn-sm btn-secondary" onclick="MethodLab.setActive(\''+m.id+'\')">Set active</button>'
      +'<button class="btn btn-sm btn-secondary" onclick="MethodLab.openMethodModal(\''+m.id+'\')">✏️ Edit</button>'
      +'<button class="btn btn-sm btn-danger" onclick="MethodLab.deleteMethod(\''+m.id+'\')">🗑️</button></div></div>';
  }).join('');
  var table=rows.length?'<div class="table-wrap ml-table-wrap"><table class="hist-table ml-table"><thead><tr>'
    +'<th>Method</th><th>Sample</th><th>Win%</th><th>Avg odds</th><th>Breakeven</th><th>ROI</th><th>Units</th><th>Profit</th><th>Drawdown</th><th>Losing streak</th><th>Bankroll</th></tr></thead><tbody>'
    +rows.map(function(r){var s=r.stats;return '<tr><td><span class="ml-dot" style="background:'+esc(r.method.color||'#888')+'"></span><strong>'+esc(r.method.name)+'</strong>'+(s.sufficient?'':' <span title="Less than 30 settled bets">⚠️</span>')+'</td>'
      +'<td>'+s.sample+(s.pending?' (+'+s.pending+' pend)':'')+'</td><td>'+s.winRate.toFixed(1)+'%</td><td>'+(s.avgOdds?s.avgOdds.toFixed(2):'—')+'</td>'
      +'<td>'+(s.breakeven?s.breakeven.toFixed(1)+'%':'—')+'</td><td class="'+(s.roi>=0?'text-win':'text-loss')+'">'+s.roi.toFixed(1)+'%</td>'
      +'<td class="'+(s.units>=0?'text-win':'text-loss')+'">'+(s.units>=0?'+':'')+s.units.toFixed(2)+'u</td>'
      +'<td class="'+(s.profit>=0?'text-win':'text-loss')+'">'+money(s.profit)+'</td><td>-$'+s.maxDrawdown.toFixed(2)+'</td>'
      +'<td>'+s.losingStreak+'</td><td>$'+s.bankrollNow.toFixed(2)+'</td></tr>';}).join('')
    +'</tbody></table></div>'
    :'<div class="empty-state"><div class="es-icon">🧪</div><div class="es-title">No methods yet</div><div class="es-msg">Create a method, then tag bets with it when placing them.</div></div>';
  root.innerHTML='<div class="flex flex-between mb-16 flex-wrap gap-12"><div class="text-secondary">Tag every bet with a method. ROI counts settled bets only.</div>'
    +'<button class="btn btn-primary quick-add-btn" onclick="MethodLab.openMethodModal()">▶ + New Method</button></div>'
    +(cards?'<div class="ml-cards mb-24">'+cards+'</div>':'')+fHtml
    +'<div class="section-title mb-16"><span class="icon">📊</span> Method Comparison</div>'+table
    +'<div class="card mt-24"><div class="chart-section-hd">🏦 Bankroll Growth</div><div class="chart-wrap chart-tall"><canvas id="mlChart"></canvas></div></div>';
  buildChart(rows);
}
function buildChart(rows){
  var el=document.getElementById('mlChart');if(!el||typeof ensureChartJs!=='function')return;
  ensureChartJs().then(function(){
    if(chart){chart.destroy();chart=null;}
    var maxLen=Math.max.apply(null,[1].concat(rows.map(function(r){return r.stats.series.length;})));
    chart=new Chart(el,{type:'line',data:{labels:Array.from({length:maxLen},function(_,i){return i+1;}),
      datasets:rows.filter(function(r){return r.stats.series.length;}).map(function(r){
        return {label:r.method.name,data:[(+r.method.bankroll||0)].concat(r.stats.series),
          borderColor:r.method.color||'#ffd400',backgroundColor:'transparent',tension:.25,pointRadius:2};
      })},options:{responsive:true,maintainAspectRatio:false,
        plugins:{legend:{labels:{color:'#eaf2ff',font:{family:"'Barlow Condensed',sans-serif",size:14,weight:'600'}}}},
        scales:{x:{grid:{color:'rgba(127,178,255,.18)'},ticks:{color:'#a9c6f5'},title:{display:true,text:'Settled bets',color:'#a9c6f5'}},
                y:{grid:{color:'rgba(127,178,255,.18)'},ticks:{color:'#a9c6f5'},title:{display:true,text:'Bankroll $',color:'#a9c6f5'}}}}});
  }).catch(function(){});
}
window.MethodLab={render:renderMethodLab,openMethodModal:openMethodModal,saveMethod:saveMethod,
  deleteMethod:deleteMethod,setActive:setActive,setFilter:setFilter,slotFields:slotFields,slotSet:slotSet,
  computeStats:computeStats,suggestedStake:suggestedStake,allBets:allBets};
window.renderMethodLab=renderMethodLab;
})();
