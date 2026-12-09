import {readFileSync} from 'node:fs';
import {report} from '../geo/measure.mjs';
const questions=JSON.parse(readFileSync(new URL('../geo/questions.json',import.meta.url),'utf8'));
const [path,origin]=process.argv.slice(2);
if(!path){console.log('Usage: npm run geo:report -- geo-results.local.jsonl https://your-domain.example/');console.log('Question count:',questions.length);process.exit(0);}
if(!origin)throw Error('Supply canonical production origin');
const records=readFileSync(path,'utf8').split(/\r?\n/).filter(l=>l.trim()).map(l=>JSON.parse(l));
console.table(report(records,questions,origin));
