import {performance} from 'node:perf_hooks';
const origin=process.argv[2],url=new URL(origin);
if(url.protocol!=='https:'||url.origin!==origin)throw Error('Provide an exact HTTPS origin you own and are authorized to probe');
const results=[];
for(const path of ['/events/','/api/events','/scholarships/']){
 const samples=[],statuses={};let bytes=0;
 for(let i=0;i<10;i++){
  const started=performance.now();let status='error';
  try{const r=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(5000)});status=String(r.status);const reader=r.body?.getReader();let n=0;if(reader){try{while(true){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>1048576){await reader.cancel();status='too_large';break;}}}finally{reader.releaseLock();}}bytes+=n;}catch{}
  samples.push(performance.now()-started);statuses[status]=(statuses[status]??0)+1;
  if(status==='429'||status==='503')break;
  await new Promise(r=>setTimeout(r,250));
 }
 samples.sort((a,b)=>a-b);const q=p=>Math.round(samples[Math.ceil(p*samples.length)-1]);results.push({path,requests:samples.length,p50_ms:q(.5),p95_ms:q(.95),statuses,response_bytes:bytes});
 if(statuses['429']||statuses['503'])break;
}
console.log(JSON.stringify({origin,measured_at:new Date().toISOString(),mode:'sequential HTTP smoke probe; not load or cost evidence',results},null,2));
