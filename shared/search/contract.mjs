import {TAGS,AUDIENCES} from '../catalog/taxonomy.mjs';
import {InputError} from '../catalog/domain.mjs';
export const PREFECTURES=['北海道','青森県','岩手県','宮城県','秋田県','山形県','福島県','茨城県','栃木県','群馬県','埼玉県','千葉県','東京都','神奈川県','新潟県','富山県','石川県','福井県','山梨県','長野県','岐阜県','静岡県','愛知県','三重県','滋賀県','京都府','大阪府','兵庫県','奈良県','和歌山県','鳥取県','島根県','岡山県','広島県','山口県','徳島県','香川県','愛媛県','高知県','福岡県','佐賀県','長崎県','熊本県','大分県','宮崎県','鹿児島県','沖縄県'];
const en=(values,description)=>({type:'string',enum:values,description});
const yes=description=>({type:'boolean',const:true,description});
const date=description=>({type:'string',pattern:'^\\d{4}-\\d{2}-\\d{2}$',description});
export const searchProperties={category:en(['conference','hackathon','meetup','other'],'Event type'),region:en(['kansai'],'Kansai only'),prefecture:en(PREFECTURES,'Exact prefecture'),format:en(['online','offline','hybrid'],'Exact format; online does not include hybrid'),tag:en(Object.keys(TAGS),'One confirmed technology tag'),audience:en(Object.keys(AUDIENCES),'Confirmed audience tag; student is NOT student-only'),fee:en(['free','paid'],'Event fee, not social event fee'),networking:en(['yes'],'Confirmed networking event'),support:en(['yes','deadline_future'],'Support exists / confirmed deadline in future, NOT proof of open applications'),travelSupport:yes('Confirmed student travel support'),vocationalEligible:yes('Confirmed vocational school eligibility for student support, not general attendance'),startDate:date('Inclusive event start date JST'),endDate:date('Exclusive event start date JST'),q:{type:'string',minLength:1,maxLength:80,description:'Literal keyword in name/description/organizer'},sort:en(['date','new','deadline'],'Order'),page:{type:'integer',minimum:1,maximum:20},limit:{type:'integer',minimum:1,maximum:10}};
export function jstDate(s){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))throw new InputError('Invalid date');
 const ms=Date.parse(s+'T00:00:00+09:00');if(!Number.isFinite(ms)||new Date(ms+9*3600000).toISOString().slice(0,10)!==s)throw new InputError('Invalid date');return new Date(ms).toISOString();
}
export function validateSearch(input={},{scholarship=false}={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new InputError('Invalid tool arguments');
 for(const [k,v] of Object.entries(input)){const s=Object.hasOwn(searchProperties,k)?searchProperties[k]:null;if(!s||typeof v!==(s.type==='integer'?'number':s.type)||s.enum&&!s.enum.includes(v)||s.const!==undefined&&v!==s.const||s.type==='integer'&&(!Number.isSafeInteger(v)||v<s.minimum||v>s.maximum)||s.type==='string'&&(v.length>(s.maxLength??100)||!v.trim()||s.pattern&&!new RegExp(s.pattern).test(v)))throw new InputError('Invalid argument: '+k);}
 const {startDate,endDate,page=1,limit=5,support,...rest}=input;
 const startFrom=startDate?jstDate(startDate):null,startBefore=endDate?jstDate(endDate):null;
 if(startFrom&&startBefore&&startFrom>=startBefore)throw new InputError('Invalid date interval');
 assertGeography(rest);
 return {...rest,country:'JP',support:support==='deadline_future'?'deadline_future':support==='yes'||scholarship,startFrom,startBefore,offset:(page-1)*limit,limit:limit+1,page,pageSize:limit};
}

export function assertGeography({region=null,prefecture=null,format=null}={}){
 if(format==='online'&&(region||prefecture))throw new InputError('Online event and physical venue filters conflict');
 if(region==='kansai'&&prefecture&&!['大阪府','京都府','兵庫県','奈良県','滋賀県','和歌山県'].includes(prefecture))throw new InputError('Conflicting region');
}
