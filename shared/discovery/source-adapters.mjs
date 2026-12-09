import {extractCandidates} from '../../workers/publisher/sources.mjs';
// Registry is code-owned, not user input. Adapters receive bounded public response
// data only; network access is outside this boundary. No provider-specific adapter
// is enabled without reviewed terms and fixtures.
export function extractFromSource(fetched,adapters=[]){
 const origin=new URL(fetched.url).origin;
 const adapter=adapters.find(a=>a.origin===origin);
 const rows=adapter?adapter.parse(fetched.text,fetched.url):extractCandidates(fetched.text,fetched.url);
 if(!Array.isArray(rows))throw Error('invalid adapter output');
 return rows.slice(0,10).filter(e=>e&&typeof e==='object');
}
