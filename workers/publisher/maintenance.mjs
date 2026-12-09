import {fetchOfficial,allowedSource,extractCandidates} from './sources.mjs';
import {validateEvent} from '../../shared/catalog/domain.mjs';
const primary=db=>typeof db.withSession==='function'?db.withSession('first-primary'):db;
const prepare=(db,sql,...args)=>db.prepare(sql).bind(...args);
export function classifyCandidates(event,candidates){
 if(!candidates.length)return 'no_structured_data';
 const matches=candidates.filter(c=>c.name?.trim()===event.name);
 if(matches.length!==1)return candidates.length===1?'possible_change':'ambiguous';
 const c=matches[0];
 const start=typeof c.start==='string'&&/(Z|[+-]\d{2}:\d{2})$/.test(c.start)?Date.parse(c.start):NaN;
 if(!Number.isFinite(start)||start!==Date.parse(event.start_at))return 'possible_change';
 if(c.eventStatus&&(/EventCancelled$|EventPostponed$|EventRescheduled$/.test(c.eventStatus))&&event.event_status==='scheduled')return 'possible_change';
 return 'match'; // Name/start/status check only; never implies other fields are verified.
}
export async function checkSources(env,request=fetch,now=Date.now()){
 if(env.SOURCE_CRON_ENABLED!=='true'||env.SOURCE_FETCH_ENABLED!=='true')return [];
 const db=primary(env.EVENTS_DB),cutoff=new Date(now-24*3600000).toISOString(),at=new Date(now).toISOString();
 const rows=(await prepare(db,`SELECT e.id,e.published_version,r.payload FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version LEFT JOIN source_checks c ON c.event_id=e.id AND c.revision=e.published_version WHERE e.published_version IS NOT NULL AND coalesce(json_extract(r.payload,'$.end_at'),r.start_at)>=? AND (c.checked_at IS NULL OR c.checked_at<?) ORDER BY coalesce(c.checked_at,''),r.start_at LIMIT 5`,at,cutoff).all()).results??[];
 const results=[];
 for(const row of rows){
  const e=validateEvent(JSON.parse(row.payload));let result;
  try{allowedSource(e.url,env.SOURCE_RULES);try{const f=await fetchOfficial(e.url,env.SOURCE_RULES,request);result=classifyCandidates(e,extractCandidates(f.text,f.url));}catch{result='unavailable';}}catch{result='not_allowed';}
  await prepare(db,`INSERT INTO source_checks(event_id,revision,checked_at,result) SELECT id,published_version,?,? FROM events WHERE id=? AND published_version=? ON CONFLICT(event_id,revision) DO UPDATE SET checked_at=excluded.checked_at,result=excluded.result WHERE source_checks.checked_at<=excluded.checked_at`,at,result,row.id,row.published_version).run();
  results.push(result);
 }
 return results;
}
export async function redactOldActors(db,days,now=Date.now()){
 if(!Number.isInteger(days)||days<30||days>365)return false;
 const d=primary(db),cutoff=new Date(now-days*86400000).toISOString();
 await d.batch([
  prepare(d,"UPDATE event_actions SET actor_id=NULL WHERE occurred_at<? AND actor_id IS NOT NULL",cutoff),
  prepare(d,"UPDATE event_revisions SET actor_id='redacted' WHERE created_at<? AND actor_id!='redacted'",cutoff),
  prepare(d,"UPDATE events SET last_actor_id=NULL WHERE updated_at<? AND last_actor_id IS NOT NULL",cutoff)
 ]);
 return true;
}
export async function runMaintenance(env){
 if(env.AUDIT_RETENTION_DAYS)await redactOldActors(env.EVENTS_DB,Number(env.AUDIT_RETENTION_DAYS));
 const results=await checkSources(env);
 if(results.length)console.log('publisher_source_check_counts',JSON.stringify(Object.fromEntries([...new Set(results)].map(x=>[x,results.filter(v=>v===x).length]))));
}
