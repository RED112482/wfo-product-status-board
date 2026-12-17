let DATA=null,mode='mob',backup='LIX',riverCache={};

function jsonp(api,params={}){
  let url;
  if(api==='dashboard') url='data/status.json';
  else if(api==='rivers') url='data/rivers-'+String(params.office||'').toUpperCase()+'.json';
  else return Promise.reject(new Error('Unknown local data request: '+api));
  const sep=url.includes('?')?'&':'?';
  return fetch(url+sep+'t='+Date.now(),{cache:'no-store'})
    .then(r=>{if(!r.ok)throw new Error('Live data file unavailable ('+r.status+')');return r.json()});
}
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function openUrl(u){if(u)window.open(u,'_blank','noopener')}
function fmt(d){if(!d)return '—';d=new Date(d);return new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(d)}
function fmtZ(d){if(!d)return '—';d=new Date(d);return String(d.getUTCMonth()+1).padStart(2,'0')+'/'+String(d.getUTCDate()).padStart(2,'0')+' '+String(d.getUTCHours()).padStart(2,'0')+String(d.getUTCMinutes()).padStart(2,'0')+'z'}
function age(d){if(!d)return '—';let m=Math.max(0,Math.floor((Date.now()-new Date(d))/60000));if(m<60)return m+'m';let h=Math.floor(m/60);return h<24?h+'h '+m%60+'m':Math.floor(h/24)+'d '+h%24+'h'}
function until(d){if(!d)return 'expiration unavailable';let m=Math.ceil((new Date(d)-Date.now())/60000);if(m<=0)return 'expired';if(m<60)return m+'m until drop-off';let h=Math.floor(m/60),r=m%60;return h+'h '+r+'m until drop-off'}
function productAgeState(d){
  if(!d)return 'na';
  const h=(Date.now()-new Date(d).getTime())/3600000;
  if(!Number.isFinite(h))return 'na';
  if(h>=12)return 'late';
  if(h>=8)return 'warn';
  return 'good';
}
function hazardDropoffState(d){
  if(!d)return 'na';
  const h=(new Date(d).getTime()-Date.now())/3600000;
  if(!Number.isFinite(h))return 'na';
  if(h<1)return 'late';
  if(h<=3)return 'warn';
  return 'good';
}
function setMode(m){mode=m;document.getElementById('mobTab').classList.toggle('active',m==='mob');document.getElementById('backupTab').classList.toggle('active',m==='backup');render()}
function setBackup(id){backup=id;render()}
function loadData(force=false){
  document.getElementById('updated').textContent='Refreshing…';
  jsonp('dashboard',{force:force?1:0}).then(d=>{DATA=d;render()}).catch(e=>{document.getElementById('content').innerHTML='<div class="panel loading">'+esc(e.message)+'</div>';document.getElementById('updated').textContent='Refresh failed'});
}
function render(){
  if(!DATA)return;
  document.getElementById('updated').innerHTML='Updated '+fmt(DATA.generatedAt)+'<br>'+age(DATA.generatedAt)+' ago';
  const bt=document.getElementById('backupTabs');
  if(mode==='backup'){
    const ids=DATA.backups||['LIX','TAE','KEY']; bt.classList.remove('hidden');
    bt.innerHTML=ids.map(x=>'<button class="'+(backup===x?'active':'')+'" onclick="setBackup(\''+x+'\')">'+x+'</button>').join('');
  } else bt.classList.add('hidden');
  const id=mode==='mob'?'MOB':backup, o=DATA.offices?.[id];
  document.getElementById('content').innerHTML=o?officeHtml(o):'<div class="panel loading">No office data.</div>';
  loadRivers(id);
  refreshVisibleProductsLive(id);
  refreshVisibleGridLive(id);
  refreshVisibleHazardsLive(id);
  refreshRcmosLive(id);
}
function officeHtml(o){
  const products=(DATA.productOrder||Object.keys(o.products||{})).filter(k=>!['TAF','NWPS'].includes(k)).map(k=>productCard(o.products?.[k],k)).join('');
  const tafs=Object.entries(o.tafs||{}).map(([id,t])=>tafCard(id,t)).join('');
  const rvf=(o.rvf||[]).map(statusCard).join('');
  const radars=(o.radars||[]).map(radarCard).join('');
  const nwr=(o.nwr||[]).map(nwrCard).join('');
  const swan=DATA?.swan?.[o.id]||null;
  const rcmos=DATA?.rcmos?.[o.id]||null;
  const left=
    hazardPanel(o)+
    '<div class="status-pair">'+
      section('NWPS Status','CRON 0620Z / 1820Z','<div id="swan-'+esc(o.id)+'">'+swanCard(swan,o.id)+'</div>')+
      section('RCMOS','00Z / 12Z guidance','<div id="rcmos-'+esc(o.id)+'">'+rcmosCard(rcmos,o.id)+'</div>')+
    '</div>'+
    section('Radar Status','NWS radar status / latency','<div class="grid">'+radars+'</div>');
  const right=
    section('Products','Last issuance / update','<div class="grid products">'+products+'</div>')+
    section('TAF Monitor','Cycle-aware status','<div class="grid">'+tafs+'</div>')+
    section('River Forecast Product Status','LMRFC / SERFC RVF guidance','<div class="grid">'+rvf+'</div>');
  return '<div class="office-head"><div><div class="office-id">WFO '+esc(o.id)+'</div><div class="office-name">'+esc(o.name)+'</div></div></div>'+
    '<div class="dashboard-grid"><div class="dashboard-left">'+left+'</div><div class="dashboard-right">'+right+'</div></div>'+
    section('NOAA Weather Radio','Official NWR status + local PNS cross-check','<div class="grid nwr-wide">'+nwr+'</div>')+
    '<div id="rivers-'+esc(o.id)+'">'+section('Rivers','NWPS current stage + RVF forecast stage','<div class="loading">Loading rivers…</div>')+'</div>';
}
function section(a,b,body){return '<section class="panel"><div class="section-title"><span>'+a+'</span>'+(b?'<span class="muted">'+b+'</span>':'')+'</div>'+body+'</section>'}
function productCard(p,key){
  if(!p)return '<div class="card na"><div><div class="name">'+esc(key)+'</div><div class="small">No data</div></div></div>';
  const state=productAgeState(p.issuedAt);
  return '<div class="card product-card '+esc(state)+'" data-product-key="'+esc(key)+'" onclick="openUrl(\''+esc(p.sourceUrl||'')+'\')"><div><div class="name">'+esc(p.label||key)+'</div><div class="small product-age">'+esc(p.issuedAt?age(p.issuedAt)+' old':'No timestamp')+'</div></div><div class="product-issued">'+esc(p.issuedAt?fmtZ(p.issuedAt):'—')+'</div></div>'
}
function parseWmoTime(text){
  const m=String(text||'').match(/\b[A-Z]{4}\d{2}\s+K[A-Z]{3}\s+(\d{2})(\d{2})(\d{2})\b/);
  if(!m)return null;
  const now=new Date(), day=+m[1], hour=+m[2], minute=+m[3], arr=[];
  for(const mo of [-1,0,1]){const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+mo,day,hour,minute));if(!isNaN(d))arr.push(d)}
  arr.sort((a,b)=>Math.abs(a-now)-Math.abs(b-now)); return arr[0]||null;
}
async function refreshVisibleProductsLive(office){
  const o=DATA?.offices?.[office];
  if(!o)return;
  const keys=Object.keys(o.products||{}).filter(k=>!['TAF','NWPS','GRIDS'].includes(k));
  await Promise.allSettled(keys.map(async key=>{
    let bestMs=0;
    try{
      const page='https://forecast.weather.gov/product.php?site=NWS&issuedby='+encodeURIComponent(office)+'&product='+encodeURIComponent(key)+'&format=TXT&version=1&glossary=0';
      const pr=await fetch(page,{cache:'no-store'});
      if(pr.ok){const t=parseWmoTime(await pr.text());if(t)bestMs=t.getTime()}
    }catch(e){}
    if(!bestMs){
      try{
        const url='https://api.weather.gov/products/types/'+encodeURIComponent(key)+'/locations/'+encodeURIComponent(office);
        const r=await fetch(url,{cache:'no-store',headers:{'Accept':'application/ld+json, application/json'}});
        if(r.ok){
          const j=await r.json(), arr=j['@graph']||j.products||j.items||[];
          for(const item of (Array.isArray(arr)?arr:[])){
            const raw=item?.issuanceTime||item?.issueTime||item?.generatedAt, ms=raw?Date.parse(raw):NaN;
            if(Number.isFinite(ms)&&ms>bestMs)bestMs=ms;
          }
        }
      }catch(e){}
    }
    if(!bestMs)return;
    const p=o.products[key], current=p?.issuedAt?Date.parse(p.issuedAt):0;
    if(bestMs<=current)return;
    p.issuedAt=new Date(bestMs).toISOString();
    p.state=productAgeState(p.issuedAt);
    updateProductCardLive(key,p);
  }));
}
function updateProductCardLive(key,p){
  const el=document.querySelector('.product-card[data-product-key="'+CSS.escape(String(key))+'"]');
  if(!el)return;
  el.classList.remove('good','warn','late','na');
  el.classList.add(productAgeState(p.issuedAt));
  const a=el.querySelector('.product-age');
  const t=el.querySelector('.product-issued');
  if(a)a.textContent=p.issuedAt?age(p.issuedAt)+' old':'No timestamp';
  if(t)t.textContent=p.issuedAt?fmtZ(p.issuedAt):'—';
}
function parseGfePostedUtcBrowser(html,office){
  const text=String(html||'')
    .replace(/<script\b[\s\S]*?<\/script>/gi,' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi,' ')
    .replace(/<[^>]+>/g,' ')
    .replace(/&nbsp;/gi,' ')
    .replace(/&amp;/gi,'&')
    .replace(/\s+/g,' ')
    .trim();
  const m=text.match(new RegExp('(?:^|\\s)'+office+'\\s+(\\d{2})-(\\d{2})-(\\d{4})\\s+(\\d{2}):(\\d{2})\\b','i'));
  if(!m)return null;
  const d=new Date(Date.UTC(+m[3],+m[1]-1,+m[2],+m[4],+m[5],0));
  return isNaN(d)?null:d;
}
async function refreshVisibleGridLive(office){
  try{
    const r=await fetch('https://forecast.weather.gov/gfestatus.php?site=ALL&t='+Date.now(),{cache:'no-store'});
    if(!r.ok)return;
    const d=parseGfePostedUtcBrowser(await r.text(),office);
    const p=DATA?.offices?.[office]?.products?.GRIDS;
    if(!d||!p)return;
    const ms=d.getTime(),current=p.issuedAt?Date.parse(p.issuedAt):0;
    if(ms<current)return;
    p.issuedAt=d.toISOString();
    p.state=productAgeState(p.issuedAt);
    updateProductCardLive('GRIDS',p);
  }catch(e){}
}

function currentOffice(){return mode==='mob'?'MOB':backup}

function tafCard(id,t){
  return '<div class="card taf '+esc(t?.state||'na')+'" onclick="openUrl(\''+esc(t?.sourceUrl||'')+'\')"><div class="name">'+esc(id)+'</div><div class="mini">'+esc(t?.status||t?.label||'No data')+'</div><div class="small">'+esc(t?.issuedAt?fmtZ(t.issuedAt):'—')+'</div></div>'
}
function statusCard(r){
  return '<div class="card status '+esc(r?.state||'na')+'" onclick="openUrl(\''+esc(r?.sourceUrl||'')+'\')"><div class="name">'+esc(r?.pil||r?.label||'RVF')+'</div><div class="mini">'+esc(r?.rfc||'')+'</div><div class="small">'+esc(r?.issuedAt?fmtZ(r.issuedAt)+' · '+age(r.issuedAt)+' old':r?.note||'No data')+'</div></div>'
}
function radarDisplayId(r){
  const id=String(r?.id||'Radar').toUpperCase();
  return r?.type==='TDWR'&&/^KT[A-Z0-9]{3}$/.test(id)?id.slice(1):id;
}
function radarCard(r){
  const lag=r?.latencySeconds==null?'Latency unavailable':Math.round(r.latencySeconds)+'s latency';
  return '<div class="card status '+esc(r?.state||'na')+'" onclick="openUrl(\''+esc(r?.liveUrl||r?.sourceUrl||'')+'\')"><div class="name">'+esc(radarDisplayId(r))+'</div><div class="mini">'+esc(r?.status||r?.type||'')+'</div><div class="small">'+esc(lag)+'</div></div>'
}
function nwrCard(r){
  return '<div class="card status '+esc(r?.state||'na')+'" onclick="openUrl(\''+esc(r?.outageUrl||r?.sourceUrl||'')+'\')"><div class="name">'+esc(r?.id||'NWR')+'</div><div class="mini">'+esc((r?.mhz||'')+(r?.mhz?' MHz · ':'')+(r?.status||''))+'</div><div class="small">'+esc(r?.name||r?.source||'')+'</div></div>'
}
function hazardPanel(o){
  const list=o.hazards||[];
  if(o.hazardMeta && o.hazardMeta.ok===false)return section('Long-Fused Hazards','', '<div class="loading">Hazard status unavailable.</div>');
  if(!list.length)return section('Long-Fused Hazards','', '<div id="hazards-live"><div class="clear">● No active long-fused hazards</div></div>');
  const cards=list.map(h=>{
    const code=h.displayProduct||h.product||'';
    const state=hazardDropoffState(h.expiresAt);
    return '<div class="card hazard '+esc(state)+'" onclick="openUrl(\''+esc(h.sourceUrl||'')+'\')"><div class="hazard-head"><div class="name">'+esc(h.event||h.headline||code)+'</div><span class="pill">'+esc(code+(h.action?' · '+h.action:''))+'</span></div><div class="hazard-time">Expires '+esc(fmtZ(h.expiresAt))+' · '+esc(until(h.expiresAt))+'</div><div class="status-time">Updated '+esc(fmtZ(h.updatedAt))+(h.endsAt?' · Hazard valid until '+esc(fmtZ(h.endsAt)):'')+'</div></div>';
  }).join('');
  return section('Long-Fused Hazards · '+list.length,'','<div class="hazards" id="hazards-live">'+cards+'</div>');
}
function arr(v){return Array.isArray(v)?v:(v==null?[]:[v])}
function parseVtecEnd(v){
  const m=String(v||'').match(/-(\d{6}T\d{4}Z|000000T0000Z)\//i);
  if(!m||m[1]==='000000T0000Z')return null;
  const x=m[1].match(/^(\d{2})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/);
  if(!x)return null;
  const yy=+x[1], year=yy>=70?1900+yy:2000+yy;
  const d=new Date(Date.UTC(year,+x[2]-1,+x[3],+x[4],+x[5]));
  return isNaN(d)?null:d.toISOString();
}
function liveHazardFromFeature(feature,office){
  const p=feature?.properties||{}, params=p.parameters||{};
  const awips=arr(params.AWIPSidentifier||params.AWIPSIdentifier||params.awipsidentifier).map(x=>String(x||'').toUpperCase());
  const ident=awips.find(x=>/^[A-Z]{3}[A-Z0-9]{3}$/.test(x)&&x.slice(3)===office);
  if(!ident)return null;
  const pil=ident.slice(0,3);
  if(!['NPW','FFA','MWW','WSW','CFW','RFW','TCV'].includes(pil))return null;
  const event=String(p.event||'');
  if(/Tornado Warning|Severe Thunderstorm Warning|Flash Flood Warning|Special Marine Warning|Snow Squall Warning|Dust Storm Warning/i.test(event))return null;
  const vtecs=arr(params.VTEC||params.vtec);
  const vtec=String(vtecs[0]||'');
  const vm=vtec.match(/\/O\.([A-Z]{3})\./i);
  const action=vm?vm[1].toUpperCase():'';
  if(['CAN','EXP'].includes(action))return null;
  const expires=p.expires||p.ends||null;
  if(expires && new Date(expires).getTime()<=Date.now())return null;
  return {
    office,product:pil,displayProduct:pil==='FFA'?'FAA':pil,
    event:pil==='CFW'?'Coastal Hazard Message':(event||pil),
    headline:String(p.headline||event||pil),
    action,
    updatedAt:p.sent||p.effective||p.onset||null,
    expiresAt:expires,
    endsAt:parseVtecEnd(vtec)||(p.ends||p.expires||null),
    areaDesc:String(p.areaDesc||''),
    vtec,
    sourceUrl:'https://forecast.weather.gov/product.php?site=NWS&issuedby='+office+'&product='+pil+'&format=CI&version=1&glossary=0'
  };
}
function mergeLiveHazards(features,office){
  const found=[];
  for(const f of features||[]){
    const h=liveHazardFromFeature(f,office);
    if(h)found.push(h);
  }
  const grouped=new Map();
  for(const h of found){
    let key;
    if(h.product==='CFW') key='CFW';
    else{
      const track=(h.vtec.match(/\.([A-Z]{2})\.([WAYS])\.(\d{4})\./i)||[]).slice(1).join('.');
      key=[h.product,track||h.event,h.endsAt||'',h.areaDesc||''].join('|');
    }
    const old=grouped.get(key);
    if(!old||new Date(h.updatedAt||0)>new Date(old.updatedAt||0)) grouped.set(key,h);
    else if(old&&h.product==='CFW'){
      const ex=[old.expiresAt,h.expiresAt].filter(Boolean).sort((a,b)=>new Date(a)-new Date(b));
      if(ex.length)old.expiresAt=ex[0];
      const en=[old.endsAt,h.endsAt].filter(Boolean).sort((a,b)=>new Date(b)-new Date(a));
      if(en.length)old.endsAt=en[0];
      if(h.areaDesc&&!old.areaDesc.includes(h.areaDesc))old.areaDesc=[old.areaDesc,h.areaDesc].filter(Boolean).join('; ');
    }
  }
  return [...grouped.values()].sort((a,b)=>new Date(a.expiresAt||0)-new Date(b.expiresAt||0));
}
function hazardCardsHtml(list){
  if(!list.length)return '<div class="clear">● No active long-fused hazards</div>';
  return list.map(h=>{
    const code=h.displayProduct||h.product||'';
    const state=hazardDropoffState(h.expiresAt);
    return '<div class="card hazard '+esc(state)+'" onclick="openUrl(\''+esc(h.sourceUrl||'')+'\')"><div class="hazard-head"><div class="name">'+esc(h.event||h.headline||code)+'</div><span class="pill">'+esc(code+(h.action?' · '+h.action:''))+'</span></div><div class="hazard-time">Expires '+esc(fmtZ(h.expiresAt))+' · '+esc(until(h.expiresAt))+'</div><div class="status-time">Updated '+esc(fmtZ(h.updatedAt))+(h.endsAt?' · Hazard valid until '+esc(fmtZ(h.endsAt)):'')+'</div></div>';
  }).join('');
}
async function refreshVisibleHazardsLive(office){
  try{
    const r=await fetch('https://api.weather.gov/alerts/active?status=actual',{cache:'no-store',headers:{'Accept':'application/geo+json, application/json'}});
    if(!r.ok)return;
    const j=await r.json();
    const list=mergeLiveHazards(j.features||[],office);
    const o=DATA?.offices?.[office];
    if(o)o.hazards=list;
    const el=document.getElementById('hazards-live');
    if(el)el.innerHTML=hazardCardsHtml(list);
  }catch(e){}
}

function stripInlineHtml(v){
  return String(v??'')
    .replace(/<br\s*\/?>/gi,' ')
    .replace(/<[^>]+>/g,'')
    .replace(/&nbsp;/gi,' ')
    .replace(/&amp;/gi,'&')
    .replace(/&lt;/gi,'<')
    .replace(/&gt;/gi,'>')
    .replace(/&quot;/gi,'"')
    .replace(/&#39;/gi,"'")
    .replace(/\s+/g,' ')
    .trim();
}
function cleanZuluField(v){
  const s=stripInlineHtml(v);
  const m=s.match(/(?:^|\D)(\d{4})(?:Z)?(?:\D|$)/);
  return m?m[1]:s;
}
function rcmosConfig(office){
  return {
    MOB:{available:true,station:'MOBA'},
    TAE:{available:true,station:'TAEA'},
    LIX:{available:false,station:''},
    KEY:{available:false,station:''}
  }[office]||{available:false,station:''};
}
function parseRcmosUpdatedNote(text){
  const s=String(text||'').replace(/<[^>]+>/g,' ').replace(/&nbsp;/gi,' ').replace(/\s+/g,' ').trim();
  const m=s.match(/data below was last updated at\s+(00|12)Z\s+([A-Za-z]+),\s+([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})/i);
  if(!m)return null;
  const cycle=m[1]+'Z';
  const dateText=m[3]+' '+m[4]+', '+m[5];
  const d=new Date(dateText+' '+m[1]+':00:00 UTC');
  return {cycle,dateText,updatedAt:isNaN(d)?null:d.toISOString()};
}
function rcmosState(r){
  if(!r||!r.updatedAt)return 'na';
  const h=(Date.now()-new Date(r.updatedAt).getTime())/3600000;
  if(!Number.isFinite(h))return 'na';
  if(h<18)return 'good';
  if(h<30)return 'warn';
  return 'late';
}
function rcmosCard(r,office){
  const cfg=rcmosConfig(office);
  if(!cfg.available){
    return '<div class="card status na rcmos-card"><div class="name">RCMOS · '+esc(office)+'</div><div class="mini">Not configured for this WFO</div></div>';
  }
  const url='https://rcmos.mdl.nws.noaa.gov/rcmosplots.php?&sta='+cfg.station;
  if(!r||!r.updatedAt){
    return '<div class="card status na rcmos-card" onclick="openUrl(\''+esc(url)+'\')"><div class="name">RCMOS · '+esc(office)+'</div><div class="mini">Update time unavailable</div><div class="small">00Z / 12Z guidance · click for plots</div></div>';
  }
  const state=rcmosState(r);
  return '<div class="card status '+esc(state)+' rcmos-card" onclick="openUrl(\''+esc(url)+'\')"><div class="name">RCMOS · '+esc(office)+'</div><div class="mini">Latest '+esc(r.cycle||'—')+' run</div><div class="status-time">Updated '+esc(r.dateText||fmtZ(r.updatedAt))+'</div><div class="small">'+esc(age(r.updatedAt))+' old</div></div>';
}
async function refreshRcmosLive(office){
  const cfg=rcmosConfig(office);
  if(!cfg.available)return;
  const url='https://rcmos.mdl.nws.noaa.gov/rcmosplots.php?&sta='+cfg.station;
  try{
    const r=await fetch(url+'&t='+Date.now(),{cache:'no-store',credentials:'include'});
    if(!r.ok)return;
    const parsed=parseRcmosUpdatedNote(await r.text());
    if(!parsed)return;
    if(!DATA.rcmos)DATA.rcmos={};
    DATA.rcmos[office]={office,...parsed,plotUrl:url};
    const el=document.getElementById('rcmos-'+office);
    if(el)el.innerHTML=rcmosCard(DATA.rcmos[office],office);
  }catch(e){}
}

function swanAgeState(s){
  if(!s)return 'na';
  if(s.active)return 'warn';
  const mins=s.endAgeMinutes;
  if(mins==null)return 'na';
  if(mins<480)return 'good';
  if(mins<720)return 'warn';
  return 'late';
}
function swanCard(s,office){
  const base='https://www.nco.ncep.noaa.gov/status/nwps/';
  if(!s)return '<div class="card status na swan-card" onclick="openUrl(\''+base+'\')"><div class="name">NWPS · '+esc(office)+'</div><div class="mini">No status data</div><div class="small">CRON 0620Z / 1820Z</div></div>';
  const state=swanAgeState(s);
  const icon=s.active?'<span class="swan-pulse" title="NWPS run active"></span>':(s.endAgeMinutes!=null&&s.endAgeMinutes<180?'<span class="swan-check" title="New data returned">✓</span>':'');
  const headline=s.active?'DATA SENT · RUN ACTIVE':(s.endAgeMinutes!=null&&s.endAgeMinutes<180?'NEW DATA RETURNED':'LAST RUN COMPLETE');
  const sent=s.startZ?esc(cleanZuluField(s.startZ))+'Z':'—';
  const returned=s.endZ?esc(cleanZuluField(s.endZ))+'Z':'—';
  const ageText=s.active?(s.jobRunning?'Running: '+esc(s.jobRunning):'Run in progress'):(s.endAgeMinutes!=null?(s.endAgeMinutes<60?s.endAgeMinutes+'m since return':Math.floor(s.endAgeMinutes/60)+'h '+(s.endAgeMinutes%60)+'m since return'):'');
  const runUrl=s.runInfoUrl||base;
  return '<div class="card status '+esc(state)+' swan-card" onclick="openUrl(\''+esc(runUrl)+'\')"><div class="swan-title"><div class="name">NWPS · '+esc(office)+'</div>'+icon+'</div><div class="mini">'+esc(headline)+'</div><div class="swan-times"><span><b>Last sent</b> '+sent+'</span><span><b>Last returned</b> '+returned+'</span></div>'+(ageText?'<div class="small">'+ageText+'</div>':'')+'<div class="small swan-cron">CRON 0620Z / 1820Z</div></div>';
}
function loadRivers(id){
  if(riverCache[id]){drawRivers(id,riverCache[id]);return}
  jsonp('rivers',{office:id}).then(d=>{riverCache[id]=d;drawRivers(id,d)}).catch(e=>{const el=document.getElementById('rivers-'+id);if(el)el.innerHTML=section('Rivers','Load failed','<div class="loading">'+esc(e.message)+'</div>')});
}
function drawRivers(id,d){
  const el=document.getElementById('rivers-'+id);if(!el)return;
  const rows=(d?.rivers||[]).map(r=>'<tr class="river-row" onclick="showHydro(\''+esc(r.id)+'\',\''+esc(r.name)+'\',\''+esc(r.hydrographUrl||'')+'\')"><td><span class="warnflag '+(r.newRvfGuidance?'guidance':r.floodWarning?.active?'active':r.warningCheck==='missing'?'missing':'')+'"></span><b>'+esc(r.name)+'</b><div class="small">'+esc(r.id)+(r.rfc?' · '+esc(r.rfc):'')+'</div></td><td>'+stage(r.observed,r.unit,r.observedCategory)+'<div class="small">'+esc(r.observedTime?fmtZ(r.observedTime):'—')+'</div></td><td>'+stage(r.forecast,r.unit,r.forecastCategory)+'<div class="small">'+esc(r.forecastTime?fmtZ(r.forecastTime):'Latest RVF')+'</div></td><td>'+thresholds(r.thresholds,r.unit)+'</td><td>'+warningText(r)+'</td></tr>').join('');
  const body=rows?'<div class="river-wrap"><table><thead><tr><th>River / Gauge</th><th>Current Stage</th><th>Forecast Stage</th><th>Flood Categories</th><th>River Flood Warning</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<div class="loading">No river gauges returned.</div>';
  el.innerHTML=section('Rivers · '+(d?.rivers?.length||0),(d?.discoverySource||'RVF / NWPS'),body);
}
function stage(v,u,c){if(v==null||!isFinite(Number(v)))return '<span class="stage cat-na">No data</span>';return '<span class="stage cat-'+esc(c||'na')+'">'+Number(v).toFixed(Math.abs(Number(v))>=100?0:1)+' '+esc(unit(u))+'</span>'}
function unit(u){u=String(u||'ft').toLowerCase();return u.includes('foot')||u.includes('feet')||u==='ft'?'ft':u.replace(/^.*:/,'')}
function thresholds(t,u){if(!t)return '—';let a=[];if(t.action!=null)a.push('A '+t.action);if(t.minor!=null)a.push('Min '+t.minor);if(t.moderate!=null)a.push('Mod '+t.moderate);if(t.major!=null)a.push('Maj '+t.major);return esc(a.join(' · ')+' '+unit(u))}
function warningText(r){
  const w=r.floodWarning||{};
  const rvfFlag=r.newRvfGuidance?'<div class="rvf-guidance-flag">⚠ NEW RVF GUIDANCE</div><div class="small">RVF '+esc(fmtZ(r.productIssuedAt))+' is newer than river product '+esc(fmtZ(w.lastUpdated))+'</div>':'';
  if(r.warningCheck==='missing')return '<b>CHECK WARNING</b><div class="small">At/above Minor with no active warning</div>'+rvfFlag;
  if(w.active)return '<b>ACTIVE · '+esc([w.productType,w.action].filter(Boolean).join(' '))+'</b><div class="small">Updated '+esc(fmtZ(w.lastUpdated))+' · Ends '+esc(fmtZ(w.expiresAt))+'</div>'+rvfFlag;
  return '<span class="muted">No active warning</span>';
}
function showHydro(id,name,url){const m=document.getElementById('modal'),img=document.getElementById('modalImg');document.getElementById('modalTitle').textContent=name||id;document.getElementById('modalSub').textContent=id+' · NOAA/NWPS latest forecast';img.src=(url||('https://water.noaa.gov/resources/hydrographs/'+String(id).toLowerCase()+'_hg.png'))+'?t='+Date.now();document.getElementById('modalNote').textContent='Click outside or × to close.';m.classList.add('show')}
function closeModal(){document.getElementById('modal').classList.remove('show');document.getElementById('modalImg').src=''}
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModal()});
loadData(false);
setInterval(()=>loadData(false),Number(window.STATUS_BOARD_CONFIG?.REFRESH_MS)||120000);
setInterval(()=>refreshVisibleProductsLive(currentOffice()),60000);
setInterval(()=>refreshVisibleGridLive(currentOffice()),60000);
setInterval(()=>refreshVisibleHazardsLive(currentOffice()),60000);
setInterval(()=>refreshRcmosLive(currentOffice()),60000);
