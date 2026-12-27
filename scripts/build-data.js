#!/usr/bin/env node
const fs=require('fs');
const path=require('path');
const vm=require('vm');
const cp=require('child_process');

const root=path.resolve(__dirname,'..');
const corePath=path.join(__dirname,'status-core.js');
const helper=path.join(__dirname,'fetch_batch.py');
const dataDir=path.join(root,'docs','data');
fs.mkdirSync(dataDir,{recursive:true});

class GASResponse {
  constructor(x){this.x=x||{}}
  getResponseCode(){return Number(this.x.status||0)}
  getContentText(){return String(this.x.body||'')}
}
function runBatch(reqs){
  const p=cp.spawnSync('python3',[helper],{
    input:JSON.stringify(reqs),
    encoding:'utf8',
    maxBuffer:64*1024*1024,
    timeout:120000
  });
  if(p.error) throw p.error;
  if(p.status!==0) throw new Error(p.stderr||('fetch helper exit '+p.status));
  return JSON.parse(p.stdout||'[]').map(x=>new GASResponse(x));
}
function parseCsv(text){
  const rows=[]; let row=[],field='',q=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(q){
      if(c==='"' && text[i+1]==='"'){field+='"';i++}
      else if(c==='"') q=false;
      else field+=c;
    } else {
      if(c==='"') q=true;
      else if(c===','){row.push(field);field=''}
      else if(c==='\n'){row.push(field.replace(/\r$/,''));rows.push(row);row=[];field=''}
      else field+=c;
    }
  }
  if(field.length||row.length){row.push(field.replace(/\r$/,''));rows.push(row)}
  return rows;
}
const cache={get:()=>null,put:()=>{}};
const context={
  console,
  Date, JSON, Math, Number, String, Boolean, Array, Object, RegExp,
  encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isFinite,
  setTimeout, clearTimeout,
  CacheService:{getScriptCache:()=>cache},
  Utilities:{parseCsv},
  UrlFetchApp:{
    fetch:(url,opt={})=>runBatch([{url,...opt}])[0],
    fetchAll:(reqs)=>runBatch(reqs)
  }
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(corePath,'utf8'),context,{filename:'status-core.js'});

function write(name,obj){
  fs.writeFileSync(path.join(dataDir,name),JSON.stringify(obj,null,2)+'\n');
}
const dashboard=context.getDashboardData(true);

