import test from 'node:test';
import assert from 'node:assert/strict';
import {interpretWithLlm,schema} from '../shared/search/llm-intent.mjs';
import {intentQuery} from '../shared/search/intent.mjs';

const now=Date.parse('2026-12-14T00:00:00Z');
const limiter=(success=true)=>({limit:async()=>({success})});
const make=(reply,extra={})=>{const calls=[];const env={LLM_INTENT_ENABLED:'true',LLM_RATE_LIMIT:limiter(),AI:{run:async(model,input)=>{calls.push({model,input});if(reply instanceof Error)throw reply;return typeof reply==='function'?reply():{response:reply};}},...extra};return {env,calls};};
const text='大阪でRustのハンズオン'; // rules leave "ハンズオン" unresolved

test('rules still decide first and the model is not called when they succeed',async()=>{
 const {env,calls}=make({tag:'go'});
 const r=await interpretWithLlm('大阪でGoの勉強会',env,now);
 assert.equal(r.status,'ready');assert.equal(r.source,'rules');assert.equal(calls.length,0);
});

test('model is used only when enabled, bound and rate limited',async()=>{
 for(const patch of [{LLM_INTENT_ENABLED:'false'},{AI:undefined},{LLM_RATE_LIMIT:undefined}]){
  const {env,calls}=make({prefecture:'大阪府',tag:'rust'},patch);
  const r=await interpretWithLlm(text,env,now);
  assert.equal(r.status,'clarify');assert.equal(r.source,'rules');assert.equal(calls.length,0);
 }
});

test('a validated model result becomes a confirmable ready intent',async()=>{
 const {env,calls}=make({prefecture:'大阪府',tag:'rust',category:'meetup',unsupported:[]});
 const r=await interpretWithLlm('大阪でRustのミートアップ',env,now);
 assert.equal(r.status,'ready');assert.equal(r.source,'llm');
 assert.deepEqual(r.args,{prefecture:'大阪府',tag:'rust',category:'meetup'});
 assert.match(intentQuery(r.args),/country=JP/);
 assert.equal(calls.length,1);assert.equal(calls[0].input.temperature,0);
 assert.equal(calls[0].input.messages.at(-1).content,'大阪でRustのミートアップ');
 assert.ok(!('travelSupport' in schema.properties)&&!('q' in schema.properties));
});

test('string JSON output is accepted; dates stay with the rules',async()=>{
 const {env}=make(null);
 env.AI.run=async()=>({response:'結果: {"tag":"rust","period":"来月","unsupported":[]} 以上'});
 assert.equal((await interpretWithLlm(text,env,now)).status,'clarify');
 env.AI.run=async()=>({response:'結果: {"prefecture":"大阪府","tag":"rust","category":"meetup","unsupported":[]} 以上'});
 const r=await interpretWithLlm('来月に大阪でRustのミートアップ',env,now);
 assert.equal(r.status,'ready');assert.equal(r.args.startDate,'2027-01-01');assert.equal(r.args.endDate,'2027-02-01');assert.equal(r.source,'llm');
});

test('support, eligibility and money texts never reach the model',async()=>{
 for(const q of ['大阪で交通費支援ありのハンズオン','専門学生のハンズオン','懇親会費無料のハンズオン','学生支援のRustハンズオン']){
  const {env,calls}=make({tag:'rust'});
  const r=await interpretWithLlm(q,env,now);
  assert.equal(r.status==='ready'&&r.source==='llm',false,q);assert.equal(calls.length,0,q);
 }
});

test('rule safety guards cannot be bypassed by the model',async()=>{
 for(const q of ['Go以外のハンズオン','GoまたはRustのハンズオン','登壇できるハンズオン','学生限定のハンズオン']){
  const {env,calls}=make({tag:'rust'});
  assert.notEqual((await interpretWithLlm(q,env,now)).source,'llm',q);assert.equal(calls.length,0,q);
 }
});

test('invalid, ungrounded, conflicting or failing output falls back to rules or asks',async()=>{
 const bad=[
  {prefecture:'北海道',tag:'rust',unsupported:[]},  // not mentioned in the input
  {prefecture:'大阪府',tag:'rust',fee:'free',unsupported:[]}, // invented fee condition
  {prefecture:'大阪府',tag:'rust'},                 // silence about unsupported is not confirmation
  {tag:'cobol',unsupported:[]},                    // outside the contract enum
  {tag:'rust',sql:'DROP TABLE events',unsupported:[]}, // unknown key
  {tag:'go',prefecture:'大阪府',unsupported:[]},   // conflicts with the rule result (rust)
 ];
 for(const reply of bad){
  const {env}=make(reply);
  const r=await interpretWithLlm(text,env,now);
  assert.equal(r.status,'clarify',JSON.stringify(reply));assert.notEqual(r.source,'llm');
 }
 for(const reply of [new Error('boom'),()=>'not json',()=>({response:'x'.repeat(5000)})]){
  const {env}=make(reply);const r=await interpretWithLlm(text,env,now);assert.equal(r.status,'clarify');assert.equal(r.source,'rules');
 }
 const limited=make({tag:'rust'},{LLM_RATE_LIMIT:limiter(false)});
 const r=await interpretWithLlm(text,limited.env,now);assert.equal(r.status,'clarify');assert.equal(r.llm,'rate_limited');assert.equal(limited.calls.length,0);
});

test('unsupported conditions reported by the model keep the search in clarification',async()=>{
 const {env}=make({prefecture:'大阪府',unsupported:['<script>alert(1)</script>']});
 const r=await interpretWithLlm(text,env,now);
 assert.equal(r.status,'clarify');assert.equal(r.llm,'unsupported');assert.match(r.reasons[0],/AIが解釈できなかった条件/);
});

test('a slow model times out and falls back to rules',async()=>{
 const {env}=make(null);
 env.AI.run=()=>new Promise(()=>{});
 const t=setTimeout(()=>{},0);
 const started=Date.now();
 const r=await interpretWithLlm(text,env,now);clearTimeout(t);
 assert.equal(r.source,'rules');assert.ok(Date.now()-started<6000);
});

test('OpenAI-style chat completion output from newer Workers AI models is accepted',async()=>{
 const {env}=make(null);
 env.AI.run=async()=>({choices:[{message:{role:'assistant',content:'{\n  "prefecture": "大阪府",\n  "tag": "rust",\n  "category": "meetup",\n  "unsupported": []\n}'}}]});
 const r=await interpretWithLlm('大阪でRustのミートアップ',env,now);
 assert.equal(r.source,'llm');assert.deepEqual(r.args,{prefecture:'大阪府',tag:'rust',category:'meetup'});
 env.AI.run=async()=>({choices:[{message:{content:null}}]});
 assert.equal((await interpretWithLlm(text,env,now)).source,'rules');
});
