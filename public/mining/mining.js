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
function median(v){if(!v.length)return null;v=v.slice().sort((a,b)=>a-b);const m=v.length>>1;return v.length%2?v[m]:(v[m-1]+v[m])/2}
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
    box.innerHTML='<div class="dh"><div><h2 id="dt"></h2><div class="addr" id="da"></div></div><button class="ghost" id="dx" type="button">Close</button></div><div class="rbar" id="drbar"></div><div id="dchart"></div><div class="dstats" id="dst"></div>';
    mountRange($('drbar'),RS.det,()=>{saveR();detail()});
  }
  box.className='open';
  $('dt').textContent=(e.name||'Miner')+' · history';$('da').textContent=P.label+' · '+e.addr;
  const a=inRange(all,RS.det);
  const vals=a.map(x=>x[1]),avg=vals.length?vals.reduce((p,v)=>p+v,0)/vals.length:0,mx=vals.length?Math.max(...vals):0,mn=vals.length?Math.min(...vals):0;
  const d=s2&&s2.state==='ok'?s2.d:null;
  drawChart($('dchart'),a,{col:'var(--acc2)',label:'Hashrate history',empty:all.length<2?'Not enough points yet. Keep the page open (one point every 2 minutes).':'No data in this period. Pick another period.'});
  $('dst').innerHTML=`<div><span>Average</span><b>${esc(fmtHR(avg))}</b></div><div><span>Max</span><b>${esc(fmtHR(mx))}</b></div><div><span>Min</span><b>${esc(fmtHR(mn))}</b></div><div><span>Points</span><b>${a.length}</b></div>${d?`<div><span>Best share</span><b>${esc(fmtDiff(d.bestever))}</b></div><div><span>Workers</span><b>${esc(d.workers??'–')}</b></div>`:''}`;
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
    </div>${chips(k,d.hr)}<div class="spark">${spark(hist[k])}</div>`+(d.w.length?'<div class="workers">'+d.w.map(w=>`<div><span>${esc(w.name||'worker')}</span><span class="mono">${esc(fmtHR(w.hr))} · ${esc(ago(w.last))}</span></div>`).join('')+'</div>':'');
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
  loadBlocks();setInterval(loadBlocks,900000);
  const vis=()=>{if(root.ownerDocument.visibilityState==='hidden')flushHist()};
  root.ownerDocument.addEventListener('visibilitychange',vis);_offs.push(()=>root.ownerDocument.removeEventListener('visibilitychange',vis));
}
boot();
return function(){_ints.forEach(function(i){window.clearInterval(i)});_offs.forEach(function(f){f()});flushHist()};
};
