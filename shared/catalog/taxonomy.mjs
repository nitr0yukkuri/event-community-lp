export const TAGS=Object.freeze({go:'Go',typescript:'TypeScript',javascript:'JavaScript',rust:'Rust',python:'Python',ai:'AI・機械学習',cloud:'クラウド',sre:'SRE',backend:'バックエンド',frontend:'フロントエンド',security:'セキュリティ',mobile:'モバイル',iot:'IoT',oss:'OSS'});
export const AUDIENCES=Object.freeze({student:'学生',professional:'社会人',beginner:'初心者'});
export const AXES=Object.freeze({fee_kind:['free','paid','unknown'],networking:['yes','no','unknown'],public_access:['yes','no','unknown'],travel_support:['yes','no','unknown'],lodging_support:['yes','no','unknown'],ticket_support:['yes','no','unknown'],vocational_eligible:['yes','no','unknown']});
export const TAXONOMY_VERSION=1;
export function knownTags(value,dict){
 if(value==null)return [];
 if(!Array.isArray(value)||value.length>20||value.some(x=>typeof x!=='string'||!Object.hasOwn(dict,x)))throw Error('invalid tags');
 return [...new Set(value)].sort();
}
const rules={go:/(?:\bGolang\b|\bGo(?:\s+(?:Conference|言語|開発)|言語|エンジニア)|^Go$)/iu,typescript:/\bTypeScript\b|TSKaigi/iu,javascript:/\bJavaScript\b/iu,rust:/\bRust\b/iu,python:/\bPython\b/iu,ai:/\bAI\b|機械学習|生成AI/iu,cloud:/クラウド|\bKubernetes\b|\bcloud\b/iu,sre:/\bSRE\b/iu,backend:/バックエンド|\bbackend\b/iu,frontend:/フロントエンド|\bfrontend\b/iu,security:/セキュリティ|\bsecurity\b/iu,mobile:/モバイル|\bAndroid\b|\biOS\b/iu,iot:/\bIoT\b/iu,oss:/\bOSS\b|オープンソース/iu};
// Suggestions only. No inferred eligibility, support, price or networking facts.
export function classifyOfficial({name='',description=''}={}){
 const text=[name,description].filter(x=>typeof x==='string').join(' ').slice(0,6000);
 const matches=Object.entries({hackathon:/ハッカソン|\bhackathon\b/iu,conference:/カンファレンス|\bconference\b|技術会議/iu,meetup:/勉強会|\bmeetup\b|\bLT会\b/iu}).filter(([,re])=>re.test(text)).map(([k])=>k);
 const tags=Object.entries(rules).filter(([,re])=>re.test(text)).map(([k])=>k);
 return {version:TAXONOMY_VERSION,category:matches.length===1?matches[0]:null,categoryCandidates:matches,tags,confidence:matches.length===1?'candidate':'review',requiresReview:true};
}
