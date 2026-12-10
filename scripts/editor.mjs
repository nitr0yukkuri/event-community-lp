// Operator-owned input JSON. Never auto-confirm or auto-approve.
import {readFileSync} from 'node:fs';
const file=process.argv[2],origin=process.env.EDITOR_ORIGIN,token=process.env.EDITOR_TOKEN;
if(!file||!origin||!token)throw Error('Usage: EDITOR_ORIGIN and EDITOR_TOKEN in environment; npm run editor -- command.local.json');
const url=new URL(origin);if(url.protocol!=='https:'||url.origin!==origin||!(/^[A-Za-z0-9_-]{43,128}$/).test(token))throw Error('Invalid editor configuration');
const body=readFileSync(file);if(body.length>65536)throw Error('Input too large');JSON.parse(body);
const res=await fetch(origin+'/editor',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body});
const text=await res.text();if(!res.ok){console.error('Editor HTTP '+res.status);if(res.headers.get('content-type')?.includes('application/json'))console.error(text);process.exitCode=1;}else console.log(JSON.stringify(JSON.parse(text),null,2));
