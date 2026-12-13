import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {interpret,intentQuery} from '../shared/search/intent.mjs';
const cases=JSON.parse(readFileSync(new URL('./fixtures/search-intent.json',import.meta.url),'utf8'));
test('synthetic Japanese intent regression and abstention cases',()=>{for(const [q,status,args] of cases){const v=interpret(q,Date.parse('2026-12-10T03:00:00Z'));assert.equal(v.status,status,q);if(args)assert.deepEqual(v.args,args,q);if(v.status==='ready')assert.ok(intentQuery(v.args).startsWith('country=JP'));}});
test('JST date boundary and unsupported explicit requirements',()=>{assert.deepEqual(interpret('明日の勉強会',Date.parse('2026-12-31T15:01:00Z')).args,{category:'meetup',startDate:'2027-01-02',endDate:'2027-01-03'});assert.equal(interpret('懇親会なしの勉強会').status,'clarify');});

test('general attendance eligibility is not confused with scholarship eligibility',()=>assert.equal(interpret('専門学生でも応募できるハッカソン').status,'clarify'));

test('exact technologies and incompatible geography',()=>{assert.equal(interpret('Kubernetesの勉強会').args.tag,'kubernetes');assert.equal(interpret('Javaの勉強会').args.tag,'java');assert.equal(interpret('オンラインの大阪の勉強会').status,'clarify');assert.equal(interpret('オンラインの関西勉強会').status,'clarify');});

test('specific technology queries never broaden to parent tags',()=>{for(const [q,t] of [['WebGPU','webgpu'],['WebGL','webgl'],['Three.js','threejs'],['生成AI','generative_ai'],['機械学習','machine_learning'],['LLM','llm'],['AWS','aws'],['Azure','azure']]){const x=interpret(q+'の勉強会');assert.equal(x.status,'ready',q);assert.equal(x.args.tag,t,q);}assert.equal(interpret('Rustyの勉強会').status,'clarify');});
