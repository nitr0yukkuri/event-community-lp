// Manual opt-in per exact official HTTPS origin + approved path prefix. No generic proxy.
import {officialUrl} from '../catalog/domain.mjs';
const MAX_BYTES=512*1024,MAX_SCRIPTS=32;
function rules(raw){
 if(typeof raw!=='string'||raw.length>12000)return [];
 let parsed;try{parsed=JSON.parse(raw);}catch{return [];}
 if(!Array.isArray(parsed)||parsed.length>30)return [];
 return parsed.filter(r=>{
  if(!r||typeof r.origin!=='string'||typeof r.pathPrefix!=='string'||r.pathPrefix.length>300)return false;
  try{const u=new URL(officialUrl(r.origin));return u.origin===r.origin&&u.pathname==='/'&&r.pathPrefix.startsWith('/')&&!r.pathPrefix.includes('?')&&!r.pathPrefix.includes('#')&&!r.pathPrefix.includes('%')&&!r.pathPrefix.includes('..');}catch{return false;}
 });
}
export function allowedSource(raw,policy){
 const url=new URL(officialUrl(raw));
 if(url.search||/%2f|%5c|%2e/i.test(url.pathname))throw Error('source path not permitted');
 const allowed=rules(policy).some(r=>url.origin===r.origin&&(r.pathPrefix==='/'||url.pathname===r.pathPrefix.replace(/\/$/,'')||url.pathname.startsWith(r.pathPrefix.endsWith('/')?r.pathPrefix:r.pathPrefix+'/')));
 if(!allowed)throw Error('source not allowlisted');
 url.hash='';return url.href;
}
async function boundedText(response){
 const len=response.headers.get('content-length');if(len&&Number(len)>MAX_BYTES)throw Error('source too large');
 const reader=response.body?.getReader();if(!reader)throw Error('empty response');
 let total=0;const decoder=new TextDecoder();let body='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BYTES){await reader.cancel();throw Error('source too large');}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}
 finally{reader.releaseLock();}
 return body;
}
export class SourceError extends Error {
 constructor(code,retryable=false,retryAfterMs=0){super(code);this.code=code;this.retryable=retryable;this.retryAfterMs=retryAfterMs;}
}
export function retryDelay(value,now=Date.now()){
 if(!value)return 0;
 const n=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-now;
 return Number.isFinite(n)?Math.max(0,Math.min(86400000,n)):0;
}
export async function fetchOfficial(raw,policy,request=fetch){
 let url;try{url=allowedSource(raw,policy);}catch{throw new SourceError('invalid_source');}
 // connpass terms prohibit non-API crawling. An allowlist entry is not a
 // substitute for an approved API integration; do not send the request.
 const host=new URL(url).hostname.toLowerCase().replace(/\.+$/,'');
 if(host==='connpass.com'||host.endsWith('.connpass.com'))throw new SourceError('unsupported');
 let response;try{response=await request(url,{method:'GET',redirect:'manual',headers:{Accept:'text/html, application/xhtml+xml, application/json','User-Agent':'EventCommunityPublisher/0.1 (manual review)'},signal:AbortSignal.timeout(6000)});}catch{throw new SourceError('unavailable',true);}
 if(!response.ok){void response.body?.cancel().catch(()=>{});throw new SourceError(response.status===429?'rate_limited':response.status===404?'not_found':response.status===401||response.status===403?'forbidden':response.status>=500?'unavailable':'unsupported',response.status===429||response.status>=500,retryDelay(response.headers.get('retry-after')));}
 const type=(response.headers.get('content-type')??'').toLowerCase().split(';')[0].trim();
 if(!['text/html','application/xhtml+xml','application/json','application/ld+json'].includes(type))throw new SourceError('unsupported');
 try{return {url,text:await boundedText(response)};}catch(e){throw new SourceError(e?.message==='source too large'?'too_large':'unavailable',e?.message!=='source too large');}
}
const short=(v,max=300)=>typeof v==='string'&&v.length<=max?v:null;
const isEvent=v=>[v].flat().some(t=>typeof t==='string'&&/(^|\/)(Event|BusinessEvent|EducationEvent|SocialEvent|Festival)$/.test(t));
export function extractCandidates(body,source){
 // Conservative parser: JSON-LD is data only, never execute HTML or follow nested URLs.
 if(typeof body!=='string'||body.length>MAX_BYTES)return [];
 const roots=[];
 if(/^\s*[\[{]/.test(body)){try{roots.push(JSON.parse(body));}catch{}}
 else{
  const html=body.replace(/<!--[\s\S]*?-->/g,'');
  const re=/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;let match;let n=0;
  while((match=re.exec(html))!==null&&n++<MAX_SCRIPTS){
   if(!/\btype\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json(?:\s|$))/i.test(match[1]))continue;
   try{roots.push(JSON.parse(match[2]));}catch{}
  }
 }
 const out=[],stack=roots.map(v=>({v,depth:0}));let inspected=0;
 while(stack.length&&inspected++<300&&out.length<10){
  const {v,depth}=stack.pop();if(!v||typeof v!=='object'||depth>8)continue;
  if(Array.isArray(v)){for(const item of v.slice(0,50))stack.push({v:item,depth:depth+1});continue;}
  if(isEvent(v['@type']))out.push({name:short(v.name),description:short(v.description,2000),start:short(v.startDate,80),end:short(v.endDate,80),eventStatus:short(v.eventStatus),venue_name:short(v.location?.name),organizer:short(v.organizer?.name),attendance_mode:short(v.eventAttendanceMode),offer_price:typeof v.offers?.price==='number'&&Number.isFinite(v.offers.price)?String(v.offers.price):short(v.offers?.price,80),offer_currency:short(v.offers?.priceCurrency,10),source});
  for(const key of ['@graph','mainEntity','itemListElement','item','subEvent'])if(v[key])stack.push({v:v[key],depth:depth+1});
 }
 return out;
}
