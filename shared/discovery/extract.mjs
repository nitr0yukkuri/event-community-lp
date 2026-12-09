import {classifyOfficial} from '../catalog/taxonomy.mjs';
import {fetchOfficial,extractCandidates} from '../../workers/publisher/sources.mjs';
// No Discord content, arbitrary HTML execution, AI, or public write access.
export async function processOne(service,{policy,request=fetch}={}){
 const job=await service.claim();if(!job)return {status:'idle'};
 let fetched;
 try{fetched=await fetchOfficial(job.canonical_url,policy,request);}catch(e){
  const changed=await service.fail(job,e.code??'unavailable',e.retryable??true,e.retryAfterMs??0);
  return {status:changed?'retry_or_failed':'stale'};
 }
 const events=extractCandidates(fetched.text,fetched.url);
 if(!events.length){const changed=await service.fail(job,'no_event');return {status:changed?'no_event':'stale'};}
 const candidates=events.map(e=>({
  fields:{name:e.name,start:e.start,end:e.end,event_status:e.eventStatus},
  provenance:{url:fetched.url,method:'json-ld',checked_at:new Date().toISOString()},
  classification:classifyOfficial({name:e.name??'',description:e.description??''}),
  missing:['category confirmation','format','venue','registration','fee','student support','public access'],
  requiresReview:true
 }));
 const result={candidates,ambiguous:candidates.length!==1,requiresReview:true};
 if(JSON.stringify(result).length>24000){const changed=await service.fail(job,'result_too_large');return {status:changed?'failed':'stale'};}
 const changed=await service.complete(job,result);
 return {status:changed?'review':'stale'};
}
