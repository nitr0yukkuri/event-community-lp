import {listPage,detailPage,listApi,detailApi,summaryApi,sitemapResponse,naturalSearchPage,scholarshipReportPage} from '../../shared/site/catalog-web.mjs';
import {feed} from '../../shared/site/catalog-feeds.mjs';
import {memberSnapshotResponse} from '../../shared/site/member-response.mjs';
import {analyticsMarkup} from '../../shared/site/analytics.mjs';
const categoryPaths={'/conferences':{category:'conference'},'/hackathons':{category:'hackathon'},'/meetups':{category:'meetup'},'/scholarships':{support:true},'/events/kansai':{region:'kansai'},'/events/online':{format:'online'}};
const unavailable=(code=404)=>new Response('Not found',{status:code,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}});
function injectAnalytics(response,env){
 const markup=analyticsMarkup({ga4MeasurementId:env.GA4_MEASUREMENT_ID,cloudflareAnalyticsToken:env.CF_WEB_ANALYTICS_TOKEN});
 if(!markup||!(response.headers.get('content-type')??'').toLowerCase().includes('text/html'))return response;
 return new HTMLRewriter().on('head',{element(head){head.append(markup,{html:true});}}).transform(response);
}
export async function handleSite(request,env){
 const u=new URL(request.url),path=u.pathname.replace(/\/+$/,'')||'/';
 if(path==='/events/ai'&&request.method==='POST'){
  const response=await naturalSearchPage(request,env);
  return injectAnalytics(response,env);
 }
 if(request.method!=='GET'&&request.method!=='HEAD')return unavailable(405);
 // Preserve asset handling, including static sitemap when catalog is disabled.
 const get=request.method==='HEAD'?new Request(request.url,{method:'GET',headers:request.headers}):request;
 let response;
 if(path==='/api/members')response=await memberSnapshotResponse(env);
 else if(path==='/api/events/summary')response=await summaryApi(get,env);
 else if(path==='/api/events')response=await listApi(get,env);
 else if(path.startsWith('/api/events/'))response=await detailApi(get,env,path.slice('/api/events/'.length));
 else if(path==='/events')response=await listPage(get,env);
 else if(path==='/events/ai')response=await naturalSearchPage(get,env);
 else if(path==='/scholarships/report')response=await scholarshipReportPage(get,env);
 else if(Object.hasOwn(categoryPaths,path))response=await listPage(get,env,categoryPaths[path]);
 else if(path.startsWith('/events/'))response=await detailPage(get,env,path.slice('/events/'.length));
 else if(path==='/events.xml'||path==='/events.ics')response=await feed(get,env,path.endsWith('.ics')?'ics':'rss');
 else if(path==='/sitemap.xml')response=await sitemapResponse(get,env,()=>env.ASSETS.fetch(get));
 else if(path.startsWith('/api/'))response=unavailable();
 else return env.ASSETS.fetch(request);
 if(request.method==='HEAD')return new Response(null,{status:response.status,headers:response.headers});
 return injectAnalytics(response,env);
}
export default {fetch:handleSite};
