// Manual results only. No automated prompts, fake citations or personal conversation export.
import {readFileSync} from 'node:fs';
const questions=JSON.parse(readFileSync(new URL('../geo/questions.json',import.meta.url),'utf8'));
const path=process.argv[2];
if(!path){console.log('Usage: npm run geo:report -- geo-results.local.jsonl');console.log('Question count:',questions.length);process.exit(0);}
const ids=new Set(questions.map(q=>q.id)),groups=new Map(),seen=new Set();
for(const line of readFileSync(path,'utf8').split(/\r?\n/).filter(Boolean)){
 const r=JSON.parse(line);
 if(!ids.has(r.questionId)||typeof r.engine!=='string'||!r.engine||typeof r.measuredAt!=='string'||!Number.isFinite(Date.parse(r.measuredAt))||typeof r.searchEnabled!=='boolean'||typeof r.mentioned!=='boolean'||typeof r.recommended!=='boolean'||typeof r.cited!=='boolean'||(r.recommended&&!r.mentioned))throw Error('Invalid measurement');
 if(r.cited&&(!Array.isArray(r.citationUrls)||!r.citationUrls.length||r.citationUrls.some(u=>{try{return new URL(u).protocol!=='https:'}catch{return true;}})))throw Error('Citations require verified HTTPS URLs');
 const key=JSON.stringify([r.engine,r.measuredAt,r.questionId,r.searchEnabled]);if(seen.has(key))throw Error('Duplicate measurement');seen.add(key);
 const group=r.engine+' / search='+r.searchEnabled;
 const t=groups.get(group)??{engine:r.engine,searchEnabled:r.searchEnabled,n:0,mentioned:0,recommended:0,cited:0};
 t.n++;t.mentioned+=Number(r.mentioned);t.recommended+=Number(r.recommended);t.cited+=Number(r.cited);groups.set(group,t);
}
console.table([...groups.values()].map(g=>({...g,mentionRate:(100*g.mentioned/g.n).toFixed(1)+'%',recommendationRate:(100*g.recommended/g.n).toFixed(1)+'%',citationRate:(100*g.cited/g.n).toFixed(1)+'%'})));
