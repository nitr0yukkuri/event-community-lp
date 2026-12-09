import {officialUrl,InputError,validateEvent,identityKey} from '../catalog/domain.mjs';
import {allowedSource} from '../../workers/publisher/sources.mjs';
const MAX_ATTEMPTS=3,TTL=7*86400000,LEASE=120000;
const iso=n=>new Date(n).toISOString();
const dbSession=db=>typeof db?.withSession==='function'?db.withSession('first-primary'):db;
const q=(d,sql,...args)=>d.prepare(sql).bind(...args);
export function candidateUrl(raw,policy){
 const u=new URL(officialUrl(raw));u.hash='';
 for(const key of [...u.searchParams.keys()])if(/^utm_/i.test(key)||['gclid','fbclid'].includes(key.toLowerCase()))u.searchParams.delete(key);
 // Source policy also rejects arbitrary query parameters and non-approved paths.
 return allowedSource(u.href,policy);
}
export function discovery(db,{policy,enabled=false,clock=Date.now}={}){
 const d=dbSession(db);
 return {
  // Internal service contract only. Caller must establish consent/authorization.
  async enqueue(raw){
   if(!enabled)throw new InputError('discovery disabled');
   const url=candidateUrl(raw,policy),now=clock(),at=iso(now),id=crypto.randomUUID();
   await q(d,"INSERT INTO discovery_candidates(id,canonical_url,state,detected_at,updated_at,expires_at,available_at) SELECT ?,?,'DETECTED',?,?,?,? WHERE (SELECT count(*) FROM discovery_candidates)<1000 ON CONFLICT(canonical_url) DO NOTHING",id,url,at,at,iso(now+TTL),at).run();
   const row=await q(d,'SELECT id,state,version FROM discovery_candidates WHERE canonical_url=?',url).first();
   if(!row)throw new InputError('candidate capacity exceeded');
   return {...row,created:row.id===id};
  },
  async claim(){
   if(!enabled)return null;
   const now=clock(),at=iso(now),lease=crypto.randomUUID();
   await q(d,"UPDATE discovery_candidates SET state='FAILED',lease_id=NULL,lease_until=NULL,error_code='attempt_limit',updated_at=? WHERE state='PROCESSING' AND lease_until<=? AND attempts>=?",at,at,MAX_ATTEMPTS).run();
   return await q(d,`UPDATE discovery_candidates SET state='PROCESSING',version=version+1,attempts=attempts+1,lease_id=?,lease_until=?,updated_at=? WHERE id=(SELECT id FROM discovery_candidates WHERE expires_at>? AND attempts<? AND NOT EXISTS(SELECT 1 FROM discovery_candidates active WHERE active.state='PROCESSING' AND active.lease_until>?) AND ((state='DETECTED' AND available_at<=?) OR (state='PROCESSING' AND lease_until<=?)) ORDER BY available_at,detected_at,id LIMIT 1) RETURNING id,canonical_url,version,lease_id,attempts,expires_at`,lease,iso(now+LEASE),at,at,MAX_ATTEMPTS,at,at,at).first();
  },
  async complete(job,result){
   const at=iso(clock()),body=JSON.stringify(result);
   if(typeof body!=='string'||body.length>24000)throw new InputError('candidate result too large');
   return Boolean(await q(d,"UPDATE discovery_candidates SET state='REVIEW',result_json=?,error_code=NULL,lease_id=NULL,lease_until=NULL,version=version+1,updated_at=? WHERE id=? AND version=? AND lease_id=? AND state='PROCESSING' AND lease_until>? AND expires_at>? RETURNING id",body,at,job.id,job.version,job.lease_id,at,at).first());
  },
  async fail(job,code,retryable=false){
   const now=clock(),at=iso(now),retry=retryable&&job.attempts<MAX_ATTEMPTS;
   const reason=['unavailable','no_event','ambiguous','invalid_source','attempt_limit'].includes(code)?code:'unavailable';
   return Boolean(await q(d,"UPDATE discovery_candidates SET state=?,error_code=?,available_at=?,lease_id=NULL,lease_until=NULL,version=version+1,updated_at=? WHERE id=? AND version=? AND lease_id=? AND state='PROCESSING' AND lease_until>? AND expires_at>? RETURNING id",retry?'DETECTED':'FAILED',reason,iso(now+Math.min(3600000,60000*2**job.attempts)),at,job.id,job.version,job.lease_id,at,at).first());
  },
  async review(limit=20){
   if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new InputError('invalid limit');
   return (await q(d,"SELECT id,canonical_url,version,result_json,updated_at FROM discovery_candidates WHERE state='REVIEW' AND expires_at>? ORDER BY updated_at,id LIMIT ?",iso(clock()),limit).all()).results??[];
  },
  // Trusted editorial boundary: the caller must authenticate and authorize reviewer.
  // Promotion creates REVIEW only, never updates the public pointer.
  async promote(id,version,input,ctx){
   if(!enabled)throw new InputError('discovery disabled');
   if(!/^\d{17,22}$/.test(ctx?.operationId??'')||!/^\d{17,22}$/.test(ctx?.actorId??''))throw new InputError('invalid reviewer context');
   const existing=await q(d,"SELECT c.state,c.version,c.canonical_url,c.promoted_event_id,e.slug FROM discovery_candidates c LEFT JOIN events e ON e.id=c.promoted_event_id WHERE c.id=?",id).first();
   if(existing?.state==='PROMOTED')return {slug:existing.slug,replayed:true};
   if(!existing||existing.state!=='REVIEW'||existing.version!==version)throw new InputError('candidate is not current');
   const e=validateEvent(input);
   if(candidateUrl(e.url,policy)!==existing.canonical_url||!e.source_checked_at)throw new InputError('reviewed official URL and confirmation time required');
   const at=iso(clock()),eventId=crypto.randomUUID(),slug='event-'+eventId;
   const guard="id=? AND version=? AND state='REVIEW' AND expires_at>?";
   try{
    await d.batch([
     q(d,"INSERT INTO events(id,slug,updated_at) SELECT ?,?,? FROM discovery_candidates WHERE "+guard,eventId,slug,at,id,version,at),
     q(d,"INSERT INTO event_revisions(event_id,version,payload,identity_key,category,start_at,deadline_at,support_status,created_at,operation_id,actor_id) SELECT id,1,?,?,?,?,?,?,?,?,? FROM events WHERE id=?",JSON.stringify(e),identityKey(e),e.category,e.start_at,e.deadline_at,e.support,at,ctx.operationId,ctx.actorId,eventId),
     q(d,"UPDATE discovery_candidates SET state='PROMOTED',promoted_event_id=?,result_json=NULL,version=version+1,updated_at=? WHERE "+guard+" AND EXISTS(SELECT 1 FROM events WHERE id=?)",eventId,at,id,version,at,eventId)
    ]);
   }catch(err){
    const saved=await q(d,"SELECT e.slug FROM discovery_candidates c JOIN events e ON e.id=c.promoted_event_id WHERE c.id=? AND c.state='PROMOTED'",id).first();
    if(saved)return {...saved,replayed:true};
    if(/identity conflict|UNIQUE constraint failed/i.test(String(err)))throw new InputError('existing event or operation conflict; review manually');
    throw err;
   }
   const saved=await q(d,"SELECT e.slug FROM discovery_candidates c JOIN events e ON e.id=c.promoted_event_id WHERE c.id=? AND c.state='PROMOTED'",id).first();
   if(!saved)throw new InputError('candidate changed or expired');
   return {...saved,replayed:saved.slug!==slug};
  },
  async reject(id,version){
   return Boolean(await q(d,"UPDATE discovery_candidates SET state='REJECTED',result_json=NULL,version=version+1,updated_at=? WHERE id=? AND version=? AND state='REVIEW' RETURNING id",iso(clock()),id,version).first());
  },
  async purgeExpired(){
   const result=await q(d,'DELETE FROM discovery_candidates WHERE id IN (SELECT id FROM discovery_candidates WHERE expires_at<=? ORDER BY expires_at LIMIT 100)',iso(clock())).run();return result.meta?.changes??0;
  }
 };
}
