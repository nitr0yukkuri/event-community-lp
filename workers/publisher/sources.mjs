// Manual opt-in per exact official HTTPS origin + approved path prefix. No generic proxy.
import {officialUrl} from '../../shared/catalog/domain.mjs';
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
export async function fetchOfficial(raw,policy,request=fetch){
 const url=allowedSource(raw,policy);
 const response=await request(url,{method:'GET',redirect:'manual',headers:{Accept:'text/html, application/xhtml+xml, application/json','User-Agent':'EventCommunityPublisher/0.1 (manual review)'},signal:AbortSignal.timeout(6000)});
 if(!response.ok)throw Error('upstream unavailable');
 const type=(response.headers.get('content-type')??'').toLowerCase().split(';')[0].trim();
 if(!['text/html','application/xhtml+xml','application/json','application/ld+json'].includes(type))throw Error('unsupported content type');
 return {url,text:await boundedText(response)};
}
const short=(v,max=300)=>typeof v==='string'&&v.length<=max?v:null;
const isEvent=v=>[v].flat().some(t=>typeof t==='string'&&/(^|\/)(Event|BusinessEvent|EducationEvent|SocialEvent|Festival)$/.test(t));
export function extractCandidates(body,source){
 // Conservative parser: JSON-LD is data only, never execute HTML or follow nested URLs.
 if(typeof body!=='string'||body.length>MAX_BYTES)return [];
 const roots=[];
 if(/^\s*[\[{]/.test(body)){try{roots.push(JSON.parse(body));}catch{}}
 else{
  const re=/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;let match;let n=0;
  while((match=re.exec(body))!==null&&n++<MAX_SCRIPTS){
   if(!/\btype\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json(?:\s|$))/i.test(match[1]))continue;
   try{roots.push(JSON.parse(match[2]));}catch{}
  }
 }
 const out=[],stack=roots.map(v=>({v,depth:0}));let inspected=0;
 while(stack.length&&inspected++<300&&out.length<10){
  const {v,depth}=stack.pop();if(!v||typeof v!=='object'||depth>8)continue;
  if(Array.isArray(v)){for(const item of v.slice(0,50))stack.push({v:item,depth:depth+1});continue;}
  if(isEvent(v['@type']))out.push({name:short(v.name),start:short(v.startDate,80),end:short(v.endDate,80),eventStatus:short(v.eventStatus),source});
  if(v['@graph'])stack.push({v:v['@graph'],depth:depth+1});
 }
 return out;
}
