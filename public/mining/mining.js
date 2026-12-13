// Generated from Documents/mineri-solo.html. window.mountMining(root) draws the dashboard into root and returns a cleanup function.
window.mountMining=function(root,opts){
const API=opts&&opts.api;let serverOk=false;const PEND=[];
const _ints=[];const _offs=[];const setInterval=function(f,t){const i=window.setInterval(f,t);_ints.push(i);return i};
const KEY='mineri-solo-v1',HK='mineri-solo-hist-v1';
// All ckpool solo servers feed one pool: stats for an address live at solo.ckpool.org/users/ADDR whichever server the miner uses.
function CK(h){return {label:h,ck:1,api:a=>'https://solo.ckpool.org/users/'+a,api2:a=>'https://raw.stats.ckpool.org/users/'+a,page:a=>'https://solo.ckpool.org/users/'+a}}
const POOLS={
  ck:CK('solo.ckpool.org'),de:CK('desolo.ckpool.org'),fr:CK('frsolo.ckpool.org'),eu:CK('eusolo.ckpool.org'),st:CK('stratum.ckpool.org'),
  pp:{label:'public-pool.io',api:a=>'https://public-pool.io:40557/api/client/'+a,page:a=>'https://web.public-pool.io/#/app/'+a}
};
const $=id=>root.querySelector('#'+id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let list=[],data={},hist={},netDiff=null,diffLive=false,sel=null,rng=0,found={};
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
function foundBanner(){
  const b=$('found'),ks=Object.keys(found).filter(k=>!found[k].hidden&&list.some(e=>e.pool+':'+e.addr===k));
  if(!ks.length){b.className='';b.innerHTML='';return}
  b.className='open';
  b.innerHTML=ks.map(k=>{const e=list.find(x=>x.pool+':'+x.addr===k),f=found[k];return `<div>🎉 Block found! ${esc(e.name||e.addr)}<small>Best share ${esc(fmtDiff(f.share))} reached network difficulty ${esc(fmtDiff(f.diff))} (${esc(fmtTime(f.at))}). Check the payout on <a href="https://mempool.space/address/${esc(e.addr)}" target="_blank" rel="noopener">mempool.space</a>.</small></div>`}).join('')+'<button type="button" id="fx">Dismiss</button>';
}
function saveH(){try{localStorage.setItem(HK,JSON.stringify(hist))}catch(e){}}
const ADDR=/^(bc1[ac-hj-np-z02-9]{11,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/i;
const NOW=()=>Date.now();

function parseHR(v){if(v==null)return null;if(typeof v==='number')return v;const m=String(v).trim().match(/^([\d.]+)\s*([KMGTPE]?)/i);if(!m)return null;const u={'':1,K:1e3,M:1e6,G:1e9,T:1e12,P:1e15,E:1e18}[m[2].toUpperCase()];return parseFloat(m[1])*u}
function fmtHR(h){if(h==null||isNaN(h))return '–';const u=['H/s','kH/s','MH/s','GH/s','TH/s','PH/s','EH/s'];let i=0;while(h>=1000&&i<u.length-1){h/=1000;i++}return h.toFixed(h<10?2:1)+' '+u[i]}
function fmtDiff(d){d=Number(d);if(!d||isNaN(d))return '–';const u=['','K','M','G','T','P'];let i=0;while(d>=1000&&i<u.length-1){d/=1000;i++}return d.toFixed(d<10?2:1)+u[i]}
function ago(ms){if(!ms)return '–';const s=Math.max(0,(NOW()-ms)/1000);if(s<60)return Math.round(s)+' s ago';if(s<3600)return Math.round(s/60)+' min ago';if(s<86400)return Math.round(s/3600)+' h ago';return Math.round(s/86400)+' days ago'}
function fmtTime(t){return new Date(t).toLocaleString('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}
function odds(hr){ // expected blocks per day -> text
  const d=netDiff||1.4e14;if(!hr)return {p:'–',y:'–'};
  const perDay=hr*86400/(d*4294967296);
  const years=1/(perDay*365.25);
  const pct=perDay*100;
  const p=pct<0.0001?pct.toExponential(1)+' %':pct<0.01?pct.toFixed(5)+' %':pct.toFixed(4)+' %';
  const y=years>=1e6?(years/1e6).toFixed(1)+'M years':years>=1000?Math.round(years).toLocaleString('en-GB')+' years':years.toFixed(1)+' years';
  return {p,y};
}
async function getDiff(){try{const r=await fetch(API?API+'/proxy?t=diff':'https://blockchain.info/q/getdifficulty',{cache:'no-store'});if(r.ok){const v=parseFloat(await r.text());if(v>0){netDiff=v;diffLive=true}}}catch(e){}}

function norm(pool,j){
  if(POOLS[pool]&&POOLS[pool].ck){
    const w=(j.worker||[]).map(x=>({name:(x.workername||'').split('.').slice(1).join('.')||x.workername,hr:parseHR(x.hashrate5m??x.hashrate1m),last:x.lastshare?x.lastshare*1000:null}));
    return {hr:parseHR(j.hashrate5m??j.hashrate1m),hr1d:parseHR(j.hashrate1d),workers:j.workers??w.length,best:j.bestshare,bestever:j.bestever,last:j.lastshare?j.lastshare*1000:null,w};
  }
  const w=(j.workers||[]).map(x=>({name:x.name,hr:Number(x.hashRate),last:x.lastSeen?Date.parse(x.lastSeen):null}));
  const hr=w.reduce((s,x)=>s+(x.hr||0),0);const last=w.reduce((m,x)=>Math.max(m,x.last||0),0)||null;
  return {hr,hr1d:null,workers:j.workersCount??w.length,best:w.reduce((m,x)=>Math.max(m,Number((j.workers||[]).find(y=>y.name===x.name)?.bestDifficulty)||0),0),bestever:j.bestDifficulty,last,w};
}
function pushHist(k,v){const a=hist[k]=hist[k]||[];const t=NOW();if(a.length&&t-a[a.length-1][0]<60000)return;a.push([t,v||0]);if(API)PEND.push({k,t,v:v||0});const CAP=API?6000:600;if(a.length>CAP)a.splice(0,a.length-CAP)}
async function fetchOne(e){
  const k=e.pool+':'+e.addr;if(!data[k])data[k]={state:'loading'};render();
  try{
    const ctl=new AbortController();const t=setTimeout(()=>ctl.abort(),15000);
    let r;
    if(API){r=await fetch(API+'/proxy?t=stats&pool='+(POOLS[e.pool].ck?'ck':'pp')+'&addr='+encodeURIComponent(e.addr),{signal:ctl.signal,cache:'no-store'})}
    else{try{r=await fetch(POOLS[e.pool].api(e.addr),{signal:ctl.signal,cache:'no-store'})}catch(x){if(!POOLS[e.pool].api2)throw x;r=await fetch(POOLS[e.pool].api2(e.addr),{signal:ctl.signal,cache:'no-store'})}}clearTimeout(t);
    if(!r.ok){data[k]={state:r.status===404?'none':'err',why:'Pool replied '+r.status};}
    else{const d=norm(e.pool,await r.json());data[k]={state:'ok',d,at:NOW()};pushHist(k,d.hr);}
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
function bigChart(){
  const a=hist.total||[];const box=$('chart');
  const tip=$('tip');
  if(a.length<2){box.innerHTML='<div class="ph">The chart fills in as the page receives live data (one point every 2 minutes). Add a miner and keep the page open.</div>';box.appendChild(tip);$('chs').textContent='';return}
  const W=900,H=240,L=62,R=14,T=14,B=26,max=Math.max(...a.map(x=>x[1]))*1.15||1,t0=a[0][0],t1=a[a.length-1][0];
  const X=t=>L+(t-t0)/(t1-t0||1)*(W-L-R),Y=v=>T+(1-v/max)*(H-T-B);
  let g='';for(let i=0;i<=4;i++){const v=max*i/4,y=Y(v);g+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="var(--grid)"/><text x="${L-8}" y="${y+4}" text-anchor="end" font-size="11" fill="var(--mut)" font-family="var(--mono)">${esc(fmtHR(v))}</text>`}
  const pts=a.map(x=>X(x[0]).toFixed(1)+','+Y(x[1]).toFixed(1)).join(' ');
  const l=a[a.length-1];
  g+=`<text x="${L}" y="${H-6}" font-size="11" fill="var(--mut)">${esc(fmtTime(t0))}</text><text x="${W-R}" y="${H-6}" text-anchor="end" font-size="11" fill="var(--mut)">${esc(fmtTime(t1))}</text>`;
  box.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Total hashrate over time, latest ${esc(fmtHR(l[1]))}">${g}<polygon points="${L},${H-B} ${pts} ${W-R},${H-B}" fill="var(--acc)" opacity=".14"/><polyline points="${pts}" fill="none" stroke="var(--acc)" stroke-width="2" stroke-linejoin="round"/><line id="xh" y1="${T}" y2="${H-B}" stroke="var(--mut)" stroke-dasharray="3 3" style="display:none"/><circle id="dot" r="4" fill="var(--acc)" stroke="var(--card)" stroke-width="2" style="display:none"/><circle cx="${X(l[0])}" cy="${Y(l[1])}" r="4.5" fill="var(--acc)" stroke="var(--card)" stroke-width="2"/><rect id="hit" x="${L}" y="${T}" width="${W-L-R}" height="${H-T-B}" fill="transparent"/></svg>`;
  box.appendChild(tip);
  const svg=box.querySelector('svg'),hit=$('hit'),xh=$('xh'),dot=$('dot');
  const mv=ev=>{const r=svg.getBoundingClientRect(),px=(ev.clientX-r.left)/r.width*W;let b=a[0],bd=1e9;for(const p of a){const d=Math.abs(X(p[0])-px);if(d<bd){bd=d;b=p}}
    xh.setAttribute('x1',X(b[0]));xh.setAttribute('x2',X(b[0]));xh.style.display='';dot.setAttribute('cx',X(b[0]));dot.setAttribute('cy',Y(b[1]));dot.style.display='';
    tip.style.display='block';tip.style.left=(X(b[0])/W*r.width)+'px';tip.style.top=(Y(b[1])/H*r.height)+'px';tip.textContent=fmtTime(b[0])+' · '+fmtHR(b[1])};
  hit.addEventListener('pointermove',mv);hit.addEventListener('pointerleave',()=>{xh.style.display='none';dot.style.display='none';tip.style.display='none'});
  const vals=a.map(x=>x[1]),avg=vals.reduce((s,v)=>s+v,0)/vals.length;
  $('chs').textContent=`avg ${fmtHR(avg)} · max ${fmtHR(Math.max(...vals))} · ${a.length} points`;
}
const RNG=[['1 h',36e5],['6 h',216e5],['24 h',864e5],['7 days',6048e5],['All',0]];
function detail(){
  const box=$('detail'),e=list.find(x=>x.pool+':'+x.addr===sel);
  if(!e){box.className='';box.innerHTML='';return}
  const k=sel,s=data[k],all=hist[k]||[],P=POOLS[e.pool];
  const lim=RNG[rng][1],a=lim?all.filter(x=>x[0]>=NOW()-lim):all;
  const vals=a.map(x=>x[1]),avg=vals.length?vals.reduce((p,v)=>p+v,0)/vals.length:0,mx=vals.length?Math.max(...vals):0,mn=vals.length?Math.min(...vals):0;
  const d=s&&s.state==='ok'?s.d:null;
  box.className='open';
  box.innerHTML=`<div class="dh"><div><h2 id="dt">${esc(e.name||'Miner')} · history</h2><div class="addr">${esc(P.label)} · ${esc(e.addr)}</div></div><button class="ghost" id="dx" type="button">Close</button></div>
  <div class="rng" role="group" aria-label="Range">${RNG.map((r,i)=>`<button type="button" data-r="${i}" class="${i===rng?'act':''}">${r[0]}</button>`).join('')}</div>
  <div id="dchart"></div>
  <div class="dstats"><div><span>Average</span><b>${esc(fmtHR(avg))}</b></div><div><span>Max</span><b>${esc(fmtHR(mx))}</b></div><div><span>Min</span><b>${esc(fmtHR(mn))}</b></div><div><span>Points</span><b>${a.length}</b></div>${d?`<div><span>Best share</span><b>${esc(fmtDiff(d.bestever))}</b></div><div><span>Workers</span><b>${esc(d.workers??'–')}</b></div>`:''}</div>`;
  lineChart($('dchart'),a,'dtip');
}
function lineChart(box,a,tid){
  if(a.length<2){box.innerHTML='<div class="ph">Not enough points for this range yet. Keep the page open (one point every 2 minutes).</div>';return}
  const W=900,H=260,L=62,R=14,T=14,B=26,max=Math.max(...a.map(x=>x[1]))*1.15||1,t0=a[0][0],t1=a[a.length-1][0];
  const X=t=>L+(t-t0)/(t1-t0||1)*(W-L-R),Y=v=>T+(1-v/max)*(H-T-B);
  let g='';for(let i=0;i<=4;i++){const v=max*i/4,y=Y(v);g+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="var(--grid)"/><text x="${L-8}" y="${y+4}" text-anchor="end" font-size="11" fill="var(--mut)" font-family="var(--mono)">${esc(fmtHR(v))}</text>`}
  g+=`<text x="${L}" y="${H-6}" font-size="11" fill="var(--mut)">${esc(fmtTime(t0))}</text><text x="${W-R}" y="${H-6}" text-anchor="end" font-size="11" fill="var(--mut)">${esc(fmtTime(t1))}</text>`;
  const pts=a.map(x=>X(x[0]).toFixed(1)+','+Y(x[1]).toFixed(1)).join(' '),l=a[a.length-1];
  box.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Hashrate history, latest ${esc(fmtHR(l[1]))}">${g}<polygon points="${L},${H-B} ${pts} ${W-R},${H-B}" fill="var(--acc2)" opacity=".15"/><polyline points="${pts}" fill="none" stroke="var(--acc2)" stroke-width="2" stroke-linejoin="round"/><line id="dxh" y1="${T}" y2="${H-B}" stroke="var(--mut)" stroke-dasharray="3 3" style="display:none"/><circle id="ddot" r="4" fill="var(--acc2)" stroke="var(--card)" stroke-width="2" style="display:none"/><circle cx="${X(l[0])}" cy="${Y(l[1])}" r="4.5" fill="var(--acc2)" stroke="var(--card)" stroke-width="2"/><rect id="dhit" x="${L}" y="${T}" width="${W-L-R}" height="${H-T-B}" fill="transparent"/></svg><div id="${tid}"></div>`;
  const tip=$(tid),svg=box.querySelector('svg'),xh=$('dxh'),dot=$('ddot');
  $('dhit').addEventListener('pointermove',ev=>{const r=svg.getBoundingClientRect(),px=(ev.clientX-r.left)/r.width*W;let b=a[0],bd=1e9;for(const p of a){const dd=Math.abs(X(p[0])-px);if(dd<bd){bd=dd;b=p}}
    xh.setAttribute('x1',X(b[0]));xh.setAttribute('x2',X(b[0]));xh.style.display='';dot.setAttribute('cx',X(b[0]));dot.setAttribute('cy',Y(b[1]));dot.style.display='';
    tip.style.display='block';tip.style.left=(X(b[0])/W*r.width)+'px';tip.style.top=(Y(b[1])/H*r.height)+'px';tip.textContent=fmtTime(b[0])+' · '+fmtHR(b[1])});
  $('dhit').addEventListener('pointerleave',()=>{xh.style.display='none';dot.style.display='none';tip.style.display='none'});
}
function tiles(){
  const ok=list.map(e=>data[e.pool+':'+e.addr]).filter(s=>s&&s.state==='ok');
  const T=(l,v,s,hot)=>`<div class="tile${hot?' hot':''}"><span>${l}</span><b>${esc(v)}</b>${s?`<small>${esc(s)}</small>`:''}</div>`;
  if(!ok.length){$('tiles').innerHTML=T('Addresses tracked',list.length,'')+T('Online','–','')+T('Hashrate total','–','',1)+T('Best share','–','')+T('Chance / day','–','')+T('Avg. time to block','–','');return}
  const tot=ok.reduce((a,s)=>a+(s.d.hr||0),0),on=ok.filter(s=>s.d.last&&NOW()-s.d.last<6e5).length;
  const best=ok.reduce((m,s)=>Math.max(m,Number(s.d.bestever)||0),0),wk=ok.reduce((a,s)=>a+(Number(s.d.workers)||0),0);
  const o=odds(tot),h=hist.total||[];
  const pk=h.length?Math.max(...h.map(x=>x[1])):null;
  $('tiles').innerHTML=T('Online',on+'/'+ok.length,list.length+' addresses, '+wk+' workers')+T('Hashrate total',fmtHR(tot),pk?'session max '+fmtHR(pk):'',1)+T('Best share',fmtDiff(best),'all time')+T('Chance per day',o.p,'to find a block, estimate')+T('Avg. time to block',o.y,diffLive?'live difficulty':'approximate difficulty');
}

function card(e,i){
  const P=POOLS[e.pool],k=e.pool+':'+e.addr,s=data[k]||{state:'loading'};
  let pill='<span class="pill unk">loading</span>',body='';
  if(s.state==='ok'){
    const d=s.d,on=d.last&&NOW()-d.last<6e5,o=odds(d.hr);
    pill=on?'<span class="pill on">● online</span>':'<span class="pill off">○ offline</span>';
    body=`<div class="stats">
      <div><span>Hashrate (5 min)</span><b>${esc(fmtHR(d.hr))}</b></div>
      <div><span>Active workers</span><b>${esc(d.workers??'–')}</b></div>
      <div><span>Best share (all time)</span><b>${esc(fmtDiff(d.bestever))}</b></div>
      <div><span>Last share</span><b>${esc(ago(d.last))}</b></div>
      ${d.hr1d!=null?`<div><span>Hashrate (24 h)</span><b>${esc(fmtHR(d.hr1d))}</b></div>`:''}
      ${POOLS[e.pool].ck&&d.best?`<div><span>Best share, current round</span><b>${esc(fmtDiff(d.best))}</b></div>`:''}
      <div><span>Chance per day</span><b>${esc(o.p)}</b></div>
      <div><span>Avg. time / block</span><b>${esc(o.y)}</b></div>
    </div><div class="spark">${spark(hist[k])}</div>`+(d.w.length?'<div class="workers">'+d.w.map(w=>`<div><span>${esc(w.name||'worker')}</span><span class="mono">${esc(fmtHR(w.hr))} · ${esc(ago(w.last))}</span></div>`).join('')+'</div>':'');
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
      <button class="ghost ren" type="button" data-i="${i}">Rename</button><button class="del" type="button" data-i="${i}">Delete</button>
    </div>
  </article>`;
}
function render(){
  checkFound();foundBanner();tiles();bigChart();detail();
  const g=$('g');
  if(!list.length){g.innerHTML='<div class="empty">No addresses yet. Example: address <b>bc1q…</b> (the one set as user on your Bitaxe), pool <b>solo.ckpool.org</b>, name <b>Bitaxe Gamma 602</b>.</div>';$('mode').textContent='';return}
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
  const ex=POOLS[p].ck&&list.find(e=>e.addr===a&&POOLS[e.pool]&&POOLS[e.pool].ck);
  if(ex){const ok=ex.pool+':'+a,nk=p+':'+a;if(hist[ok]){hist[nk]=hist[ok];delete hist[ok];saveH();rekey(ok,nk)}if(data[ok]){data[nk]=data[ok];delete data[ok]}if(sel===ok)sel=nk;ex.pool=p;if(n)ex.name=n;save();$('msg').textContent='Server changed to '+POOLS[p].label+'. History kept.';$('a').value='';$('n').value='';render();fetchOne(ex);return}
  list.push({addr:a,pool:p,name:n});save();$('msg').textContent='';$('a').value='';$('n').value='';
  render();fetchOne(list[list.length-1]);
});
function pick(c){const k=c.dataset.k;sel=sel===k?null:k;render();if(sel)$('detail').scrollIntoView({behavior:'smooth',block:'nearest'})}
$('g').addEventListener('keydown',ev=>{if((ev.key==='Enter'||ev.key===' ')&&ev.target.classList.contains('card')){ev.preventDefault();pick(ev.target)}});
$('detail').addEventListener('click',ev=>{if(ev.target.id==='dx'){sel=null;render();return}const b=ev.target.closest('[data-r]');if(b){rng=+b.dataset.r;detail()}});
$('g').addEventListener('click',ev=>{const rn=ev.target.closest('button.ren');if(rn){ev.stopPropagation();const e=list[+rn.dataset.i],n=prompt('Miner name',e.name||'');if(n!==null){e.name=n.trim();save();render()}return}const b=ev.target.closest('button.del');if(!b){if(ev.target.closest('a'))return;const c=ev.target.closest('.card');if(c)pick(c);return}ev.stopPropagation();const e=list[+b.dataset.i];delete hist[e.pool+':'+e.addr];list.splice(+b.dataset.i,1);save();saveH();render()});
$('r').addEventListener('click',refresh);
$('found').addEventListener('click',ev=>{if(ev.target.id==='fx'){Object.keys(found).forEach(k=>{found[k].hidden=1});saveF();foundBanner()}});
$('al').addEventListener('click',async()=>{if(!('Notification' in window)){$('msg').textContent='This browser does not support notifications.';return}const p=await Notification.requestPermission();$('al').textContent=p==='granted'?'Alerts on':'Alerts blocked'});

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
const ORDER={uk:['fr','de','eu','pp','st','sc','at','br','ue','uw','sg','au','p2','kn','zs','s1','vb','lm','sp','dm'],ro:['de','eu','fr','pp','st','sc','at','br','ue','uw','sg','au','p2','kn','zs','s1','vb','lm','sp','dm']};
const LOCSUB={uk:'For a miner in the UK: France and Germany are the nearest ckpool servers, Paris slightly closer than Frankfurt.',ro:'For a miner in Romania: Germany is the nearest ckpool server, then France.'};
let loc='uk',lat={},custom=[],PH={},auto=false,timer=null;
try{loc=localStorage.getItem('mineri-solo-loc')||'uk'}catch(e){}
try{custom=JSON.parse(localStorage.getItem('mineri-solo-custom-v1')||'[]')}catch(e){}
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
function stats(id){const a=win(id,30);if(!a.length)return null;const ok=a.filter(x=>x[1]!=null).map(x=>x[1]);
  return{n:a.length,ok:ok.length,avg:ok.length?ok.reduce((p,v)=>p+v,0)/ok.length:null,med:median(ok),min:ok.length?Math.min(...ok):null,rate:ok.length/a.length}}
function rankPools(){const a=[];ALL().forEach(r=>{const st=stats(r.id);if(direct(r)&&st&&st.ok>=3&&st.rate>=0.8)a.push({r,st})});return a.sort((x,y)=>x.st.med-y.st.med).slice(0,3)}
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
let sortMode='loc';try{sortMode=localStorage.getItem('mineri-solo-sort')||'loc'}catch(e){}
function visible(){const o=ORDER[loc].filter(id=>ALL().some(r=>r.id===id)),l=o.concat(custom.map(r=>r.id).filter(id=>!o.includes(id)));
  if(sortMode!=='perf')return l;
  const key=id=>{const r=ALL().find(x=>x.id===id),st=stats(id);if(!st||st.med==null)return [2,0];return [direct(r)?0:1,st.med/Math.max(st.rate,0.05)]};
  return l.map((id,i)=>({id,i,k:key(id)})).sort((a,b)=>a.k[0]-b.k[0]||a.k[1]-b.k[1]||a.i-b.i).map(x=>x.id)}
function renderPools(){
  $('psub').textContent=LOCSUB[loc]+(sortMode==='perf'?' Sorted by performance: lowest median response time over 30 days first, pools without data last.':'');$('psort').className=sortMode==='perf'?'act':'';$('ploc').className=sortMode==='perf'?'':'act';$('loc').value=loc;$('pauto').checked=auto;
  const ids=visible(),rk=rankPools(),bp=rk[0]||null,medal={};rk.forEach((x,i)=>medal[x.r.id]=i+1);
  $('pbest').className='pbest'+(bp?'':' none');
  $('pbest').innerHTML=bp?`Top ${rk.length} servers, last 30 days (lowest median response time):<div class="top3">${rk.map((x,i)=>`<div><span class="medal m${i+1}">${i+1}</span><b>${esc(x.r.host)}:${x.r.port}</b> · median ${Math.round(x.st.med)} ms · ${Math.round(x.st.rate*100)}% ok · ${x.st.n} checks</div>`).join('')}</div>`:'The top 3 servers of the last 30 days appear after at least 3 successful checks on a pool. Open the local HTML file and turn on auto-test.';
  $('plist').innerHTML=ids.map((id,i)=>{const r=ALL().find(x=>x.id===id),l=lat[id],st=stats(id);
    const cur=!l?'':l.s==='run'?'<span class="lat unk">testing…</span>':l.s==='ok'?`<span class="lat on">● ${l.ms} ms</span>`:l.s==='blocked'?'<span class="lat unk">blocked here</span>':'<span class="lat off">no HTTPS answer</span>';
    const stl=st?`30 d: median ${st.med!=null?Math.round(st.med)+' ms':'–'} · avg ${st.avg!=null?Math.round(st.avg)+' ms':'–'} · best ${st.min!=null?st.min+' ms':'–'} · ok ${st.ok}/${st.n} (${Math.round(st.rate*100)}%)`:'No tests yet';
    return `<li><span class="rank">${i+1}</span><div><code>stratum+tcp://${esc(r.host)}:${r.port}</code>${!direct(r)?'<span class="bestb" title="This test hits the pool website, not the stratum server, so it is not comparable and is left out of the top 3">website test, not ranked</span>':''}${medal[id]?`<span class="medal m${medal[id]}" title="#${medal[id]} in the last 30 days">${medal[id]}</span>`:''}<div class="sub">${esc(r.note)}</div><div class="pst">${esc(stl)}</div></div><div class="pbtn">${cur}<button class="ghost" type="button" data-t="${esc(id)}">Test</button><button class="ghost" type="button" data-h="${esc(id)}">History</button><button class="ghost" type="button" data-c="${esc(id)}">Copy</button>${id[0]==='x'?`<button class="del" type="button" data-d="${esc(id)}">Remove</button>`:''}</div></li>`+(id===hsel?'<li class="hrow"><div id="phist"></div></li>':'')}).join('');
  histPanel();
}
let hsel=null,hdays=30;
function histPanel(){
  const box=$('phist'),r=ALL().find(x=>x.id===hsel);if(!box||!r)return
  const a=win(hsel,hdays),ok=a.filter(x=>x[1]!=null);
  const rows=a.slice(-15).reverse().map(x=>`<tr><td>${esc(fmtTime(x[0]*60000))}</td><td>${x[1]==null?'<span class="off">no answer</span>':x[1]+' ms'}</td></tr>`).join('');
  box.innerHTML=`<div class="hbox"><div class="dh" style="margin-bottom:8px"><div><b>${esc(r.host)}:${r.port}</b> · check history</div><div class="row"><div class="rng" role="group" aria-label="Range">${[[1,'24 h'],[7,'7 days'],[30,'30 days']].map(([d,l])=>`<button type="button" data-hd="${d}" class="${d===hdays?'act':''}">${l}</button>`).join('')}</div><button class="ghost" type="button" id="hx">Close</button></div></div><div id="pgc" style="position:relative"></div><table><tr><th>Time</th><th>Result</th></tr>${rows||'<tr><td colspan="2">No checks in this range yet.</td></tr>'}</table></div>`;
  pingChart($('pgc'),a);
}
function pingChart(box,a){
  const ok=a.filter(x=>x[1]!=null);
  if(a.length<2){box.innerHTML='<div class="ph">Not enough checks yet. Turn on auto-test and keep the page open.</div>';return}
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
  const vis=()=>{if(root.ownerDocument.visibilityState==='hidden')flushHist()};
  root.ownerDocument.addEventListener('visibilitychange',vis);_offs.push(()=>root.ownerDocument.removeEventListener('visibilitychange',vis));
}
boot();
return function(){_ints.forEach(function(i){window.clearInterval(i)});_offs.forEach(function(f){f()});flushHist()};
};
