import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{members,SOURCE} from '../workers/site/index.mjs';
import {STALE_MS} from '../shared/member-snapshot.mjs';
const now=Date.parse('2026-12-10T06:00:00Z');
const req=new Request('https://site.test/api/members?arbitrary=ignored');
const data={count:221,updatedAt:new Date(now).toISOString(),source:'discord'};
test('site API uses fixed snapshot source and returns only aggregate fields',async()=>{
 const res=await members(req,async(url,opts)=>{assert.equal(url,SOURCE);assert.equal(opts.redirect,'manual');assert.ok(opts.signal);return Response.json({...data,private:'ignore'});},now);
 assert.equal(res.status,200);assert.deepEqual(await res.json(),{count:221,updatedAt:data.updatedAt,stale:false});
});
test('old snapshot is explicitly stale',async()=>{
 const res=await members(req,async()=>Response.json(data),now+STALE_MS+1);
 assert.equal((await res.json()).stale,true);
});
test('operator seed, bad count, future timestamp, upstream error and invalid JSON are unavailable',async()=>{
 const invalid=[()=>Response.json({...data,source:'operator'}),()=>Response.json({...data,count:-1}),()=>Response.json({...data,updatedAt:new Date(now+60001).toISOString()}),()=>new Response(null,{status:302,headers:{Location:'https://example.net/'}}),()=>new Response('',{status:429}),()=>new Response('not JSON'),()=>{throw Error('offline');}];
 for(const f of invalid){const res=await members(req,f,now);assert.equal(res.status,503);assert.equal(res.headers.get('Cache-Control'),'no-store');}
});
test('non-GET is rejected without upstream request',async()=>{
 const res=await members(new Request(req,{method:'POST'}),()=>assert.fail('unexpected request'),now);assert.equal(res.status,405);assert.equal(res.headers.get('Allow'),'GET');
});
test('static paths delegate to assets',async()=>{
 const req=new Request('https://site.test/guides/first-conference/');
 const res=await worker.fetch(req,{ASSETS:{fetch:async(r)=>{assert.equal(r,req);return new Response('static');}}});
 assert.equal(await res.text(),'static');
});