function actualProductTimeFromText(text, now=new Date()){
  const m=String(text||'').match(/\b[A-Z]{4}\d{2}\s+K[A-Z]{3}\s+(\d{2})(\d{2})(\d{2})\b/);
  if(!m)return null;
  const day=Number(m[1]), hour=Number(m[2]), minute=Number(m[3]);
  const candidates=[];
  for(const mo of [-1,0,1]){
    const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+mo,day,hour,minute,0));
    if(!isNaN(d)) candidates.push(d);
  }
  candidates.sort((a,b)=>Math.abs(a-now)-Math.abs(b-now));
  return candidates[0]||null;
}
function refreshRoutineProductsFromPages(board){
  const reqs=[], meta=[];
  const offices=Object.keys(board.offices||{});
  for(const office of offices){
    const products=board.offices[office].products||{};
    for(const key of Object.keys(products)){
      if(['TAF','NWPS','GRIDS'].includes(key)) continue;
      reqs.push({url:'https://forecast.weather.gov/product.php?site=NWS&issuedby='+encodeURIComponent(office)+'&product='+encodeURIComponent(key)+'&format=TXT&version=1&glossary=0',
        headers:{'User-Agent':'WFO-MOB-Product-Status-Board/4.0','Accept':'text/plain,text/html,*/*'}});
      meta.push({office,key});
    }
  }
  if(!reqs.length)return;
  const resps=runBatch(reqs);
  resps.forEach((r,i)=>{
    if(!r || r.getResponseCode()<200 || r.getResponseCode()>=300)return;
    const t=actualProductTimeFromText(r.getContentText(),new Date());
    if(!t)return;
    const {office,key}=meta[i], p=board.offices?.[office]?.products?.[key];
    if(!p)return;
    p.issuedAt=t.toISOString();
    const h=Math.max(0,(Date.now()-t.getTime())/3600000);
    p.ageHours=Math.round(h*10)/10;
    p.state=h>=12?'late':h>=8?'warn':'good';
    p.source='NWS Product Page';
  });
}
function parseGfePostedUtc(html,office){
  const text=String(html||'')
    .replace(/<script\b[\s\S]*?<\/script>/gi,' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi,' ')
    .replace(/<[^>]+>/g,' ')
    .replace(/&nbsp;/gi,' ')
    .replace(/&amp;/gi,'&')
    .replace(/\s+/g,' ')
    .trim();
  const re=new RegExp('(?:^|\\s)'+office+'\\s+(\\d{2})-(\\d{2})-(\\d{4})\\s+(\\d{2}):(\\d{2})\\b','i');
  const m=text.match(re);
  if(!m)return null;
  const d=new Date(Date.UTC(+m[3],+m[1]-1,+m[2],+m[4],+m[5],0));
  return isNaN(d)?null:d;
}
function refreshGridsFromGfeStatus(board){
  try{
    const r=runBatch([{url:'https://forecast.weather.gov/gfestatus.php?site=ALL',headers:{'User-Agent':'WFO-MOB-Product-Status-Board/4.4','Accept':'text/html,*/*'}}])[0];
    if(!r||r.getResponseCode()<200||r.getResponseCode()>=300)return;
    const html=r.getContentText();
    for(const office of Object.keys(board.offices||{})){
      const d=parseGfePostedUtc(html,office);
      const p=board.offices?.[office]?.products?.GRIDS;
      if(!d||!p)continue;
      p.issuedAt=d.toISOString();
      const h=Math.max(0,(Date.now()-d.getTime())/3600000);
      p.ageHours=Math.round(h*10)/10;
      p.state=h>=12?'late':h>=8?'warn':'good';
      p.source='NWS GFE Status Page · Posted UTC';
      p.sourceUrl='https://forecast.weather.gov/gfestatus.php?site=ALL';
    }
  }catch(e){}
}
refreshRoutineProductsFromPages(dashboard);
refreshGridsFromGfeStatus(dashboard);

function stripHtmlText(s){
  return String(s||'')
    .replace(/<script\b[\s\S]*?<\/script>/gi,' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi,' ')
    .replace(/<[^>]+>/g,' ')
    .replace(/&nbsp;/gi,' ')
    .replace(/&amp;/gi,'&')
    .replace(/&#39;/g,"'")
    .replace(/&quot;/gi,'"')
    .replace(/\r/g,'')
    .replace(/[ \t]+/g,' ');
}
function parseVtecZulu(s){
  const m=String(s||'').match(/^(\d{2})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/);
  if(!m || s==='000000T0000Z') return null;
  const yy=+m[1], year=yy>=70?1900+yy:2000+yy;
  const d=new Date(Date.UTC(year,+m[2]-1,+m[3],+m[4],+m[5],0));
  return isNaN(d)?null:d;
}
function productPageHazard(office,pil,text){
  const plain=stripHtmlText(text);
  const now=new Date();
  const issue=actualProductTimeFromText(plain,now);
  const re=/\/O\.([A-Z]{3})\.K([A-Z0-9]{3})\.([A-Z]{2})\.([WAYS])\.(\d{4})\.(\d{6}T\d{4}Z|000000T0000Z)-(\d{6}T\d{4}Z|000000T0000Z)\//g;
  const active=[];
  let m;
  while((m=re.exec(plain))){
    if(m[2]!==office) continue;
    const action=m[1], end=parseVtecZulu(m[7]);
    if(action==='CAN'||action==='EXP') continue;
    if(end && end.getTime()<=now.getTime()) continue;
    active.push({action,phen:m[3],sig:m[4],etn:m[5],end});
  }
  if(!active.length) return null;
  active.sort((a,b)=>(a.end?.getTime()||Infinity)-(b.end?.getTime()||Infinity));
  const earliest=active[0].end||null;
  const labels={MWW:'Marine Weather Message',CFW:'Coastal Hazard Message',NPW:'Non-Precipitation Weather Message',WSW:'Winter Weather Message',RFW:'Red Flag Warning',TCV:'Tropical Cyclone Watch/Warning',FFA:'Flood Watch'};
  return {
    office,
    product:pil,
    displayProduct:pil==='FFA'?'FAA':pil,
    event:labels[pil]||pil,
    subHazards:[],
    headline:labels[pil]||pil,
    action:active[0].action||'',
    updatedAt:issue?issue.toISOString():now.toISOString(),
    ageHours:issue?Math.max(0,(now-issue)/3600000):0,
    expiresAt:earliest?earliest.toISOString():null,
    endsAt:earliest?earliest.toISOString():null,
    expiresInMinutes:earliest?Math.round((earliest-now)/60000):null,
    areaDesc:'',
    severity:'',
    certainty:'',
    urgency:'',
    vtec:'',
    state:earliest?(((earliest-now)/3600000)<1?'late':((earliest-now)/3600000)<=3?'warn':'good'):'na',
    sourceUrl:'https://forecast.weather.gov/product.php?site=NWS&issuedby='+office+'&product='+pil+'&format=CI&version=1&glossary=0'
  };
}
function supplementHazardsFromProductPages(board){
  const reqs=[], meta=[];
  for(const office of Object.keys(board.offices||{})){
    for(const pil of ['MWW','CFW','NPW','WSW','RFW','TCV','FFA']){
      reqs.push({url:'https://forecast.weather.gov/product.php?site=NWS&issuedby='+office+'&product='+pil+'&format=TXT&version=1&glossary=0',
        headers:{'User-Agent':'WFO-MOB-Product-Status-Board/4.1','Accept':'text/plain,text/html,*/*'}});
      meta.push({office,pil});
    }
  }
  const resps=runBatch(reqs);
  resps.forEach((r,i)=>{
    if(!r || r.getResponseCode()<200 || r.getResponseCode()>=300) return;
    const {office,pil}=meta[i];
    const h=productPageHazard(office,pil,r.getContentText());
    if(!h) return;
    const arr=board.offices?.[office]?.hazards;
    if(!Array.isArray(arr)) return;
    const same=arr.find(x=>x && x.product===pil);
    if(!same) arr.push(h);
    else if(new Date(h.updatedAt)>new Date(same.updatedAt||0)){
      Object.assign(same,h);
    }
  });
  for(const office of Object.keys(board.offices||{})){
    const arr=board.offices[office].hazards||[];
    arr.sort((a,b)=>new Date(b.updatedAt||0)-new Date(a.updatedAt||0));
    if(board.offices[office].hazardMeta){
      board.offices[office].hazardMeta.source='NWS Active Alerts API + actual NWS product-page cross-check';
    }
  }
}
supplementHazardsFromProductPages(dashboard);
function hazardIdentityFinal(h){
  const v=String(h?.vtec||'');
  const m=v.match(/\.([A-Z]{2})\.([WAYS])\.(\d{4})\./i);
  if(m)return [h.product||'',m[1].toUpperCase(),m[2].toUpperCase(),m[3]].join('|');
  return [h.product||'',String(h.event||'').toUpperCase(),h.endsAt||''].join('|');
}
function mergeHazardFinal(old,h){
  if(!old)return Object.assign({},h);
  const oldT=old.updatedAt?Date.parse(old.updatedAt):0;
  const newT=h.updatedAt?Date.parse(h.updatedAt):0;
  const base=newT>=oldT?Object.assign({},h):Object.assign({},old);
  const ex=[old.expiresAt,h.expiresAt].filter(Boolean).map(Date.parse).filter(Number.isFinite);
  const en=[old.endsAt,h.endsAt].filter(Boolean).map(Date.parse).filter(Number.isFinite);
  if(ex.length)base.expiresAt=new Date(Math.min.apply(null,ex)).toISOString();
  if(en.length)base.endsAt=new Date(Math.max.apply(null,en)).toISOString();
  const areas=[old.areaDesc,h.areaDesc].filter(Boolean)
    .join('; ').split(/;\s*/).map(x=>x.trim()).filter(Boolean);
  base.areaDesc=Array.from(new Set(areas)).join('; ');
  return base;
}
function dedupeLongFusedHazards(board){
  for(const office of Object.keys(board.offices||{})){
    const arr=Array.isArray(board.offices[office].hazards)?board.offices[office].hazards:[];
    const grouped=new Map();
    for(const h of arr){
      if(!h)continue;
      const key=hazardIdentityFinal(h);
      grouped.set(key,mergeHazardFinal(grouped.get(key),h));
    }
    board.offices[office].hazards=[...grouped.values()].sort((a,b)=>new Date(b.updatedAt||0)-new Date(a.updatedAt||0));
  }
}

dedupeLongFusedHazards(dashboard);

function cleanNcoField(v){
  return String(v??'').replace(/<[^>]*>/g,'').replace(/&nbsp;|&#160;/gi,' ').replace(/\s+/g,' ').trim();
}
function cleanNcoZulu(v){
  const m=cleanNcoField(v).match(/^([01]?\d|2[0-3]):?([0-5]\d)Z?$/i);
  return m?m[1].padStart(2,'0')+m[2]:'';
}
function recentZuluDate(hhmm,now){
  if(!hhmm)return null;
  const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate(),+hhmm.slice(0,2),+hhmm.slice(2)));
  if(d>now)d.setUTCDate(d.getUTCDate()-1);
  return d;
}
function swanStatusFromJson(raw,previous={},now=new Date()){
  const rows=Array.isArray(raw)?raw:(raw?.data||raw?.rows||raw?.status||[]);
  if(!Array.isArray(rows))throw Error('Unexpected NWPS feed structure');
  const out={};
  for(const row of rows){
    const office=cleanNcoField(row?.wfo).toUpperCase();
    if(!['MOB','LIX','TAE','KEY'].includes(office))continue;
    const startZ=cleanNcoZulu(row.tstart),endZ=cleanNcoZulu(row.tstop),status=cleanNcoField(row.stat).toUpperCase();
    const active=status==='ACTIVE',old=previous[office]||{};
    if(!startZ&&!endZ)continue;
    let end=recentZuluDate(endZ,now);
    if(active){end=old.endAt?new Date(old.endAt):null;}
    else if(endZ===old.endZ&&startZ===old.startZ&&old.endAt&&!old.active)end=new Date(old.endAt);
    const start=recentZuluDate(startZ,active?now:(end||now));
    out[office]={office,startZ,endZ:active?(old.endZ||''):endZ,status,active,jobRunning:cleanNcoField(row.job),startAt:start?.toISOString()||null,endAt:end?.toISOString()||null,checkedAt:now.toISOString(),stale:false,sourceUrl:'https://www.nco.ncep.noaa.gov/status/nwps/'};
  }
  return out;
}
let previousSwan={};
try{previousSwan=JSON.parse(fs.readFileSync(path.join(dataDir,'status.json'),'utf8')).swan||{}}catch(e){}
dashboard.swan=Object.fromEntries(Object.entries(previousSwan).map(([k,v])=>[k,{...v,stale:true}]));
const nwpsUrl='https://www.nco.ncep.noaa.gov/pmb/spa/nwps/status_file.txt';
for(let attempt=0;attempt<2;attempt++){
  try{
    const rr=runBatch([{url:nwpsUrl+(attempt?'?t='+Date.now():''),headers:{'User-Agent':'Mozilla/5.0','Accept':'application/json,text/plain,*/*','Referer':'https://www.nco.ncep.noaa.gov/status/nwps/','Cache-Control':'no-cache'}}])[0];
    if(!rr||rr.getResponseCode()!==200)throw Error('HTTP '+rr?.getResponseCode());
    const parsed=swanStatusFromJson(JSON.parse(rr.getContentText().replace(/^\uFEFF/,'')),previousSwan);
    if(!Object.keys(parsed).length)throw Error('No recognized WFO rows');
    Object.assign(dashboard.swan,parsed);
    console.log('NWPS updated:',Object.keys(parsed).join(', '));
    if(['MOB','LIX','TAE','KEY'].every(k=>parsed[k]))break;
  }catch(e){console.warn('NWPS refresh failed:',e.message);}
}

write('status.json',dashboard);
for(const office of ['MOB','LIX','TAE','KEY']){
  try{write('rivers-'+office+'.json',context.getRiverData(office,true))}
  catch(e){write('rivers-'+office+'.json',{office,generatedAt:new Date().toISOString(),rivers:[],errors:[String(e&&e.stack||e)]})}
}
write('build-meta.json',{generatedAt:new Date().toISOString(),source:'GitHub Actions',version:1});
console.log('Status data generated:',new Date().toISOString());

// Triggered by source changes; scheduled workflow refreshes data every 5 minutes.
