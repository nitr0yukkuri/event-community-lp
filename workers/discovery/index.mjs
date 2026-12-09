import {discovery} from '../../shared/discovery/candidates.mjs';
import {processOne} from '../../shared/discovery/extract.mjs';
export async function tick(env,request=fetch){
 if(env.DISCOVERY_ENABLED!=='true')return {status:'disabled'};
 const service=discovery(env.EVENTS_DB,{enabled:true,policy:env.SOURCE_RULES});
 await service.purgeExpired();
 return processOne(service,{policy:env.SOURCE_RULES,request});
}
export default {
 fetch(){return new Response('Not Found',{status:404});},
 scheduled(_event,env,ctx){ctx.waitUntil(tick(env).then(r=>console.log('discovery_tick',r.status)).catch(()=>console.warn('discovery_tick_failed')));}
};
