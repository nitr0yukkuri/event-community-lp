import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpret } from '../shared/search/intent.mjs';
import { evaluate,loadCorpus,validateCorpus } from '../ml/evaluation/metrics.mjs';

test('synthetic corpus: count, stable digest, group separation, supported gold and unique queries',()=>{
 const rows=loadCorpus(), first=validateCorpus(rows), second=validateCorpus(loadCorpus());
 assert.deepEqual(first,second);
 assert.deepEqual(first.counts,{train:700,validation:150,test:150,challenge:40});
 assert.equal(first.groups,21);
 assert.match(first.sha256,/^[a-f0-9]{64}$/);
});
test('evaluator distinguishes false readiness, incorrect conditions, abstention and invalid responses',()=>{
 const rows=[
  {id:'1',group:'x',query:'a',expected:{status:'ready',args:{tag:'go'}}},
  {id:'2',group:'x',query:'b',expected:{status:'ready',args:{tag:'go'}}},
  {id:'3',group:'x',query:'c',expected:{status:'clarify',args:{}}},
  {id:'4',group:'x',query:'d',expected:{status:'clarify',args:{}}},
  {id:'5',group:'x',query:'e',expected:{status:'ready',args:{tag:'go'}}},
  {id:'6',group:'x',query:'f',expected:{status:'clarify',args:{}}}
 ];
 const predictions=[
  {status:'ready',args:{tag:'go'}},
  {status:'ready',args:{tag:'rust'}},
  {status:'ready',args:{tag:'go'}},
  {status:'clarify',args:{}},
  {status:'clarify',args:{}},
  {status:'ready',args:{sql:'SELECT 1'}}
 ];
 const m=evaluate(rows,r=>predictions[Number(r.id)-1]);
 assert.equal(m.exact,2);assert.equal(m.invalid,1);assert.equal(m.falseReady,2);assert.equal(m.overAbstain,1);
 assert.equal(m.missingRows,2);assert.equal(m.addedRows,2);
 assert.deepEqual(m.perField.tag,{tp:1,fp:2,fn:2,precision:1/3,recall:1/3,f1:1/3});
});
test('rule baseline produces a measurable report; no accuracy gate before independent review',t=>{
 const rows=loadCorpus();
 for(const split of ['validation','test','challenge']){
  const result=evaluate(rows.filter(r=>r.split===split),r=>interpret(r.query,Date.parse(r.referenceTime)));
  assert.equal(result.schemaValidRate,1);assert.ok(result.count>0);
  t.diagnostic(JSON.stringify({split,count:result.count,exact:result.exact,readyGold:result.readyGold,clarifyGold:result.clarifyGold,falseReady:result.falseReady,overAbstain:result.overAbstain,macroF1:result.macroF1,micro:result.micro}));
 }
});
