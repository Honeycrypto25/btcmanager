// Generated from Documents/mineri-solo.html. window.mountMining(root) draws the dashboard into root and returns a cleanup function.
window.mountMining=function(root,opts){
const API=opts&&opts.api;let serverOk=false;const PEND=[];
const _ints=[];const _offs=[];const setInterval=function(f,t){const i=window.setInterval(f,t);_ints.push(i);return i};
const KEY='mineri-solo-v1',HK='mineri-solo-hist-v1';
// All ckpool solo servers feed one pool: stats for an address live at solo.ckpool.org/users/ADDR whichever server the miner uses.
function CK(h){return {label:h,ck:1,api:a=>'https://solo.ckpool.org/users/'+a,api2:a=>'https://raw.stats.ckpool.org/users/'+a,page:a=>'https://solo.ckpool.org/users/'+a}}
function MS(h){return {label:h,ms:1,api:a=>'https://solo.mineshop.eu/api/miner.php?wallet='+a,page:a=>'https://solo.mineshop.eu/miner/?wallet='+a}}
const POOLS={
  ck:CK('solo.ckpool.org'),de:CK('desolo.ckpool.org'),fr:CK('frsolo.ckpool.org'),eu:CK('eusolo.ckpool.org'),st:CK('stratum.ckpool.org'),
  pp:{label:'public-pool.io',api:a=>'https://public-pool.io:40557/api/client/'+a,page:a=>'https://web.public-pool.io/#/app/'+a},
  // AtlasPool: the API its own dashboard uses (not documented by the pool, so it may change).
  at:{label:'solo.atlaspool.io',at:1,api:a=>'https://w9hv08n3kh.execute-api.us-east-1.amazonaws.com/prod/api/v2/dashboard/'+a,page:a=>'https://atlaspool.io/dashboard.html?wallet='+a},
  // Mineshop: both servers belong to one pool with one stats page per address, in the same JSON format as ckpool.
  ms:MS('solo.mineshop.eu'),md:MS('stratum-de.solo.mineshop.eu')
};
// Servers of the same pool share the stats of an address, so an address is tracked once per family.
const FAM=p=>POOLS[p].ck?'ck':POOLS[p].ms?'ms':p;
const $=id=>root.querySelector('#'+id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let list=[],data={},hist={},netDiff=null,diffLive=false,sel=null,found={};
function load(){try{list=JSON.parse(localStorage.getItem(KEY)||'[]')}catch(e){list=[]}list=list.filter(e=>e&&POOLS[e.pool]);try{hist=JSON.parse(localStorage.getItem(HK)||'{}')}catch(e){hist={}}}
function save(){try{localStorage.setItem(KEY,JSON.stringify(list))}catch(e){}syncMiners()}
function loadF(){try{found=JSON.parse(localStorage.getItem('mineri-solo-found-v1')||'{}')}catch(e){found={}}}
// Miners added by default the first time this browser opens the page (a deleted one is not added back).
const SEED=[{addr:'bc1qp7t24e3l04haxerqzlmngqy53ja6jdt2mr5c0q',pool:'de',name:'Bitaxe 602'}];
function seedMiners(){let done=[];try{done=JSON.parse(localStorage.getItem('mineri-solo-seeded-v1')||'[]')}catch(e){}
  let ch=false;SEED.forEach(s=>{if(done.includes(s.addr))return;done.push(s.addr);ch=true;if(!list.some(e=>e.addr===s.addr))list.push({addr:s.addr,pool:s.pool,name:s.name})});
  if(ch){save();try{localStorage.setItem('mineri-solo-seeded-v1',JSON.stringify(done))}catch(e){}}}
function saveF(){try{localStorage.setItem('mineri-solo-found-v1',JSON.stringify(found))}catch(e){}}
function checkFound(){
  if(!diffLive||!netDiff)return;
  list.forEach(e=>{const k=e.pool+':'+e.addr,s=data[k];
    if(s&&s.state==='ok'&&Number(s.d.bestever)>=netDiff&&!found[k]){
      found[k]={at:NOW(),share:Number(s.d.bestever),diff:netDiff};saveF();
      try{if('Notification' in window&&Notification.permission==='granted')new Notification('Block found!',{body:(e.name||e.addr)+' hit a share above network difficulty.'})}catch(x){}
    }});
}
let srvBlocks=[],seenB={};
try{seenB=JSON.parse(localStorage.getItem('mineri-solo-blocks-seen-v1')||'{}')}catch(e){}
async function loadBlocks(){if(!API)return;try{const r=await fetch(API+'/blocks',{cache:'no-store'});if(!r.ok)return;srvBlocks=(await r.json()).blocks||[];foundBanner()}catch(e){}}
function foundBanner(){
  const b=$('found'),ks=Object.keys(found).filter(k=>!found[k].hidden&&list.some(e=>e.pool+':'+e.addr===k)),sb=srvBlocks.filter(x=>!seenB[x.txid]);
  if(!ks.length&&!sb.length){b.className='';b.innerHTML='';return}
  b.className='open';
  b.innerHTML=sb.map(x=>`<div>🎉 Block found! ${esc(x.name||x.address)}<small>Block ${esc(x.height??'–')} · reward ${x.rewardSats!=null?esc((x.rewardSats/1e8).toFixed(4)):'–'} BTC${x.blockTime?' · '+esc(fmtTime(x.blockTime)):''}. <a href="https://mempool.space/tx/${esc(x.txid)}" target="_blank" rel="noopener">View the transaction</a>. The reward can be spent after 100 confirmations.</small></div>`).join('')+ks.map(k=>{const e=list.find(x=>x.pool+':'+x.addr===k),f=found[k];return `<div>🎉 Block found! ${esc(e.name||e.addr)}<small>Best share ${esc(fmtDiff(f.share))} reached network difficulty ${esc(fmtDiff(f.diff))} (${esc(fmtTime(f.at))}). Check the payout on <a href="https://mempool.space/address/${esc(e.addr)}" target="_blank" rel="noopener">mempool.space</a>.</small></div>`}).join('')+'<button type="button" id="fx">Dismiss</button>';
}
function saveH(){try{let o=hist;if(API&&serverOk){const c=NOW()-7*864e5;o={};Object.keys(hist).forEach(k=>{o[k]=hist[k].filter(p=>p[0]>=c)})}localStorage.setItem(HK,JSON.stringify(o))}catch(e){}}
const ADDR=/^(bc1[ac-hj-np-z02-9]{11,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/i;
const NOW=()=>Date.now();

function parseHR(v){if(v==null)return null;if(typeof v==='number')return v;const m=String(v).trim().match(/^([\d.]+)\s*([KMGTPE]?)/i);if(!m)return null;const u={'':1,K:1e3,M:1e6,G:1e9,T:1e12,P:1e15,E:1e18}[m[2].toUpperCase()];return parseFloat(m[1])*u}
function fmtHR(h){if(h==null||isNaN(h))return '–';const u=['H/s','kH/s','MH/s','GH/s','TH/s','PH/s','EH/s'];let i=0;while(h>=1000&&i<u.length-1){h/=1000;i++}return h.toFixed(h<10?2:1)+' '+u[i]}
function fmtDiff(d){d=Number(d);if(!d||isNaN(d))return '–';const u=['','K','M','G','T','P'];let i=0;while(d>=1000&&i<u.length-1){d/=1000;i++}return d.toFixed(d<10?2:1)+u[i]}
function ago(ms){if(!ms)return '–';const s=Math.max(0,(NOW()-ms)/1000);if(s<60)return Math.round(s)+' s ago';if(s<3600)return Math.round(s/60)+' min ago';if(s<86400)return Math.round(s/3600)+' h ago';return Math.round(s/86400)+' days ago'}
function fmtTime(t){return new Date(t).toLocaleString('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}
function odds(hr){ // expected blocks per day -> text
  const d=netDiff||1.4e14;if(!hr)return {p:'–',y:'–',one:'–'};
  const perDay=hr*86400/(d*4294967296);
  const years=1/(perDay*365.25);
  const pct=perDay*100,n=1/perDay;
  const p=pct.toFixed(Math.min(10,Math.max(2,1-Math.floor(Math.log10(pct)))))+' %';
  const one=n>=1e9?(n/1e9).toFixed(1)+'B':n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e3?Math.round(n/1e3)+'K':Math.round(n).toLocaleString('en-GB');
  const y=years>=1e6?(years/1e6).toFixed(1)+'M years':years>=1000?Math.round(years).toLocaleString('en-GB')+' years':years.toFixed(1)+' years';
  return {p,y,one:'1 in '+one};
}
const CHANCE_TIP='The chance that a block found by your miners is yours on any given day. It is computed from your hashrate and the current network difficulty. "1 in N" means one chance in N per day.';
async function getDiff(){try{const r=await fetch(API?API+'/proxy?t=diff':'https://blockchain.info/q/getdifficulty',{cache:'no-store'});if(r.ok){const v=parseFloat(await r.text());if(v>0){netDiff=v;diffLive=true}}}catch(e){}}

function norm(pool,j){
  if(POOLS[pool]&&(POOLS[pool].ck||POOLS[pool].ms)){
    const w=(j.worker||[]).map(x=>({name:(x.workername||'').split('.').slice(1).join('.')||x.workername,hr:parseHR(x.hashrate5m??x.hashrate1m),last:x.lastshare?x.lastshare*1000:null}));
    return {hr:parseHR(j.hashrate5m??j.hashrate1m),hr1d:parseHR(j.hashrate1d),workers:j.workers??w.length,best:j.bestshare,bestever:j.bestever,last:j.lastshare?j.lastshare*1000:null,w};
  }
  if(POOLS[pool]&&POOLS[pool].at){
    const aw=(j.workers||[]).map(x=>({name:String(x.name||'').split('.').slice(1).join('.')||String(x.name||''),hr:Number(x.currentHashrate)||0,last:x.lastSeen?x.lastSeen*1000:null,h1d:Number(x.avgHashrate24h)||0,best:Number(x.bestShare&&x.bestShare.difficulty)||0}));
    const bestAll=Number(j.bestShare&&j.bestShare.difficulty)||aw.reduce((m,x)=>Math.max(m,x.best),0);
    return {hr:Number(j.currentHashrate)||aw.reduce((s,x)=>s+x.hr,0),hr1d:aw.reduce((s,x)=>s+x.h1d,0),workers:j.activeWorkers??aw.length,best:bestAll,bestever:bestAll,last:aw.reduce((m,x)=>Math.max(m,x.last||0),0)||null,w:aw.map(x=>({name:x.name,hr:x.hr,last:x.last}))};
  }
  const w=(j.workers||[]).map(x=>({name:x.name,hr:Number(x.hashRate),last:x.lastSeen?Date.parse(x.lastSeen):null}));
  const hr=w.reduce((s,x)=>s+(x.hr||0),0);const last=w.reduce((m,x)=>Math.max(m,x.last||0),0)||null;
  return {hr,hr1d:null,workers:j.workersCount??w.length,best:w.reduce((m,x)=>Math.max(m,Number((j.workers||[]).find(y=>y.name===x.name)?.bestDifficulty)||0),0),bestever:j.bestDifficulty,last,w};
}
function pushHist(k,v){const a=hist[k]=hist[k]||[];const t=NOW();if(a.length&&t-a[a.length-1][0]<60000)return;a.push([t,v||0]);if(API)PEND.push({k,t,v:v||0});const CAP=API?20000:600;if(a.length>CAP)a.splice(0,a.length-CAP)}
async function fetchOne(e){
  const k=e.pool+':'+e.addr;if(!data[k])data[k]={state:'loading'};render();
  try{
    const ctl=new AbortController();const t=setTimeout(()=>ctl.abort(),15000);
    let r;
    if(API){r=await fetch(API+'/proxy?t=stats&pool='+FAM(e.pool)+'&addr='+encodeURIComponent(e.addr),{signal:ctl.signal,cache:'no-store'})}
    else{try{r=await fetch(POOLS[e.pool].api(e.addr),{signal:ctl.signal,cache:'no-store'})}catch(x){if(!POOLS[e.pool].api2)throw x;r=await fetch(POOLS[e.pool].api2(e.addr),{signal:ctl.signal,cache:'no-store'})}}clearTimeout(t);
    if(!r.ok){data[k]={state:r.status===404?'none':'err',why:'Pool replied '+r.status};}
    else{const d=norm(e.pool,await r.json());
      // The best share is a record per miner: a new pool starts counting from zero, so keep the highest value seen on any pool.
      const b=Number(d.bestever)||0;if(b>(e.rec||0)){e.rec=b;save()}else if((e.rec||0)>b)d.bestever=e.rec;
      data[k]={state:'ok',d,at:NOW()};pushHist(k,d.hr);}
  }catch(err){data[k]={state:'blocked'}}
  totalHist();saveH();render();scheduleFlush();
}
function totalHist(){
  const oks=list.map(e=>data[e.pool+':'+e.addr]).filter(s=>s&&s.state==='ok');
  if(oks.length)pushHist('total',oks.reduce((a,s)=>a+(s.d.hr||0),0));
}
function refresh(){getDiff().then(render);list.forEach(fetchOne)}

function spark(a){
  if(!a||a.length<2)return '<div class="note">The chart appears after a few refreshes.</div>';
  const W=300,H=56,max=Math.max(...a.map(x=>x[1]))||1,t0=a[0][0],t1=a[a.length-1][0]||t0+1;
  const X=t=>(t-t0)/(t1-t0||1)*(W-6)+3,Y=v=>H-4-(v/max)*(H-12);
  const pts=a.map(x=>X(x[0]).toFixed(1)+','+Y(x[1]).toFixed(1));
  const last=a[a.length-1];
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Recent hashrate, latest ${esc(fmtHR(last[1]))}"><polygon points="3,${H-2} ${pts.join(' ')} ${W-3},${H-2}" fill="var(--acc2)" opacity=".15"/><polyline points="${pts.join(' ')}" fill="none" stroke="var(--acc2)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(last[0]).toFixed(1)}" cy="${Y(last[1]).toFixed(1)}" r="4" fill="var(--acc2)" stroke="var(--card)" stroke-width="2"/></svg>`;
}
// ---- hashrate charts with a period filter (24 h ... All, or a custom period) ----
const RANGES=[['24 h',864e5],['7 days',6048e5],['1 month',2592e6],['3 months',7776e6],['1 year',31536e6],['All',0],['Custom',-1]];
const CUSTOM=RANGES.length-1,RK='mineri-solo-range-v1';
const RS={tot:{i:0,from:null,to:null},det:{i:0,from:null,to:null}};
try{const q=JSON.parse(localStorage.getItem(RK)||'{}');['tot','det'].forEach(k=>{if(Number.isInteger(q[k])&&q[k]>=0&&q[k]<CUSTOM)RS[k].i=q[k]})}catch(e){}
function saveR(){try{localStorage.setItem(RK,JSON.stringify({tot:RS.tot.i<CUSTOM?RS.tot.i:0,det:RS.det.i<CUSTOM?RS.det.i:0}))}catch(e){}}
const pad2=n=>String(n).padStart(2,'0');
const toLocal=ms=>{const d=new Date(ms);return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate())+'T'+pad2(d.getHours())+':'+pad2(d.getMinutes())};
function inRange(a,st){const r=RANGES[st.i][1];
  if(r===-1){const f=st.from==null?-Infinity:st.from,t=st.to==null?Infinity:st.to;return a.filter(x=>x[0]>=f&&x[0]<=t)}
  return r?a.filter(x=>x[0]>=NOW()-r):a}
function mountRange(box,st,onChange){
  box.innerHTML='<div class="rng" role="group" aria-label="Period">'+RANGES.map((r,i)=>'<button type="button" data-r="'+i+'">'+r[0]+'</button>').join('')+'</div><div class="cust" hidden><label>From <input type="datetime-local" data-f="from"></label><label>To <input type="datetime-local" data-f="to"></label></div>';
  const cust=box.querySelector('.cust'),fi=box.querySelector('[data-f=from]'),ti=box.querySelector('[data-f=to]');
  const paint=()=>{box.querySelectorAll('[data-r]').forEach(b=>b.classList.toggle('act',+b.dataset.r===st.i));cust.hidden=st.i!==CUSTOM};
  box.addEventListener('click',ev=>{const b=ev.target.closest('[data-r]');if(!b)return;st.i=+b.dataset.r;
    if(st.i===CUSTOM){if(st.to==null)st.to=NOW();if(st.from==null)st.from=st.to-864e5;fi.value=toLocal(st.from);ti.value=toLocal(st.to)}
    paint();onChange()});
  box.addEventListener('change',ev=>{const f=ev.target.dataset&&ev.target.dataset.f;if(!f)return;let v=ev.target.value?new Date(ev.target.value).getTime():null;if(Number.isNaN(v))v=null;if(v!=null&&f==='to')v+=59999;st[f]=v;onChange()});
  paint();
}
function niceAxis(max){
  if(!(max>0))return{ticks:[0,1],top:1,fmt:v=>v+' H/s'};
  const U=['H/s','kH/s','MH/s','GH/s','TH/s','PH/s','EH/s'];let i=0,m=max;while(m>=1000&&i<U.length-1){m/=1000;i++}
  const raw=m/4,p=Math.pow(10,Math.floor(Math.log10(raw))),f=raw/p,step=(f<=1?1:f<=2?2:f<=2.5?2.5:f<=5?5:10)*p;
  const top=Math.ceil(m/step-1e-9)*step,k=Math.pow(1000,i),ticks=[];
  for(let v=0;v<=top+step*1e-6;v+=step)ticks.push(v*k);
  return{ticks,top:top*k,fmt:v=>(+(v/k).toFixed(2))+' '+U[i]};
}
function fmtAxisT(t,span){const d=new Date(t);
  if(span<=864e5*1.5)return d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
  if(span<=864e5*8)return d.toLocaleString('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});
  if(span<=864e5*400)return d.toLocaleDateString('en-GB',{day:'2-digit',month:'short'});
  return d.toLocaleDateString('en-GB',{month:'short',year:'numeric'});
}
function fmtTip(t,span){return new Date(t).toLocaleString('en-GB',span>864e5*300?{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}:{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}
function squash(a,n){ // average into at most n buckets, so a year of points stays light to draw
  if(a.length<=n)return a;const t0=a[0][0],w=(a[a.length-1][0]-t0)/n||1,out=[];let cur=-1,sv=0,c=0,ts=0;
  for(const p of a){const b=Math.min(n-1,Math.floor((p[0]-t0)/w));if(b!==cur){if(c)out.push([ts/c,sv/c]);cur=b;sv=0;c=0;ts=0}sv+=p[1];ts+=p[0];c++}
  if(c)out.push([ts/c,sv/c]);return out;
}
function drawChart(box,all,o){
  const a=squash(all,500);
  if(a.length<2){box.innerHTML='<div class="ph">'+o.empty+'</div>';return}
  const W=900,H=260,L=76,R=16,T=14,B=30,t0=a[0][0],t1=a[a.length-1][0],span=t1-t0,ax=niceAxis(Math.max(...a.map(x=>x[1])));
  const X=t=>L+(t-t0)/(span||1)*(W-L-R),Y=v=>T+(1-v/(ax.top||1))*(H-T-B);
  let g='';
  ax.ticks.forEach(v=>{const y=Y(v);g+=`<line x1="${L}" x2="${W-R}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--grid)"/><text x="${L-8}" y="${(y+4).toFixed(1)}" text-anchor="end" font-size="12" fill="var(--mut)" font-family="var(--mono)">${esc(ax.fmt(v))}</text>`});
  for(let i=0;i<=4;i++){const t=t0+span*i/4;g+=`<text x="${X(t).toFixed(1)}" y="${H-8}" text-anchor="${i===0?'start':i===4?'end':'middle'}" font-size="12" fill="var(--mut)">${esc(fmtAxisT(t,span))}</text>`}
  // a long hole between two points means nothing was recorded (page closed), so the line is broken there instead of drawn across it
  const dts=[];for(let i=1;i<a.length;i++)dts.push(a[i][0]-a[i-1][0]);
  const gap=Math.max(20*60e3,4*(median(dts)||0)),segs=[];let cur=[a[0]];
  for(let i=1;i<a.length;i++){if(a[i][0]-a[i-1][0]>gap){segs.push(cur);cur=[]}cur.push(a[i])}segs.push(cur);
  let shapes='';
  segs.forEach(sg=>{
    if(sg.length<2){shapes+=`<circle cx="${X(sg[0][0]).toFixed(1)}" cy="${Y(sg[0][1]).toFixed(1)}" r="3" fill="${o.col}"/>`;return}
    const pts=sg.map(p=>X(p[0]).toFixed(1)+','+Y(p[1]).toFixed(1)).join(' ');
    shapes+=`<polygon points="${X(sg[0][0]).toFixed(1)},${H-B} ${pts} ${X(sg[sg.length-1][0]).toFixed(1)},${H-B}" fill="${o.col}" opacity=".14"/><polyline points="${pts}" fill="none" stroke="${o.col}" stroke-width="2" stroke-linejoin="round"/>`});
  const l=a[a.length-1];
  box.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label)}, latest ${esc(fmtHR(l[1]))}">${g}${shapes}<line class="xh" y1="${T}" y2="${H-B}" stroke="var(--mut)" stroke-dasharray="3 3" style="display:none"/><circle class="dot" r="4" fill="${o.col}" stroke="var(--card)" stroke-width="2" style="display:none"/><circle cx="${X(l[0]).toFixed(1)}" cy="${Y(l[1]).toFixed(1)}" r="4.5" fill="${o.col}" stroke="var(--card)" stroke-width="2"/><rect class="hit" x="${L}" y="${T}" width="${W-L-R}" height="${H-T-B}" fill="transparent"/></svg><div class="tip"></div>`;
  const svg=box.querySelector('svg'),tip=box.querySelector('.tip'),xh=box.querySelector('.xh'),dot=box.querySelector('.dot'),hit=box.querySelector('.hit');
  hit.addEventListener('pointermove',ev=>{const r=svg.getBoundingClientRect(),px=(ev.clientX-r.left)/r.width*W;let b=a[0],bd=1e18;for(const p of a){const d=Math.abs(X(p[0])-px);if(d<bd){bd=d;b=p}}
    xh.setAttribute('x1',X(b[0]));xh.setAttribute('x2',X(b[0]));xh.style.display='';dot.setAttribute('cx',X(b[0]));dot.setAttribute('cy',Y(b[1]));dot.style.display='';
    tip.textContent=fmtTip(b[0],span)+' · '+fmtHR(b[1]);tip.style.display='block';
    // keep the tooltip inside the chart: clamp it sideways, and flip it below the point near the top
    const y=Y(b[1])/H*r.height,w=tip.offsetWidth,x=Math.min(Math.max(X(b[0])/W*r.width,w/2+4),r.width-w/2-4);
    tip.style.left=x+'px';tip.style.top=y+'px';tip.style.transform=y<46?'translate(-50%,16px)':'translate(-50%,-125%)'});
  hit.addEventListener('pointerleave',()=>{xh.style.display='none';dot.style.display='none';tip.style.display='none'});
}
function bigChart(){
  const full=hist.total||[],a=inRange(full,RS.tot);
  drawChart($('chart'),a,{col:'var(--acc)',label:'Total hashrate over time',empty:full.length<2?'The chart fills in as the page receives live data (one point every 2 minutes). Add a miner and keep the page open.':'No data in this period. History is recorded while this page is open; pick another period.'});
  if(a.length<2){$('chs').textContent='';return}
  const vals=a.map(x=>x[1]),avg=vals.reduce((s2,v)=>s2+v,0)/vals.length;
  $('chs').textContent=`avg ${fmtHR(avg)} · max ${fmtHR(Math.max(...vals))} · ${a.length} points`;
}
function detail(){
  const box=$('detail'),e=list.find(x=>x.pool+':'+x.addr===sel);
  if(!e){box.className='';box.innerHTML='';box.dataset.k='';return}
  const k=sel,s2=data[k],all=hist[k]||[],P=POOLS[e.pool];
  if(box.dataset.k!==k){ // build the panel once per miner, so the period inputs keep what you typed while data refreshes
    box.dataset.k=k;
    box.innerHTML='<div class="dh"><div><h2 id="dt"></h2><div class="addr" id="da"></div></div><button class="ghost" id="dx" type="button">Close</button></div><div class="rbar" id="drbar"></div><div id="dchart"></div><div class="dstats" id="dst"></div><div id="dlat"></div>';
    mountRange($('drbar'),RS.det,()=>{saveR();detail()});
  }
  box.className='open';
  $('dt').textContent=(e.name||'Miner')+' · history';$('da').textContent=P.label+' · '+e.addr;
  const a=inRange(all,RS.det);
  const vals=a.map(x=>x[1]),avg=vals.length?vals.reduce((p,v)=>p+v,0)/vals.length:0,mx=vals.length?Math.max(...vals):0,mn=vals.length?Math.min(...vals):0;
  const d=s2&&s2.state==='ok'?s2.d:null;
  drawChart($('dchart'),a,{col:'var(--acc2)',label:'Hashrate history',empty:all.length<2?'Not enough points yet. Keep the page open (one point every 2 minutes).':'No data in this period. Pick another period.'});
  $('dst').innerHTML=`<div><span>Average</span><b>${esc(fmtHR(avg))}</b></div><div><span>Max</span><b>${esc(fmtHR(mx))}</b></div><div><span>Min</span><b>${esc(fmtHR(mn))}</b></div><div><span>Points</span><b>${a.length}</b></div>${d?`<div><span>Best share</span><b>${esc(fmtDiff(d.bestever))}</b></div><div><span>Workers</span><b>${esc(d.workers??'–')}</b></div>`:''}`;
  latCompare();
}
// Latency of the pools the miners use, one line each on the same axes, for the period picked in the history panel.
const LH={},LCOL=['#6aa9ff','#52c98a','#b58cff','#ff7a9c','#4fd1c5'];
async function latPoints(P,days){const id=P.label+'|'+days,c=LH[id];if(c&&NOW()-c.at<600000)return c.a;
  try{const r=await fetch(API+'/pools/history?host='+encodeURIComponent(P.label)+'&port=3333&days='+days,{cache:'no-store'});if(!r.ok)throw 0;
    const a=(((await r.json()).points)||[]).map(p=>[p[0]*60000,p[1]]);LH[id]={at:NOW(),a};return a}catch(e){return c?c.a:null}}
function latCompare(){
  if(!API||!sel)return;
  const k=sel,st=RS.det,r=RANGES[st.i][1],days=r>0?Math.min(30,Math.ceil(r/864e5)):30,me=list.find(x=>x.pool+':'+x.addr===k);if(!me)return;
  const Ps=[...new Set(list.map(e=>POOLS[e.pool]))],cur=st.i;
  Promise.all(Ps.map(P=>latPoints(P,days))).then(res=>{
    const box=$('dlat');if(!box||sel!==k||st.i!==cur)return;
    const sig=[k,cur,st.from,st.to,...Ps.map((P,i)=>P.label+(res[i]?res[i].length+'@'+(res[i].length?res[i][res[i].length-1][0]:0):'x'))].join('|');if(box.dataset.sig===sig)return;box.dataset.sig=sig;
    drawLat(box,Ps.map((P,i)=>({host:P.label,me:P===POOLS[me.pool],col:LCOL[i%LCOL.length],err:!res[i],a:inRange(res[i]||[],st)})))});
}
function drawLat(box,S){
  const head='<div class="lh"><b>Pool latency</b><small>Hourly checks from the dashboard\u2019s server, not from your home network. Kept for 30 days.</small></div>';
  const leg='<div class="lleg">'+S.map(s=>{const o=s.a.filter(x=>x[1]!=null),f=s.a.length-o.length;
    return `<div class="${s.me?'me':''}"><i style="background:${s.col}"></i><span>${esc(s.host)}${s.me?' (this miner)':''}</span><b>${o.length?'avg '+Math.round(o.reduce((q,x)=>q+x[1],0)/o.length)+' ms':s.err?'could not load':'no checks yet'}</b>${o.length?`<small>${Math.min(...o.map(x=>x[1]))}–${Math.max(...o.map(x=>x[1]))} ms${f?` · ${f} without answer`:''}</small>`:''}</div>`}).join('')+'</div>';
  const all=S.flatMap(s=>s.a),okv=all.filter(x=>x[1]!=null);
  const t0=Math.min(...all.map(x=>x[0])),t1=Math.max(...all.map(x=>x[0]));
  if(!okv.length||t1===t0){box.innerHTML=head+leg+'<div class="ph">The chart appears after two hourly checks in this period.</div>';return}
  const W=900,H=220,L=76,R=16,T=14,B=30,mx=Math.max(...okv.map(x=>x[1])),raw=Math.max(mx,4)/4,p=Math.pow(10,Math.floor(Math.log10(raw))),q=raw/p,step=Math.max(1,(q<=1?1:q<=2?2:q<=5?5:10)*p),top=Math.ceil(mx*1.05/step)*step,span=t1-t0;
  const X=t=>L+(t-t0)/span*(W-L-R),Y=v=>T+(1-v/top)*(H-T-B);
  let g='';for(let v=0;v<=top+1e-6;v+=step)g+=`<line x1="${L}" x2="${W-R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--grid)"/><text x="${L-8}" y="${(Y(v)+4).toFixed(1)}" text-anchor="end" font-size="12" fill="var(--mut)" font-family="var(--mono)">${v} ms</text>`;
  for(let i=0;i<=4;i++){const t=t0+span*i/4;g+=`<text x="${X(t).toFixed(1)}" y="${H-8}" text-anchor="${i===0?'start':i===4?'end':'middle'}" font-size="12" fill="var(--mut)">${esc(fmtAxisT(t,span))}</text>`}
  // the line is broken where a check got no answer or checks are missing for more than 3 hours
  const lines=S.map(s=>{const segs=[];let c=[];s.a.forEach((x,i)=>{if(x[1]==null||(i&&x[0]-s.a[i-1][0]>108e5)){if(c.length)segs.push(c);c=[]}if(x[1]!=null)c.push(x)});if(c.length)segs.push(c);
    return segs.map(sg=>sg.length<2?`<circle cx="${X(sg[0][0]).toFixed(1)}" cy="${Y(sg[0][1]).toFixed(1)}" r="3.5" fill="${s.col}"/>`:`<polyline points="${sg.map(x=>X(x[0]).toFixed(1)+','+Y(x[1]).toFixed(1)).join(' ')}" fill="none" stroke="${s.col}" stroke-width="${s.me?2.6:1.8}" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}).join('');
  box.innerHTML=head+leg+`<div class="lbox"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Latency of your pools over time">${g}${lines}<line class="xh" y1="${T}" y2="${H-B}" stroke="var(--mut)" stroke-dasharray="3 3" style="display:none"/><rect class="hit" x="${L}" y="${T}" width="${W-L-R}" height="${H-T-B}" fill="transparent"/></svg><div class="tip"></div></div>`;
  const svg=box.querySelector('svg'),tip=box.querySelector('.tip'),xh=box.querySelector('.xh'),hit=box.querySelector('.hit'),near=(a,t)=>a.reduce((m,x)=>!m||Math.abs(x[0]-t)<Math.abs(m[0]-t)?x:m,null);
  hit.addEventListener('pointermove',ev=>{const rc=svg.getBoundingClientRect(),t=t0+((ev.clientX-rc.left)/rc.width*W-L)/(W-L-R)*span,b=near(all,t);
    xh.setAttribute('x1',X(b[0]));xh.setAttribute('x2',X(b[0]));xh.style.display='';
    tip.innerHTML=esc(fmtTip(b[0],span))+S.map(s=>{const n=near(s.a,b[0]);return n&&Math.abs(n[0]-b[0])<54e5?`<br><span style="color:${s.col}">●</span> ${esc(s.host)}: ${n[1]==null?'no answer':n[1]+' ms'}`:''}).join('');
    tip.style.display='block';const w=tip.offsetWidth;tip.style.left=Math.min(Math.max(X(b[0])/W*rc.width,w/2+4),rc.width-w/2-4)+'px';tip.style.top='4px';tip.style.transform='translate(-50%,0)'});
  hit.addEventListener('pointerleave',()=>{xh.style.display='none';tip.style.display='none'});
}
function trendPct(k,cur,ms){const a=hist[k]||[];if(!a.length||!(cur>=0))return null;const c=NOW()-ms,tol=Math.max(ms*.2,6e5),w=a.filter(p=>Math.abs(p[0]-c)<=tol);if(!w.length)return null;const ref=w.reduce((q,p)=>q+p[1],0)/w.length;if(!(ref>0))return null;return (cur-ref)/ref*100}
function chips(k,cur){
  const h=[['1 h',36e5],['24 h',864e5],['7 days',6048e5]].map(([l,ms])=>{const p=trendPct(k,cur,ms);if(p==null)return '';const m=Math.abs(p),up=p>=1,dn=p<=-1;
    return `<em class="tr ${up?'up':dn?'dn':'fl'}" title="Hashrate now compared with ${l} ago">${up?'▲':dn?'▼':'►'} ${m<10?m.toFixed(1):Math.round(m)}%<i>vs ${l}</i></em>`}).join('');
  return h?`<div class="trends">${h}</div>`:'';
}
function tiles(){
  const ok=list.map(e=>data[e.pool+':'+e.addr]).filter(s=>s&&s.state==='ok');
  const T=(l,v,s,hot,tt,html)=>`<div class="tile${hot?' hot':''}"${tt?` title="${esc(tt)}"`:''}><span>${l}</span><b>${esc(v)}</b>${s?`<small>${esc(s)}</small>`:''}${html||''}</div>`;
  if(!ok.length){$('tiles').innerHTML=T('Addresses tracked',list.length,'')+T('Online','–','')+T('Hashrate total','–','',1)+T('Best share','–','')+T('Chance of a block per day','–','',0,CHANCE_TIP)+T('Avg. time to block','–','');return}
  const tot=ok.reduce((a,s)=>a+(s.d.hr||0),0),on=ok.filter(s=>s.d.last&&NOW()-s.d.last<6e5).length;
  const best=ok.reduce((m,s)=>Math.max(m,Number(s.d.bestever)||0),0),wk=ok.reduce((a,s)=>a+(Number(s.d.workers)||0),0);
  const o=odds(tot),h=hist.total||[];
  const pk=h.length?Math.max(...h.map(x=>x[1])):null;
  $('tiles').innerHTML=T('Online',on+'/'+ok.length,list.length+' addresses, '+wk+' workers')+T('Hashrate total',fmtHR(tot),pk?'highest recorded '+fmtHR(pk):'',1,'',chips('total',tot))+T('Best share',fmtDiff(best),'all time')+T('Chance of a block per day',o.one,'= '+o.p+' per day · estimate',0,CHANCE_TIP)+T('Avg. time to block',o.y,diffLive?'live difficulty':'approximate difficulty');
}

// Latency of the miner's pool server, from the hourly server checks: average of the last 24 h, last value and a small chart.
function cardLat(P){
  if(!API)return '';
  const sp=SP[P.label+':3333'],tip='Round trip of a stratum request, measured once an hour from the dashboard\u2019s server, not from your home network.';
  if(!sp)return `<div class="clat" title="${tip}"><div><span>Pool latency</span><b>–</b></div><small>No checks yet. The first one comes with the next hourly test.</small></div>`;
  const a=sp.day||[],ok=a.filter(x=>x[1]!=null),fails=a.length-ok.length;
  let ch='<small>The chart appears after two checks.</small>';
  if(ok.length>1){
    const W=300,H=40,v=ok.map(x=>x[1]),mn=Math.min(...v),mx=Math.max(...v),rg=Math.max(mx-mn,4),t0=a[0][0],t1=a[a.length-1][0];
    const X=t=>3+(t-t0)/(t1-t0||1)*(W-6),Y=q=>H-6-(q-(mn+mx-rg)/2)/rg*(H-12),l=ok[ok.length-1];
    ch=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Pool latency, last 24 hours: ${mn} to ${mx} ms"><polyline points="${ok.map(x=>X(x[0]).toFixed(1)+','+Y(x[1]).toFixed(1)).join(' ')}" fill="none" stroke="var(--good)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${a.map(x=>x[1]==null?`<circle cx="${X(x[0]).toFixed(1)}" cy="${H-4}" r="3" fill="var(--bad)"><title>${esc(fmtTime(x[0]))} · no answer</title></circle>`:`<circle cx="${X(x[0]).toFixed(1)}" cy="${Y(x[1]).toFixed(1)}" r="${x===l?3.5:2}" fill="var(--good)"><title>${esc(fmtTime(x[0]))} · ${x[1]} ms</title></circle>`).join('')}</svg><small>${mn===mx?'steady at '+mn:'between '+mn+' and '+mx} ms${fails?` · <em>${fails} without answer</em>`:''}</small>`;
  }
  return `<div class="clat" title="${tip}"><div><span>Pool latency</span><b>${ok.length?Math.round(ok.reduce((q,x)=>q+x[1],0)/ok.length)+' ms':'–'}</b><span>24 h average</span><i>last check ${sp.last==null?'no answer':sp.last+' ms'}</i></div>${ch}</div>`;
}
function card(e,i){
  const P=POOLS[e.pool],k=e.pool+':'+e.addr,s=data[k]||{state:'loading'};
  let pill='<span class="pill unk">loading</span>',body='';
  if(s.state==='ok'){
    const d=s.d,on=d.last&&NOW()-d.last<6e5,o=odds(d.hr);
    pill=on?'<span class="pill on">online</span>':'<span class="pill off">offline</span>';
    body=`<div class="stats">
      <div><span>Hashrate (5 min)</span><b>${esc(fmtHR(d.hr))}</b></div>
      <div><span>Active workers</span><b>${esc(d.workers??'–')}</b></div>
      <div><span>Best share (all time)</span><b>${esc(fmtDiff(d.bestever))}</b></div>
      <div><span>Last share</span><b>${esc(ago(d.last))}</b></div>
      ${d.hr1d!=null?`<div><span>Hashrate (24 h)</span><b>${esc(fmtHR(d.hr1d))}</b></div>`:''}
      ${(POOLS[e.pool].ck||POOLS[e.pool].ms)&&d.best?`<div><span>Best share, current round</span><b>${esc(fmtDiff(d.best))}</b></div>`:''}
      <div title="${esc(CHANCE_TIP)}"><span>Chance of a block per day</span><b>${esc(o.one)}</b></div>
      <div><span>Avg. time / block</span><b>${esc(o.y)}</b></div>
    </div>${chips(k,d.hr)}<div class="spark">${spark(hist[k])}</div>${cardLat(P)}`+(d.w.length?'<div class="workers">'+d.w.map(w=>`<div><span>${esc(w.name||'worker')}</span><span class="mono">${esc(fmtHR(w.hr))} · ${esc(ago(w.last))}</span></div>`).join('')+'</div>':'');
  }else if(s.state==='blocked'){
    pill='<span class="pill unk">link only</span>';
    body='<div class="note">Live data cannot be read here. Open the pool page for hashrate, workers and best share.</div>';
  }else if(s.state==='none'){
    pill='<span class="pill unk">no data</span>';
    body='<div class="note">The pool has no data for this address yet. It appears after the first shares.</div>';
  }else if(s.state==='err'){
    pill='<span class="pill off">error</span>';body=`<div class="note">${esc(s.why)}. Try again later or open the pool page.</div>`;
  }
  return `<article class="card${sel===k?' sel':''}" data-k="${esc(k)}" tabindex="0" role="button" aria-label="Details ${esc(e.name||e.addr)}">
    <div class="top"><div><div class="name">${esc(e.name||'Miner '+(i+1))}</div><div class="addr">${esc(P.label)} · ${esc(e.addr)}</div></div>${pill}</div>
    ${body}
    <div class="links">
      <span class="hint">Details and history ›</span>
      <a class="main" href="${esc(P.page(e.addr))}" target="_blank" rel="noopener">Pool page</a>
      <a href="https://mempool.space/address/${esc(e.addr)}" target="_blank" rel="noopener">mempool.space</a>
      <button class="ghost ren" type="button" data-i="${i}">Rename</button><button class="ghost chg" type="button" data-i="${i}">Change pool</button><button class="del" type="button" data-i="${i}">Delete</button>
    </div>
  </article>`;
}
function render(){
  checkFound();foundBanner();tiles();bigChart();detail();
  const g=$('g');
  if(!list.length){g.innerHTML='<div class="empty">No miners yet. Click <b>+ Add miner</b> and enter the address <b>bc1q…</b> (the one set as user on your miner), the pool and a name.</div>';$('mode').textContent='';return}
  g.innerHTML=list.map(card).join('');
  const bl=list.some(e=>(data[e.pool+':'+e.addr]||{}).state==='blocked');
  $('mode').textContent=bl?'Some live data is blocked in this window. Pool links always work.':'';
}
$('f').addEventListener('submit',ev=>{
  ev.preventDefault();
  let a=$('a').value.trim().split('.')[0];const p=$('p').value,n=$('n').value.trim();
  if(/\s/.test(a)){$('msg').textContent='That does not look like an address. Never enter a seed phrase here.';return}
  if(!ADDR.test(a)){$('msg').textContent='The address looks invalid. It must start with bc1, 1 or 3.';return}
  if(list.some(e=>e.addr===a&&e.pool===p)){$('msg').textContent='This address is already added for this pool.';return}
  const ex=(POOLS[p].ck||POOLS[p].ms)&&list.find(e=>e.addr===a&&POOLS[e.pool]&&FAM(e.pool)===FAM(p));
  if(ex){const ok=ex.pool+':'+a,nk=p+':'+a;if(hist[ok]){hist[nk]=hist[ok];delete hist[ok];saveH();rekey(ok,nk)}if(data[ok]){data[nk]=data[ok];delete data[ok]}if(sel===ok)sel=nk;ex.pool=p;if(n)ex.name=n;save();flash('Server changed to '+POOLS[p].label+'. History kept.');$('a').value='';$('n').value='';closeAdd();render();fetchOne(ex);return}
  list.push({addr:a,pool:p,name:n});save();$('msg').textContent='';$('a').value='';$('n').value='';closeAdd();
  render();fetchOne(list[list.length-1]);
});
function pick(c){const k=c.dataset.k;sel=sel===k?null:k;render();if(sel)$('detail').scrollIntoView({behavior:'smooth',block:'nearest'})}
$('g').addEventListener('keydown',ev=>{if((ev.key==='Enter'||ev.key===' ')&&ev.target.classList.contains('card')){ev.preventDefault();pick(ev.target)}});
$('detail').addEventListener('click',ev=>{if(ev.target.id==='dx'){sel=null;render()}});
$('g').addEventListener('click',ev=>{const cg=ev.target.closest('button.chg');if(cg){ev.stopPropagation();openChg(+cg.dataset.i);return}const rn=ev.target.closest('button.ren');if(rn){ev.stopPropagation();const e=list[+rn.dataset.i],n=prompt('Miner name',e.name||'');if(n!==null){e.name=n.trim();save();render()}return}const b=ev.target.closest('button.del');if(!b){if(ev.target.closest('a'))return;const c=ev.target.closest('.card');if(c)pick(c);return}ev.stopPropagation();openDel(+b.dataset.i)});
let flashT=null;
function flash(t){const f=$('flash');f.textContent=t;clearTimeout(flashT);flashT=setTimeout(()=>{f.textContent=''},7000)}
const addm=$('addm');
function openAdd(){$('msg').textContent='';addm.hidden=false;setTimeout(()=>$('a').focus(),30)}
function closeAdd(){addm.hidden=true;$('add').focus()}
$('add').addEventListener('click',openAdd);$('addx').addEventListener('click',closeAdd);
addm.addEventListener('click',ev=>{if(ev.target===addm)closeAdd()});
const delm=$('delm');let delAt=-1,delFrom=null;
function openDel(i){const e=list[i];if(!e)return;delAt=i;delFrom=e;$('deld').innerHTML='<b>'+esc(e.name||'This miner')+'</b> ('+esc(e.addr.slice(0,10))+'…'+esc(e.addr.slice(-6))+') will be removed from this page, together with its saved hashrate history. Your miner itself and the pool are not affected. You can add it again later, but the history will not come back.';delm.hidden=false;setTimeout(()=>$('delno').focus(),30)}
function closeDel(){delm.hidden=true;delAt=-1;delFrom=null}
$('delno').onclick=closeDel;
delm.addEventListener('click',ev=>{if(ev.target===delm)closeDel()});
$('delyes').onclick=()=>{const e=list[delAt];if(!e||e!==delFrom){closeDel();return}delete hist[e.pool+':'+e.addr];list.splice(delAt,1);closeDel();save();saveH();render()};
const chm=$('chm');let chFrom=null;
function openChg(i){const e=list[i];if(!e)return;chFrom=e;
  const sel2=$('chp');sel2.innerHTML=$('p').innerHTML;
  [...sel2.querySelectorAll('option')].forEach(o=>{if(o.value===e.pool||list.some(x=>x!==e&&x.addr===e.addr&&FAM(x.pool)===FAM(o.value)))o.remove()});
  [...sel2.querySelectorAll('optgroup')].forEach(g=>{if(!g.children.length)g.remove()});
  $('chd').innerHTML='Moves <b>'+esc(e.name||'this miner')+'</b> from '+esc(POOLS[e.pool].label)+' to another pool. Its hashrate history is kept and continues under the new pool. Change the pool in the miner as well (AxeOS, Pool): this only changes where this page reads the statistics.';
  chm.hidden=false;setTimeout(()=>sel2.focus(),30)}
function closeChg(){chm.hidden=true;chFrom=null}
$('chno').onclick=closeChg;
chm.addEventListener('click',ev=>{if(ev.target===chm)closeChg()});
$('chyes').onclick=()=>{const e=chFrom,np=$('chp').value;if(!e||!np||!POOLS[np]||!list.includes(e)){closeChg();return}
  if(list.some(x=>x!==e&&x.addr===e.addr&&FAM(x.pool)===FAM(np))){closeChg();return}
  const ok=e.pool+':'+e.addr,nk=np+':'+e.addr;
  if(hist[ok]){hist[nk]=(hist[nk]||[]).concat(hist[ok]).sort((a,b)=>a[0]-b[0]);delete hist[ok];PEND.forEach(p=>{if(p.k===ok)p.k=nk});saveH();rekey(ok,nk)}
  if(data[ok]){data[nk]=data[ok];delete data[ok]}
  if(sel===ok)sel=nk;e.pool=np;save();closeChg();flash('Pool changed to '+POOLS[np].label+'. History kept.');render();fetchOne(e)};
const escKey=ev=>{if(ev.key!=='Escape')return;if(!chm.hidden)closeChg();else if(!delm.hidden)closeDel();else if(!addm.hidden)closeAdd()};
root.ownerDocument.addEventListener('keydown',escKey);_offs.push(()=>root.ownerDocument.removeEventListener('keydown',escKey));
mountRange($('rbar'),RS.tot,()=>{saveR();bigChart()});
$('r').addEventListener('click',refresh);
$('found').addEventListener('click',ev=>{if(ev.target.id==='fx'){srvBlocks.forEach(x=>{seenB[x.txid]=1});try{localStorage.setItem('mineri-solo-blocks-seen-v1',JSON.stringify(seenB))}catch(e){}Object.keys(found).forEach(k=>{found[k].hidden=1});saveF();foundBanner()}});
$('al').addEventListener('click',async()=>{if(!('Notification' in window)){flash('This browser does not support notifications.');return}const p=await Notification.requestPermission();$('al').textContent=p==='granted'?'Alerts on':'Alerts blocked'});

const BASE=[
 {id:'de',host:'desolo.ckpool.org',port:3333,note:'ckpool solo, Germany.',url:'https://desolo.ckpool.org/'},
 {id:'fr',host:'frsolo.ckpool.org',port:3333,note:'ckpool solo, France.',url:'https://frsolo.ckpool.org/'},
 {id:'pp',host:'public-pool.io',port:3333,note:'public-pool.io. TLS option: port 4333.',url:'https://public-pool.io:40557/api/info'},
 {id:'st',host:'stratum.ckpool.org',port:3333,note:'ckpool, automatic endpoint with failover. Good as a backup.',url:'https://stratum.ckpool.org/'},
 {id:'sc',host:'solo.ckpool.org',port:3333,note:'ckpool solo, main server.',url:'https://solo.ckpool.org/'},
 {id:'eu',host:'eusolo.ckpool.org',port:3333,note:'ckpool solo, Germany. Listed by third-party guides; not in the ckpool manual list, so test it.',url:'https://eusolo.ckpool.org/'},
 {id:'ue',host:'uesolo.ckpool.org',port:3333,note:'ckpool solo, US East.',url:'https://uesolo.ckpool.org/'},
 {id:'uw',host:'uwsolo.ckpool.org',port:3333,note:'ckpool solo, US West.',url:'https://uwsolo.ckpool.org/'},
 {id:'sg',host:'sgsolo.ckpool.org',port:3333,note:'ckpool solo, Singapore.',url:'https://sgsolo.ckpool.org/'},
 {id:'au',host:'ausolo.ckpool.org',port:3333,note:'ckpool solo, Australia.',url:'https://ausolo.ckpool.org/'},
 {id:'at',host:'solo.atlaspool.io',port:3333,note:'AtlasPool solo. TLS option: port 4333.',url:'https://atlaspool.io/'},
 {id:'ms',host:'solo.mineshop.eu',port:3333,note:'Mineshop solo, 0% fee. Port 3335 is only for rented hashrate.',url:'https://solo.mineshop.eu/'},
 {id:'md',host:'stratum-de.solo.mineshop.eu',port:3333,note:'Mineshop solo, Germany, 0% fee. Same pool and stats as solo.mineshop.eu.',url:'https://stratum-de.solo.mineshop.eu/'},
 {id:'br',host:'solo.stratum.braiins.com',port:3333,note:'Braiins Solo (alternate ports 443 and 25). Not monitored by this dashboard.',url:'https://braiins.com/'},
 {id:'sp',host:'btc.solopool.org',port:8005,note:'SoloPool.com. Unverified: did not answer a third-party probe. Not monitored here.',url:'https://btc.solopool.org/'},
 {id:'p2',host:'public-pool.io',port:21496,note:'public-pool.io alternate port, listed by a third-party probe. Same pool as the port 3333 entry.',url:'https://public-pool.io:40557/api/info'},
 {id:'kn',host:'stratum.kano.is',port:3333,note:'KanoPool solo. From your list, host and port unverified. Needs an account and a separate Solo payout address; the site states a 0.5% fee. Not monitored here.',url:'https://kano.is/'},
 {id:'vb',host:'btc.viabtc.io',port:3333,note:'ViaBTC. From your list, unverified: solo is a payout option inside an account, and the endpoint above is the general BTC one. Not monitored here.',url:'https://www.viabtc.com/'},
 {id:'zs',host:'eu.zsolo.bid',port:6057,note:'zsolo.bid. From your list, host and port unverified. A directory lists BTC solo at 1% fee. Not monitored here.',url:'https://zsolo.bid/'},
 {id:'lm',host:'btc-eu.luckymonster.pro',port:7112,note:'LuckyMonster. From your list, unverified; I could not confirm it offers BTC solo. Not monitored here.',url:'https://luckymonster.pro/'},
 {id:'s1',host:'eu1.solopool.org',port:8005,note:'SoloPool.org EU. From your list, host unverified; a directory lists a 1% fee. Not monitored here.',url:'https://solopool.org/'},
 {id:'dm',host:'mining.dmnd.work',port:1000,note:'DMND. Unverified; normally used through a Stratum V2 proxy. Not monitored here.',url:'https://dmnd.work/'}
];
const ORDER={uk:['fr','de','eu','pp','st','sc','at','md','ms','br','ue','uw','sg','au','p2','kn','zs','s1','vb','lm','sp','dm'],ro:['de','eu','fr','pp','st','sc','at','md','ms','br','ue','uw','sg','au','p2','kn','zs','s1','vb','lm','sp','dm']};
const LOCSUB={uk:'For a miner in the UK: France and Germany are the nearest ckpool servers, Paris slightly closer than Frankfurt.',ro:'For a miner in Romania: Germany is the nearest ckpool server, then France.'};
let loc='uk',lat={},custom=[],PH={},auto=false,timer=null;
try{loc=localStorage.getItem('mineri-solo-loc')||'uk'}catch(e){}
try{custom=JSON.parse(localStorage.getItem('mineri-solo-custom-v1')||'[]').filter(c=>!BASE.some(b=>b.host===c.host&&b.port===c.port))}catch(e){}
try{PH=JSON.parse(localStorage.getItem('mineri-solo-ping-v1')||'{}')}catch(e){}
try{auto=localStorage.getItem('mineri-solo-auto')==='1'}catch(e){}
const ALL=()=>BASE.concat(custom);
const direct=r=>{try{return new URL(r.url).hostname===r.host}catch(e){return false}};
const saveP=()=>{try{localStorage.setItem('mineri-solo-ping-v1',JSON.stringify(PH))}catch(e){}};
const saveC=()=>{try{localStorage.setItem('mineri-solo-custom-v1',JSON.stringify(custom))}catch(e){}};
const D30=30*24*60;
const nowM=()=>Math.floor(Date.now()/60000);
Object.keys(PH).forEach(k=>{PH[k]=(PH[k]||[]).map(x=>x[0]>1e10?[Math.floor(x[0]/60000),x[1]]:x)});
function rec(id,ms){const a=PH[id]=PH[id]||[];a.push([nowM(),ms]);const c=nowM()-D30;PH[id]=a.filter(x=>x[0]>=c).slice(-6000);saveP()}
function win(id,days){const c=nowM()-(days||30)*1440;return (PH[id]||[]).filter(x=>x[0]>=c)}
function median(v){if(!v.length)return null;v=v.slice().sort((a,b)=>a-b);const m=v.length>>1;return v.length%2?v[m]:(v[m-1]+v[m])/2}
function stats(id){const r0=ALL().find(x=>x.id===id),sp0=r0&&SP[PK(r0)];
  if(sp0&&sp0.n)return{n:sp0.n,ok:sp0.ok,avg:sp0.avg,med:sp0.med,min:sp0.best,rate:sp0.ok/sp0.n,sv:1};
  const a=win(id,30);if(!a.length)return null;const ok=a.filter(x=>x[1]!=null).map(x=>x[1]);
  return{n:a.length,ok:ok.length,avg:ok.length?ok.reduce((p,v)=>p+v,0)/ok.length:null,med:median(ok),min:ok.length?Math.min(...ok):null,rate:ok.length/a.length}}
function rankPools(){const a=[];ALL().forEach(r=>{const st=stats(r.id);if((direct(r)||(st&&st.sv))&&st&&st.ok>=(st.sv?2:3)&&st.rate>=0.8)a.push({r,st})});return a.sort((x,y)=>x.st.med-y.st.med).slice(0,5)}
function bestPool(){return rankPools()[0]||null}
async function ping(r){
  lat[r.id]={s:'run'};renderPools();
  const t0=performance.now();
  try{const c=new AbortController(),to=setTimeout(()=>c.abort(),8000);
    await fetch(r.url,{mode:'no-cors',cache:'no-store',signal:c.signal});clearTimeout(to);
    const ms=Math.round(performance.now()-t0);lat[r.id]={s:'ok',ms};rec(r.id,ms);
  }catch(e){
    let net=false;try{await fetch('https://mempool.space/',{mode:'no-cors',cache:'no-store',signal:AbortSignal.timeout(6000)});net=true}catch(x){}
    lat[r.id]={s:net?'fail':'blocked'};if(net)rec(r.id,null);
  }
  renderPools();
}
let SP={},SPM={};const PK=r=>r.host+':'+r.port;
let sortMode='loc';try{sortMode=localStorage.getItem('mineri-solo-sort')||'loc'}catch(e){}
function visible(){const o=ORDER[loc].filter(id=>ALL().some(r=>r.id===id)),l=o.concat(custom.map(r=>r.id).filter(id=>!o.includes(id)));
  if(sortMode!=='perf')return l;
  const key=id=>{const r=ALL().find(x=>x.id===id),st=stats(id);if(!st||st.med==null)return [2,0];return [direct(r)||st.sv?0:1,st.med/Math.max(st.rate,0.05)]};
  return l.map((id,i)=>({id,i,k:key(id)})).sort((a,b)=>a.k[0]-b.k[0]||a.k[1]-b.k[1]||a.i-b.i).map(x=>x.id)}
const REGIONS={iad1:'Washington, D.C.',lhr1:'London',fra1:'Frankfurt',cdg1:'Paris',dub1:'Dublin',arn1:'Stockholm',sfo1:'San Francisco',cle1:'Cleveland',pdx1:'Portland',sin1:'Singapore',syd1:'Sydney',hnd1:'Tokyo',bom1:'Mumbai',gru1:'São Paulo'};
const RB=n=>n?`<span class="rb r${n>5?6:n}">${n}</span>`:'<span class="rb r0">–</span>';
function latTrend(sp){
  if(sp.med7==null||sp.medPrev==null)return '';
  const d=sp.med7-sp.medPrev,th=Math.max(3,sp.medPrev*.05),t='Median of the last 7 days compared with the earlier days of the 30-day window. Lower latency is better.';
  if(d<=-th)return `<em class="tr up" title="${t}">▼ ${Math.round(-d)} ms faster<i>vs earlier</i></em>`;
  if(d>=th)return `<em class="tr dn" title="${t}">▲ ${Math.round(d)} ms slower<i>vs earlier</i></em>`;
  return `<em class="tr fl" title="${t}">► stable<i>vs earlier</i></em>`;
}
function latSpark(d){
  if(!d||d.length<2)return '';
  const W=110,H=28,v=d.map(x=>x[1]),mn=Math.min(...v),sp=(Math.max(...v)-mn)||1;
  const pts=d.map((x,i)=>(i/(d.length-1)*(W-4)+2).toFixed(1)+','+(H-4-(x[1]-mn)/sp*(H-8)).toFixed(1)).join(' ');
  return `<svg class="lsp" viewBox="0 0 ${W} ${H}" role="img" aria-label="Median latency per day, last 30 days"><title>Median latency per day, last 30 days</title><polyline points="${pts}" fill="none" stroke="var(--acc2)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
function minePools(){const m={};list.forEach(e=>{const P=POOLS[e.pool];if(!P)return;const k=P.label+':3333';(m[k]=m[k]||[]).push(e.name||'Miner')});return m}
function renderRank(){
  const box=$('prank');if(!box)return;
  const all=Object.values(SP);
  if(!API){box.innerHTML='';return}
  if(!all.length){box.innerHTML='<div class="pbest none">The server ranking fills in as the hourly Solana cron runs: the first checks appear within an hour of this deploy, and a pool is ranked after 2 successful checks. An admin can run the first batch now with “Run server test now”.</div>';return}
  const ranked=all.filter(p=>p.rank).sort((a,b)=>a.rank-b.rank),best=ranked[0],mine=minePools();
  const reg=SPM.region?(REGIONS[SPM.region]||SPM.region):'the Vercel server';
  const meta=`<div class="rk-meta">Server ranking, last 30 days · measured from <b>${esc(reg)}</b> as the round trip of a real stratum request (connect, mining.subscribe and the pool’s reply), once an hour · last check ${esc(ago(SPM.lastAt))} · ${ranked.length} of ${all.length} pools ranked. Latency from your own network can differ from the server’s.</div>`;
  let mp='';
  if(list.length&&best){
    mp='<div class="rk-h">Your miners</div><div class="mypools">'+list.map(e=>{
      const P=POOLS[e.pool];if(!P)return '';const sp=SP[P.label+':3333'];
      let v='<em class="tr fl">Not enough data yet</em>',main='<span class="rb r0">–</span>',line='No checks yet for this server.';
      if(sp&&sp.rank){
        const d=sp.med-best.med,ok=sp.rank<=3||d<=Math.max(30,best.med*.5);
        main=RB(sp.rank);line=`#${sp.rank} of ${ranked.length} · median ${Math.round(sp.med)} ms`+(sp.rank>1?` · ${Math.round(d)} ms slower than #1`:' · the fastest');
        v=ok?'<em class="tr up">Good choice</em>':`<em class="tr warn">Could be faster: ${esc(best.host)} is ${Math.round(d)} ms quicker</em>`;
      }else if(sp){line=`${sp.ok} of ${sp.n} checks answered, not ranked yet`}
      return `<div class="mp">${main}<div class="mp-b"><b>${esc(e.name||'Miner')}</b><span>${esc(P.label)}</span><small>${esc(line)}</small></div>${v}</div>`}).join('')+'</div>';
  }
  const pod='<div class="rk-h">Top 5</div><div class="podium">'+ranked.slice(0,5).map(p=>{
    const mn=mine[p.host+':'+p.port];
    return `<div class="pc r${p.rank}${mn?' mine':''}"><div class="pc-top">${RB(p.rank)}<span class="pc-tag">${['','Fastest','Runner-up','Third','Fourth','Fifth'][p.rank]||'#'+p.rank}</span>${mn?`<span class="minetag" title="Used by: ${esc(mn.join(', '))}">your miner</span>`:''}</div>
<div class="pc-host">${esc(p.host)}<small>:${p.port}</small></div><div class="pc-ms">${Math.round(p.med)}<small> ms</small></div>
<div class="pc-sub">avg ${Math.round(p.avg)} · best ${p.best} · ${Math.round(p.ok/p.n*100)}% answered</div>
<div class="pc-foot">${latTrend(p)}${latSpark(p.daily)}</div></div>`}).join('')+'</div>';
  box.innerHTML=meta+mp+pod;
}
async function loadPools(){
  if(!API)return;
  try{const r=await fetch(API+'/pools',{cache:'no-store'});if(!r.ok)return;const j=await r.json();SP={};(j.pools||[]).forEach(p=>{SP[p.host+':'+p.port]=p});SPM={lastAt:j.lastAt,region:j.region};renderPools();render()}catch(e){}
}
function renderPools(){
  renderRank();
  $('psub').textContent=LOCSUB[loc]+(sortMode==='perf'?' Sorted by performance: lowest median response time over 30 days first, pools without data last.':'');$('psort').className=sortMode==='perf'?'act':'';$('ploc').className=sortMode==='perf'?'':'act';$('loc').value=loc;$('pauto').checked=auto;
  const ids=visible(),rk=rankPools(),bp=rk[0]||null,medal={};rk.forEach((x,i)=>medal[x.r.id]=i+1);
  $('pbest').className='pbest'+(bp?'':' none');$('pbest').style.display=Object.keys(SP).length?'none':'';
  $('pbest').innerHTML=bp?`Top ${rk.length} servers, last 30 days (lowest median response time):<div class="top3">${rk.map((x,i)=>`<div><span class="medal m${i+1}">${i+1}</span><b>${esc(x.r.host)}:${x.r.port}</b> · median ${Math.round(x.st.med)} ms · ${Math.round(x.st.rate*100)}% ok · ${x.st.n} checks</div>`).join('')}</div>`:'The top 3 servers of the last 30 days appear after at least 3 successful checks on a pool. Open the local HTML file and turn on auto-test.';
  $('plist').innerHTML=ids.map((id,i)=>{const r=ALL().find(x=>x.id===id),l=lat[id],st=stats(id);
    const cur=!l?'':l.s==='run'?'<span class="lat unk">testing…</span>':l.s==='ok'?`<span class="lat on">● ${l.ms} ms</span>`:l.s==='blocked'?'<span class="lat unk">blocked here</span>':'<span class="lat off">no HTTPS answer</span>';
    const stl=st?`30 d: median ${st.med!=null?Math.round(st.med)+' ms':'–'} · avg ${st.avg!=null?Math.round(st.avg)+' ms':'–'} · best ${st.min!=null?st.min+' ms':'–'} · ok ${st.ok}/${st.n} (${Math.round(st.rate*100)}%)`:'No tests yet';
    return `<li><span class="rank">${Object.keys(SP).length?RB((SP[PK(r)]||{}).rank):i+1}</span><div><code>stratum+tcp://${esc(r.host)}:${r.port}</code>${!direct(r)&&!SP[PK(r)]?'<span class="bestb" title="This test hits the pool website, not the stratum server, so it is not comparable and is left out of the top 3">website test, not ranked</span>':''}${medal[id]&&!Object.keys(SP).length?`<span class="medal m${medal[id]}" title="#${medal[id]} in the last 30 days">${medal[id]}</span>`:''}<div class="sub">${esc(r.note)}</div><div class="pst">${esc(stl)}</div>${SP[PK(r)]?`<div class="prow">${minePools()[PK(r)]?`<span class="minetag">your miner: ${esc(minePools()[PK(r)].join(', '))}</span>`:''}${latTrend(SP[PK(r)])}${latSpark(SP[PK(r)].daily)}</div>`:''}</div><div class="pbtn">${cur}<button class="ghost" type="button" data-t="${esc(id)}">Test</button><button class="ghost" type="button" data-h="${esc(id)}">History</button><button class="ghost" type="button" data-c="${esc(id)}">Copy</button>${id[0]==='x'?`<button class="del" type="button" data-d="${esc(id)}">Remove</button>`:''}</div></li>`+(id===hsel?'<li class="hrow"><div id="phist"></div></li>':'')}).join('');
  histPanel();
}
let hsel=null,hdays=30;
const HS={};
async function srvHist(r,days){
  const k=PK(r)+'|'+days,c=HS[k];if(c&&NOW()-c.at<120000)return c.a;
  const res=await fetch(API+'/pools/history?host='+encodeURIComponent(r.host)+'&port='+r.port+'&days='+days,{cache:'no-store'});
  if(!res.ok)throw new Error('HTTP '+res.status);
  const a=((await res.json()).points)||[];HS[k]={at:NOW(),a};return a}
function histPanel(){
  const box=$('phist'),r=ALL().find(x=>x.id===hsel);if(!box||!r)return
  const srv=!!(API&&SP[PK(r)]);
  const draw=(a,label)=>{
    const rows=a.slice(-15).reverse().map(x=>`<tr><td>${esc(fmtTime(x[0]*60000))}</td><td>${x[1]==null?'<span class="off">no answer</span>':x[1]+' ms'}</td></tr>`).join('');
    box.innerHTML=`<div class="hbox"><div class="dh" style="margin-bottom:8px"><div><b>${esc(r.host)}:${r.port}</b> · ${label}</div><div class="row"><div class="rng" role="group" aria-label="Range">${[[1,'24 h'],[7,'7 days'],[30,'30 days']].map(([d,l])=>`<button type="button" data-hd="${d}" class="${d===hdays?'act':''}">${l}</button>`).join('')}</div><button class="ghost" type="button" id="hx">Close</button></div></div><div id="pgc" style="position:relative"></div><table><tr><th>Time</th><th>Result</th></tr>${rows||'<tr><td colspan="2">No checks in this range yet.</td></tr>'}</table></div>`;
    pingChart($('pgc'),a)};
  if(!srv){draw(win(hsel,hdays),'check history (this browser)');return}
  const id=hsel,dd=hdays;
  box.innerHTML='<div class="hbox"><div class="ph">Loading the server history…</div></div>';
  srvHist(r,dd).then(a=>{if(hsel!==id||hdays!==dd)return;draw(a,'server check history (stratum round trip, hourly, kept 30 days)')})
   .catch(()=>{if(hsel!==id||hdays!==dd)return;draw(win(id,dd),'check history (this browser; the server history could not be loaded)')})
}
function pingChart(box,a){
  const ok=a.filter(x=>x[1]!=null);
  if(a.length<2){box.innerHTML='<div class="ph">Not enough checks yet. The server adds one batch an hour; or turn on auto-test here and keep the page open.</div>';return}
  const W=900,H=220,L=54,R=14,T=14,B=26,max=Math.max(10,...ok.map(x=>x[1]))*1.15,t0=a[0][0],t1=a[a.length-1][0];
  const X=t=>L+(t-t0)/(t1-t0||1)*(W-L-R),Y=v=>T+(1-v/max)*(H-T-B);
  let g='';for(let i=0;i<=4;i++){const v=max*i/4,y=Y(v);g+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="var(--grid)"/><text x="${L-8}" y="${y+4}" text-anchor="end" font-size="11" fill="var(--mut)" font-family="var(--mono)">${Math.round(v)} ms</text>`}
  g+=`<text x="${L}" y="${H-6}" font-size="11" fill="var(--mut)">${esc(fmtTime(t0*60000))}</text><text x="${W-R}" y="${H-6}" text-anchor="end" font-size="11" fill="var(--mut)">${esc(fmtTime(t1*60000))}</text>`;
  const line=ok.map(x=>X(x[0]).toFixed(1)+','+Y(x[1]).toFixed(1)).join(' ');
  const fails=a.filter(x=>x[1]==null).map(x=>`<circle cx="${X(x[0]).toFixed(1)}" cy="${H-B-4}" r="3.5" fill="var(--bad)"/>`).join('');
  box.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Response time history">${g}<polyline points="${line}" fill="none" stroke="var(--acc2)" stroke-width="2" stroke-linejoin="round"/>${ok.map(x=>`<circle cx="${X(x[0]).toFixed(1)}" cy="${Y(x[1]).toFixed(1)}" r="2.5" fill="var(--acc2)"/>`).join('')}${fails}<rect id="pgh" x="${L}" y="${T}" width="${W-L-R}" height="${H-T-B}" fill="transparent"/></svg><div id="pgt"></div>`;
  const tip=$('pgt'),svg=box.querySelector('svg');
  $('pgh').addEventListener('pointermove',ev=>{const r=svg.getBoundingClientRect(),px=(ev.clientX-r.left)/r.width*W;let b=a[0],bd=1e9;for(const p of a){const d=Math.abs(X(p[0])-px);if(d<bd){bd=d;b=p}}
    tip.style.display='block';tip.style.left=(X(b[0])/W*r.width)+'px';tip.style.top=((b[1]==null?H-B-4:Y(b[1]))/H*r.height)+'px';tip.textContent=fmtTime(b[0]*60000)+' · '+(b[1]==null?'no answer':b[1]+' ms')});
  $('pgh').addEventListener('pointerleave',()=>{tip.style.display='none'});
}
function setTimer(){clearInterval(timer);if(auto)timer=setInterval(()=>ALL().forEach(ping),600000)}
$('loc').addEventListener('change',e=>{loc=e.target.value;try{localStorage.setItem('mineri-solo-loc',loc)}catch(x){}renderPools()});
if(!API)$('psrv').hidden=true;
$('psrv').addEventListener('click',async()=>{const b=$('psrv');b.disabled=true;b.textContent='Testing…';
  try{const r=await fetch(API+'/pools',{method:'POST'});if(r.status===403)flash('Only an admin can run the server test.');else if(!r.ok)flash('Server test failed ('+r.status+').');else{const j=await r.json();flash('Server test done: '+j.ok+' of '+j.pools+' pools answered.');await loadPools()}}catch(e){flash('Server test failed.')}
  b.disabled=false;b.textContent='Run server test now'});
$('pall').addEventListener('click',async()=>{await Promise.all(ALL().map(ping));
  if(ALL().every(r=>lat[r.id]&&lat[r.id].s==='blocked'))$('psub').textContent='Tests cannot run in this window (outgoing requests are blocked). Download the HTML file and open it in your browser, or use the terminal commands below.'});
const setSort=m=>{sortMode=m;try{localStorage.setItem('mineri-solo-sort',m)}catch(e){}renderPools()};
$('psort').addEventListener('click',()=>setSort('perf'));
$('ploc').addEventListener('click',()=>setSort('loc'));
$('pauto').addEventListener('change',e=>{auto=e.target.checked;try{localStorage.setItem('mineri-solo-auto',auto?'1':'0')}catch(x){}setTimer();if(auto)ALL().forEach(ping)});
$('pclr').addEventListener('click',()=>{PH={};saveP();lat={};renderPools()});
$('pform').addEventListener('submit',ev=>{ev.preventDefault();
  const m=$('phost').value.trim().match(/^([a-z0-9][a-z0-9.-]*\.[a-z]{2,})(?::(\d{2,5}))?$/i);
  if(!m){$('pmsg').textContent='Enter a host like solo.example.com:3333 (no http://).';return}
  let u=$('purl').value.trim();if(!u)u='https://'+m[1]+'/';
  if(!/^https:\/\//i.test(u)){$('pmsg').textContent='The test URL must start with https://';return}
  const port=+(m[2]||3333),host=m[1].toLowerCase();
  if(ALL().some(r=>r.host===host&&r.port===port)){$('pmsg').textContent='This pool is already in the list.';return}
  custom.push({id:'x'+Date.now().toString(36),host,port,note:'Custom pool.',url:u});saveC();$('pmsg').textContent='';$('phost').value='';$('purl').value='';renderPools();ping(custom[custom.length-1])});
$('plist').addEventListener('click',ev=>{const t=ev.target.closest('[data-t]'),c=ev.target.closest('[data-c]'),d=ev.target.closest('[data-d]');
  if(ev.target.id==='hx'){hsel=null;renderPools();return}
  const hd=ev.target.closest('[data-hd]');if(hd){hdays=+hd.dataset.hd;histPanel();return}
  const h=ev.target.closest('[data-h]');if(h){hsel=hsel===h.dataset.h?null:h.dataset.h;renderPools();const pb=$('phist');if(pb)pb.scrollIntoView({behavior:'smooth',block:'nearest'});return}
  if(t)ping(ALL().find(x=>x.id===t.dataset.t));
  if(d){custom=custom.filter(r=>r.id!==d.dataset.d);delete PH[d.dataset.d];saveC();saveP();renderPools()}
  if(c){const r=ALL().find(x=>x.id===c.dataset.c),v='stratum+tcp://'+r.host+':'+r.port;try{navigator.clipboard.writeText(v);c.textContent='Copied'}catch(e){c.textContent='Select text'}setTimeout(()=>{c.textContent='Copy'},1500)}});
setTimer();
renderPools();
// --- Server sync (Neon): miners list and hashrate history, when the page is given an API base ---
const jsonReq=(url,method,body)=>fetch(url,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
let syncT=null;
function syncMiners(){if(!API||!serverOk)return;clearTimeout(syncT);syncT=setTimeout(()=>{jsonReq(API+'/miners','PUT',{miners:list}).catch(()=>{})},400)}
// History points are sent in batches (every 30 min, and when the tab is hidden), so an open page does not keep the database awake.
let flushing=false,lastFlush=0;
function scheduleFlush(){if(NOW()-lastFlush>=1800000)flushHist()}
async function flushHist(){
  if(!API||!serverOk||flushing||!PEND.length)return;
  flushing=true;lastFlush=NOW();const batch=PEND.splice(0,PEND.length);
  try{const r=await fetch(API+'/history',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({points:batch}),keepalive:batch.length<400});if(!r.ok)throw new Error('http '+r.status)}catch(e){PEND.unshift(...batch)}
  flushing=false;
}
function rekey(a,b){if(API&&serverOk)jsonReq(API+'/history','POST',{rekey:{from:a,to:b}}).catch(()=>{})}
async function boot(){
  loadF();load();
  if(API){
    try{
      const r=await fetch(API+'/miners',{cache:'no-store'});
      if(r.ok){
        const j=await r.json();serverOk=true;
        if(Array.isArray(j.miners)&&j.miners.length){try{localStorage.setItem('mineri-solo-seeded-v1',JSON.stringify(SEED.map(x=>x.addr)))}catch(x){}list=j.miners.filter(e=>e&&POOLS[e.pool]);try{localStorage.setItem(KEY,JSON.stringify(list))}catch(x){}}
        else{seedMiners();syncMiners()}
        const h=await fetch(API+'/history',{cache:'no-store'});
        if(h.ok){
          const sh=(await h.json()).history||{};
          if(Object.keys(sh).length){
            Object.keys(sh).forEach(k=>{const last=sh[k].length?sh[k][sh[k].length-1][0]:0;hist[k]=sh[k].concat((hist[k]||[]).filter(pt=>pt[0]>last))});saveH();
          }else{
            // first sync: send what this browser already has
            Object.keys(hist).forEach(k=>(hist[k]||[]).forEach(pt=>PEND.push({k,t:pt[0],v:pt[1]})));
          }
        }
      }
    }catch(e){}
  }
  if(!serverOk)seedMiners();
  render();refresh();setInterval(refresh,120000);setInterval(render,30000);
  loadPools();setInterval(loadPools,600000);loadBlocks();setInterval(loadBlocks,900000);
  const vis=()=>{if(root.ownerDocument.visibilityState==='hidden')flushHist()};
  root.ownerDocument.addEventListener('visibilitychange',vis);_offs.push(()=>root.ownerDocument.removeEventListener('visibilitychange',vis));
}
boot();
return function(){_ints.forEach(function(i){window.clearInterval(i)});_offs.forEach(function(f){f()});flushHist()};
};
