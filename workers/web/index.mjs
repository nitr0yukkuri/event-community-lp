// Staging adapter only; the root static production config is unchanged.
import {onRequestGet as members} from '../../functions/api/members.js';
import {summaryApi,listApi,detailApi,listPage,detailPage,sitemapResponse} from '../../shared/catalog/public-web.mjs';
import {feed} from '../../shared/catalog/feeds.mjs';
import {createReadMetrics} from './metrics.mjs';
const fixed={
 '/events':{},'/conferences':{category:'conference'},'/hackathons':{category:'hackathon'},
 '/meetups':{category:'meetup'},'/scholarships':{support:true},'/events/kansai':{region:'kansai'},'/events/online':{format:'online'},
};
function route(path){
 if(path==='/api/members')return ['members',(r,e)=>members({request:r,env:e})];
 if(path==='/api/events/summary')return ['summary',summaryApi];
 if(path==='/api/events')return ['list_api',listApi];
 if(path==='/sitemap.xml')return ['sitemap',(r,e)=>sitemapResponse(r,e,()=>e.ASSETS.fetch(r))];
 if(path==='/events.xml'||path==='/events.ics')return ['feed',(r,e)=>feed(r,e,path.endsWith('.ics')?'ics':'rss')];
 const clean=path.replace(/\/$/,'');
 if(Object.hasOwn(fixed,clean))return ['list_html',(r,e)=>listPage(r,e,fixed[clean])];
 let m=/^\/api\/events\/([^/]+)\/?$/.exec(path);if(m)return ['detail_api',(r,e)=>detailApi(r,e,m[1])];
 m=/^\/events\/([^/]+)\/?$/.exec(path);if(m)return ['detail_html',(r,e)=>detailPage(r,e,m[1])];
 return null;
}
export async function handleWeb(request,env,log=console.log){
 const selected=route(new URL(request.url).pathname);
 if(!selected)return env.ASSETS.fetch(request);
 const [name,handler]=selected;
 const start=performance.now(),trace=createReadMetrics();
 let response;
 try{
  if(!['GET','HEAD'].includes(request.method))response=new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD','Cache-Control':'no-store'}});
  else{
   const r=request.method==='HEAD'?new Request(request,{method:'GET'}):request;
   const binding=env.PERF_METRICS==='true'?{...env,EVENTS_DB:trace.wrap(env.EVENTS_DB)}:env;
   response=await handler(r,binding);
   if(request.method==='HEAD')response=new Response(null,{status:response.status,headers:response.headers});
  }
 }catch{response=new Response('Unavailable',{status:503,headers:{'Cache-Control':'no-store'}});}
 if(env.PERF_METRICS==='true')try{log(JSON.stringify({kind:'web_request',route:name,status:response.status,duration_ms:Math.round((performance.now()-start)*100)/100,...trace.metrics}));}catch{}
 return response;
}
export default {fetch(request,env){return handleWeb(request,env);}};
