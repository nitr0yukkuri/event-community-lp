import {catalog} from '../catalog/repository.mjs';
import {siteConfig} from '../../src/lib/seo.mjs';
import {InputError} from '../catalog/domain.mjs';
import {tools,validateArgs,project,VERSION,LIMITATIONS} from './contract.mjs';
const PROTOCOLS=['2025-11-25','2025-06-18'];
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'};
const reply=(body,status=200,extra={})=>Response.json(body,{status,headers:{...headers,...extra}});
const rpc=(id,result)=>reply({jsonrpc:'2.0',id,result});
const err=(id,code,message,status=200)=>reply({jsonrpc:'2.0',id,error:{code,message}},status);
const plain=(status,extra={})=>new Response(null,{status,headers:{...headers,...extra}});
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
async function boundedBody(req){
 const reader=req.body?.getReader();if(!reader)throw Error('body');let total=0;const chunks=[];
 try{while(true){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>16384){void reader.cancel().catch(()=>{});throw new RangeError('body');}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let n=0;for(const x of chunks){bytes.set(x,n);n+=x.length;}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
async function withDeadline(fn){let timer;try{return await Promise.race([fn(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),4000);})]);}finally{clearTimeout(timer);}}
function result(value,error=false){const text=JSON.stringify(value);if(new TextEncoder().encode(text).length>48000)return result({error:'response too large; reduce limit'},true);return {content:[{type:'text',text}],structuredContent:value,...(error?{isError:true}:{})};}
export async function executeTool(name,args,db,origin){
 if(!tools.some(t=>t.name===name))throw new InputError('Unknown tool');
 const opts=validateArgs(name,args);
 const c=catalog(db);
 if(name==='get_event_details'){const e=await c.get(opts.slug);return e&&e.address_country==='JP'?result({event:project(e,origin),limitations:LIMITATIONS}):result({error:'event not found'},true);}
 const {page,pageSize,...filters}=opts;
 const events=await c.list(filters);
 return result({events:events.slice(0,pageSize).map(e=>project(e,origin)),page,hasNext:events.length>pageSize&&page<20,truncated:events.length>pageSize&&page===20,limitations:LIMITATIONS});
}
export async function handleMcp(req,env){
 const url=new URL(req.url);const site=siteConfig(env.PUBLIC_SITE_URL,env.PUBLIC_INDEXABLE,env.PUBLIC_DISCORD_INVITE_CODE);
 if(env.MCP_ENABLED!=='true'||env.MCP_RELEASE_APPROVED!=='true'||env.CATALOG_ENABLED!=='true'||!site.indexable||!env.EVENTS_DB)return plain(404);
 let host;try{host=new URL(env.MCP_PUBLIC_ORIGIN);if(host.protocol!=='https:'||host.origin!==env.MCP_PUBLIC_ORIGIN||url.origin!==host.origin)return plain(404);}catch{return plain(404);}
 if(req.headers.has('host')&&req.headers.get('host')!==host.host)return plain(403);
 if(url.pathname!=='/mcp'||url.search)return plain(404);
 const origin=req.headers.get('Origin');
 // Native/server clients generally omit Origin; browser origins require exact opt-in.
 if(origin!==null&&!String(env.MCP_ALLOWED_ORIGINS??'').split(',').map(x=>x.trim()).filter(Boolean).includes(origin))return plain(403);
 if(req.method!=='POST')return plain(405,{Allow:'POST'});
 if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return plain(415);
 const accept=req.headers.get('accept')??'';if(!accept.split(',').some(x=>x.trim().split(';')[0]==='application/json')||!accept.split(',').some(x=>x.trim().split(';')[0]==='text/event-stream'))return plain(406);
 if(req.headers.has('Mcp-Session-Id'))return plain(400);
 const protocol=req.headers.get('MCP-Protocol-Version');if(protocol&&!PROTOCOLS.includes(protocol))return err(null,-32600,'Unsupported protocol version',400);
 if(!env.MCP_RATE_LIMIT||!env.MCP_CLIENT_LIMIT)return plain(503);
 try{const ip=req.headers.get('CF-Connecting-IP')??'unknown';const global=await env.MCP_RATE_LIMIT.limit({key:'all'});if(!global.success)return plain(429,{'Retry-After':'60'});if(!(await env.MCP_CLIENT_LIMIT.limit({key:ip})).success)return plain(429,{'Retry-After':'60'});}catch{return plain(503);}
 if(Number(req.headers.get('content-length'))>16384)return plain(413);
 let msg;try{msg=await boundedBody(req);}catch(e){return e instanceof RangeError?plain(413):err(null,-32700,'Parse error',400);}
 if(!object(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||msg.params!==undefined&&!object(msg.params))return err(null,-32600,'Invalid request',400);
 if(!Object.hasOwn(msg,'id'))return msg.method.startsWith('notifications/')?plain(202):err(null,-32600,'Request id required',400);
 const id=msg.id;if(typeof id!=='string'&&!Number.isSafeInteger(id))return err(null,-32600,'Invalid request id',400);
 if(msg.method==='initialize'){
  if(!object(msg.params?.capabilities)||!object(msg.params?.clientInfo)||typeof msg.params?.protocolVersion!=='string'||typeof msg.params.clientInfo.name!=='string'||typeof msg.params.clientInfo.version!=='string')return err(id,-32602,'Invalid initialize params');
  return rpc(id,{protocolVersion:PROTOCOLS.includes(msg.params.protocolVersion)?msg.params.protocolVersion:PROTOCOLS[0],capabilities:{tools:{listChanged:false}},serverInfo:{name:'event-share-jp',version:VERSION},instructions:LIMITATIONS.join(' ')});
 }
 if(msg.method==='ping')return rpc(id,{});
 if(msg.method==='tools/list'){if(msg.params?.cursor!==undefined)return err(id,-32602,'No further tools');return rpc(id,{tools});}
 if(msg.method!=='tools/call')return err(id,-32601,'Method not found');
 if(typeof msg.params?.name!=='string'||!tools.some(t=>t.name===msg.params.name))return err(id,-32602,'Unknown tool');
 try{return rpc(id,await withDeadline(()=>executeTool(msg.params.name,msg.params.arguments===undefined?{}:msg.params.arguments,env.EVENTS_DB,site.url)));}catch(e){return rpc(id,result({error:e instanceof InputError?'Invalid arguments':'Catalog unavailable; retry later'},true));}
}
