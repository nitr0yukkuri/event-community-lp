// Operator-run diagnostic for the site's own production origin. No spoofed bot
// identities, no bypass of access controls, no claim of actual indexing.
import {measurementOrigin} from '../geo/measure.mjs';
import {staticRoutes} from '../src/lib/seo.mjs';
const origin=measurementOrigin(process.argv[2]);
let failed=0;
for(const path of ['/robots.txt','/sitemap.xml',...staticRoutes]){
 try{
  const url=new URL(path,origin);
  const r=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(10000),headers:{'User-Agent':'EventShare-operator-audit/1.0'}});
  const text=await r.text();
  const indexable=!/noindex/i.test(r.headers.get('x-robots-tag')??'')&&!/<meta\b[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(text);
  const html=staticRoutes.includes(path);
  const canonical=!html||text.includes('rel="canonical" href="'+url.href+'"');
  const valid=r.ok&&indexable&&canonical&&(!html||/<h1\b/i.test(text))&&(path!='/sitemap.xml'||text.includes(origin+'/guides/'))&&(path!='/robots.txt'||text.includes('Sitemap: '+origin+'/sitemap.xml'));
  if(!valid)failed++;
  console.log(JSON.stringify({path,status:r.status,indexable,canonical,pass:valid}));
 }catch{failed++;console.log(JSON.stringify({path,pass:false,error:'request_failed'}));}
}
if(failed)process.exitCode=1;
