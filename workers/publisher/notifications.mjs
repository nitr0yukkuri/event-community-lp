// Optional aggregate-only moderator notification, never includes event content,
// private actor IDs, source URLs, credentials or mentions.
export async function notifyEditorialQueue(env,request=fetch,now=Date.now()){
 if(env.EDITOR_NOTIFY_ENABLED!=='true')return 'disabled';
 const raw=env.EDITOR_NOTIFY_WEBHOOK;let url;
 try{url=new URL(raw);if(url.origin!=='https://discord.com'||url.username||url.password||url.search||url.hash||!/^\/api\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{20,200}$/.test(url.pathname))return 'invalid_config';}catch{return 'invalid_config';}
 const d=typeof env.EVENTS_DB.withSession==='function'?env.EVENTS_DB.withSession('first-primary'):env.EVENTS_DB,q=(sql,...args)=>d.prepare(sql).bind(...args);
 const at=new Date(now).toISOString(),slot=new Date(Math.floor(now/(6*3600000))*6*3600000).toISOString();
 const counts=await q(`SELECT (SELECT count(*) FROM events WHERE state='REVIEW') AS reviews,(SELECT count(*) FROM scholarship_source_checks c JOIN events e ON e.id=c.event_id JOIN public_events p ON p.slug=e.slug AND p.published_version=c.revision WHERE c.pending_change=1 OR c.result IN ('unavailable','not_allowed')) AS observations,(SELECT count(*) FROM source_checks c JOIN events e ON e.id=c.event_id JOIN public_events p ON p.slug=e.slug AND p.published_version=c.revision WHERE c.pending_event_change=1 OR c.pending_support_change=1 OR c.result IN ('unavailable','not_allowed','no_structured_data') OR c.support_result IN ('unavailable','not_allowed')) AS event_observations`).first();
 if(!counts.reviews&&!counts.observations&&!counts.event_observations)return 'empty';
 const claim=await q("INSERT INTO editorial_notification_runs(slot,claimed_at,status) VALUES(?,?,'claimed') ON CONFLICT(slot) DO NOTHING RETURNING slot",slot,at).first();
 if(!claim)return 'already_claimed';
 let sent=false;
 try{const res=await request(url.href,{method:'POST',redirect:'error',signal:AbortSignal.timeout(3000),headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'イベント共有鯖・管理者確認キュー：承認待ち '+counts.reviews+' 件、支援情報の再確認 '+counts.observations+' 件、イベント情報の再確認 '+counts.event_observations+' 件。管理者CLIで確認してください。',allowed_mentions:{parse:[]}})});sent=res.ok;await res.body?.cancel().catch(()=>{});}catch{}
 await q("UPDATE editorial_notification_runs SET status=? WHERE slot=? AND status='claimed'",sent?'sent':'failed',slot).run();
 await q("DELETE FROM editorial_notification_runs WHERE slot IN (SELECT slot FROM editorial_notification_runs WHERE claimed_at<? LIMIT 100)",new Date(now-30*86400000).toISOString()).run();
 return sent?'sent':'failed';
}
