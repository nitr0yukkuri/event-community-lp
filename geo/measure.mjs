function nonempty(x){return typeof x==='string'&&x.trim().length>0&&x.length<=120;}
export function measurementOrigin(raw){
 const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Expected HTTPS canonical origin');return u.origin;
}
export function report(rows,questions,origin){
 const host=measurementOrigin(origin),ids=new Map(questions.map(q=>[q.id,q.group])),seen=new Set(),cohorts=new Map();
 for(const r of rows){
  if(!ids.has(r.questionId)||!['experimentId','engine','model','region','language'].every(k=>nonempty(r[k]))||typeof r.measuredAt!=='string'||!Number.isFinite(Date.parse(r.measuredAt))||!Number.isSafeInteger(r.trial)||r.trial<1||r.trial>100||!['searchEnabled','mentioned','recommended','cited'].every(k=>typeof r[k]==='boolean')||(r.recommended&&!r.mentioned)||!['correct','incorrect','unknown','not_applicable'].includes(r.accuracy)||!Array.isArray(r.citationUrls)||r.citationUrls.length>50)throw Error('Invalid measurement');
  const urls=r.citationUrls.map(s=>{const u=new URL(s);if(u.protocol!=='https:'||u.username||u.password)throw Error('Invalid citation URL');return u;});
  const own=urls.filter(u=>u.origin===host);
  if(r.cited!==Boolean(own.length))throw Error('Citation flag must match exact canonical origin');
  const cohort=JSON.stringify([r.experimentId,r.engine,r.model,r.region,r.language,r.searchEnabled]);
  const key=JSON.stringify([cohort,r.questionId,r.trial]);if(seen.has(key))throw Error('Duplicate trial');seen.add(key);
  if(!cohorts.has(cohort))cohorts.set(cohort,[]);
  cohorts.get(cohort).push({...r,group:ids.get(r.questionId)});
 }
 const result=[];
 for(const [key,records] of cohorts){
  const [experimentId,engine,model,region,language,searchEnabled]=JSON.parse(key);
  for(const group of ['all',...new Set(questions.map(q=>q.group))]){
   const subset=records.filter(r=>group==='all'||r.group===group);if(!subset.length)continue;
   const byQ=new Map();for(const r of subset){if(!byQ.has(r.questionId))byQ.set(r.questionId,[]);byQ.get(r.questionId).push(r);}
   const mean=k=>[...byQ.values()].reduce((sum,a)=>sum+a.filter(r=>r[k]).length/a.length,0)/byQ.size;
   const assessed=subset.filter(r=>['correct','incorrect'].includes(r.accuracy));
   const pct=n=>Math.round(n*1000)/10;
   result.push({experimentId,engine,model,region,language,searchEnabled,group,trials:subset.length,questions:byQ.size,expectedQuestions:questions.filter(q=>group==='all'||q.group===group).length,mentionPct:pct(mean('mentioned')),recommendationPct:pct(mean('recommended')),citationPct:pct(mean('cited')),assessed:assessed.length,errorPct:assessed.length?pct(assessed.filter(r=>r.accuracy==='incorrect').length/assessed.length):null});
  }
 }
 return result;
}
