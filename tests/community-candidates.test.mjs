import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const doc=JSON.parse(readFileSync(new URL('../data/community-candidates-v0.1.json',import.meta.url),'utf8'));
test('community candidates hold only public URLs and role tags, all unreviewed',()=>{
 assert.ok(doc.items.length>0);
 const seen=new Set();
 for(const i of doc.items){
  assert.deepEqual(Object.keys(i).sort(),['kind','reviewed','roles','state','title','url']);
  const u=new URL(i.url);assert.equal(u.protocol,'https:');assert.ok(!u.search&&!u.hash,i.url);
  assert.ok(!/(^|\.)(x|twitter)\.com$/.test(u.hostname),'X posts are excluded');
  assert.equal(i.kind==='connpass',u.hostname.endsWith('.connpass.com'),i.url);
  assert.equal(i.state,'candidate');assert.equal(i.reviewed,false);
  for(const r of i.roles)assert.match(r,/^(地域|興味|形式)｜/u);
  assert.ok(!seen.has(i.url),'duplicate '+i.url);seen.add(i.url);
 }
});
