import {readSnapshot} from '../../shared/member-snapshot.mjs';

export const SOURCE = 'https://raw.githubusercontent.com/nitr0yukkuri/nitr0yukkuri/main/assets/discord-community.json';
const headers = {'X-Content-Type-Options':'nosniff'};
const unavailable = () => Response.json({error:'snapshot unavailable'},{status:503,headers:{...headers,'Cache-Control':'no-store'}});

export async function members(request, upstream=fetch, now=Date.now()){
 if(request.method!=='GET')return Response.json({error:'method not allowed'},{status:405,headers:{...headers,Allow:'GET','Cache-Control':'no-store'}});
 try{
  // Workers before compatibility date 2026-12-22 do not support redirect:'error'.
  // Manual mode preserves the no-redirect policy; non-2xx responses fail closed.
  const response=await upstream(SOURCE,{redirect:'manual',signal:AbortSignal.timeout(3000),cf:{cacheEverything:true,cacheTtlByStatus:{'200-299':300,'300-599':0}}});
  if(!response.ok)return unavailable();
  const raw=await response.json();
  // The initial operator observation is not an API-verified measurement.
  if(raw?.source!=='discord')return unavailable();
  const data=readSnapshot(raw,now);
  if(!data)return unavailable();
  return Response.json(data,{headers:{...headers,'Cache-Control':'public, max-age=60, s-maxage=300'}});
 }catch{return unavailable();}
}

export default {
 async fetch(request,env){
  if(new URL(request.url).pathname==='/api/members')return members(request);
  return env.ASSETS.fetch(request);
 }
};
