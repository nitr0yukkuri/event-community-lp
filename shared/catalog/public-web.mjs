import {changeLabels} from './changes.mjs';
import {interpret,intentQuery} from '../search/intent.mjs';
import {PREFECTURES,jstDate,assertGeography} from '../search/contract.mjs';
import {categoryContent,guidePath,breadcrumbSchema} from '../../src/lib/editorial.mjs';
import {TAGS,AUDIENCES} from './taxonomy.mjs';
import {catalog} from './repository.mjs';
import {categoryLabels,validSlug} from './domain.mjs';
import {siteConfig,staticRoutes} from '../../src/lib/seo.mjs';
const SITE='イベント共有鯖';
const PAGE_SIZE=30;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const jsonLd=value=>JSON.stringify(value).replace(/</g,'\\u003c');
const CATEGORIES=Object.keys(categoryLabels);
const statuses={scheduled:'開催予定',postponed:'延期',cancelled:'中止',completed:'開催終了',ongoing:'開催中',started_unknown:'開始時刻経過（終了未確認）'};
const registration={open:'募集あり（公式情報確認時点）',closed:'募集終了・受付対象外',unknown:'未確認'};
const support={none:'支援なし',unknown:'未確認',closed:'応募期限終了・受付対象外',deadline_future:'応募期限前（募集状況は公式サイトを確認）'};
const formats={online:'オンライン',offline:'現地開催',hybrid:'ハイブリッド'};
export function config(env,request){
 const s=siteConfig(env.PUBLIC_SITE_URL,env.PUBLIC_INDEXABLE,env.PUBLIC_DISCORD_INVITE_CODE);
 const origin=new URL(request.url).origin;
 const enabled=env.CATALOG_ENABLED==='true';
 return {...s,enabled,indexable:enabled&&s.indexable&&origin===new URL(s.url).origin,invite:/^[A-Za-z0-9-]{2,64}$/.test(env.PUBLIC_DISCORD_INVITE_CODE??'')?'https://discord.gg/'+env.PUBLIC_DISCORD_INVITE_CODE:null};
}
function headers(type='text/html; charset=utf-8',index=false){
 return {'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','Content-Security-Policy':"default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",...(!index?{'X-Robots-Tag':'noindex, follow'}:{})};
}
function html(body,{status=200,index=false}={}){return new Response(body,{status,headers:headers(undefined,index)});}
function page({title,description,content,canonical,index=false,schema=null,crumbs=null,invite=null}){
 const breadcrumb=crumbs?'<nav aria-label="パンくずリスト" class="breadcrumbs">'+crumbs.map((c,i)=>i===crumbs.length-1?'<span aria-current="page">'+esc(c.name)+'</span>':'<a href="'+esc(c.path)+'">'+esc(c.name)+'</a>').join('')+'</nav>':'';
 const image=canonical?esc(new URL('/ogp.png',canonical).href):null;
 const social=image?'<meta property="og:image" content="'+image+'"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Event Share 技術イベント共有コミュニティ"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="'+image+'">':'';
 return '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title+' | '+SITE)+'</title><meta name="description" content="'+esc(description)+'"><meta name="robots" content="'+(index?'index, follow, max-image-preview:large':'noindex, follow')+'"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/catalog.css">'+(canonical?'<link rel="canonical" href="'+esc(canonical)+'"><meta property="og:url" content="'+esc(canonical)+'">':'')+'<meta property="og:title" content="'+esc(title+' | '+SITE)+'"><meta property="og:description" content="'+esc(description)+'"><meta property="og:type" content="website"><meta property="og:site_name" content="'+SITE+'"><meta property="og:locale" content="ja_JP">'+social+(index&&crumbs&&canonical?'<script type="application/ld+json">'+jsonLd(breadcrumbSchema(canonical,crumbs))+'</script>':'')+(schema&&index?'<script type="application/ld+json">'+jsonLd(schema)+'</script>':'')+'</head><body><header><a href="/">'+SITE+'</a><nav><a href="/events/">イベント</a><a href="/guides/">探し方</a><a href="/about/">掲載方針</a></nav></header><main>'+breadcrumb+content+'</main><footer><a href="/about/">情報の確認・訂正について</a>'+(invite?'<a class="cta" href="'+esc(invite)+'" rel="noopener noreferrer">Discordコミュニティに参加する ↗</a>':'')+'<p>イベント共有鯖は、各イベントの主催者ではありません。</p></footer></body></html>';
}
function errorPage(status,message){return html(page({title:message,description:message,content:'<h1>'+esc(message)+'</h1><p><a href="/">トップへ戻る</a></p>'}),{status});}
const pathFor=slug=>'/events/'+slug+'/';
const localTime=(original,utc)=>original&&utc?'<time datetime="'+esc(utc)+'">'+esc(original.replace('T',' '))+'</time>':'未確認';
const value=x=>x?esc(x):'未確認';
const detailIndexable=e=>Boolean(e.description);
function card(e){
 return '<article class="event-card"><p class="eyebrow">'+esc(categoryLabels[e.category])+' / '+esc(statuses[e.event_phase??e.event_status])+'</p><h2><a href="'+pathFor(e.slug)+'">'+esc(e.name)+'</a></h2><p>'+localTime(e.start,e.start_at)+' / '+esc(formats[e.format])+' / '+value(e.location)+'</p><p>募集：'+esc(registration[e.registration_state])+'　学生支援：'+esc(e.support==='yes'?'あり':e.support==='no'?'なし':'未確認')+'</p>'+(e.event_recheck_required||e.scholarship_recheck_required?'<p role="status">公式情報の再確認が必要です。</p>':'')+tagMarkup(e)+(e.description?'<p>'+esc(e.description)+'</p>':'')+'<p class="small">公式確認：'+esc(e.source_checked_at?.slice(0,10)??'未確認')+'</p></article>';
}
function tagMarkup(e){return '<p class="tags">'+[...e.tags.map(t=>TAGS[t]),...(e.fee_kind==='free'?['無料']:[]),...(e.networking==='yes'?['懇親会あり']:[]),...e.audiences.map(t=>AUDIENCES[t])].map(t=>'<span>'+esc(t)+'</span>').join('')+'</p>';}
const tracking=k=>/^utm_/i.test(k)||['gclid','fbclid'].includes(k.toLowerCase());
const canonicalPath=p=>p.endsWith('/')?p:p+'/';
const baseQuery=url=>new URLSearchParams([...url.searchParams].filter(([k])=>!tracking(k)).sort(([a],[b])=>a.localeCompare(b)));
const categoryRoutes={'/conferences/':{category:'conference'},'/hackathons/':{category:'hackathon'},'/meetups/':{category:'meetup'},'/scholarships/':{support:true},'/events/kansai/':{region:'kansai'},'/events/online/':{format:'online'}};
function listOptions(url,fixed={}){
 const p=baseQuery(url);
 if([...p.keys()].some(k=>p.getAll(k).length!==1))return null;
 for(const [k,v] of [...p])if(v==='')p.delete(k);
 const keys=['category','support','when','page','region','format','tag','audience','fee','networking','q','sort','country','prefecture','travelSupport','vocationalEligible','startDate','endDate'];
 if([...p.keys()].some(k=>!keys.includes(k)||p.getAll(k).length!==1))return null;
 if((fixed.category&&p.has('category')&&p.get('category')!==fixed.category)||(fixed.region&&p.has('region')&&p.get('region')!==fixed.region)||(fixed.format&&p.has('format')&&p.get('format')!==fixed.format))return null;
 const category=fixed.category??p.get('category')??null;
 const supportOnly=p.get('support')==='deadline_future'?'deadline_future':fixed.support??(p.get('support')==='yes');
 const when=p.get('when')??'upcoming';
 const pageNum=p.get('page')??'1';
 if((category!==null&&!CATEGORIES.includes(category))||!['upcoming','past','all'].includes(when)||!/^[1-9]\d{0,3}$/.test(pageNum)||Number(pageNum)>1000||(p.has('support')&&!['yes','deadline_future'].includes(p.get('support'))))return null;
 const region=fixed.region??p.get('region'),format=fixed.format??p.get('format'),tag=p.get('tag'),audience=p.get('audience'),fee=p.get('fee'),networking=p.get('networking'),q=p.get('q'),sort=p.get('sort')??'date';
 if((region!==null&&region!=='kansai')||(format!==null&&!['online','offline','hybrid'].includes(format))||(tag!==null&&!Object.hasOwn(TAGS,tag))||(audience!==null&&!Object.hasOwn(AUDIENCES,audience))||(fee!==null&&!['free','paid'].includes(fee))||(networking!==null&&networking!=='yes')||(q!==null&&(!q.trim()||q.length>80))||!['date','new','deadline'].includes(sort))return null;
 const country=p.get('country'),prefecture=p.get('prefecture');try{assertGeography({region,prefecture,format});}catch{return null;}if(country!==null&&country!=='JP'||prefecture!==null&&!PREFECTURES.includes(prefecture)||['travelSupport','vocationalEligible'].some(k=>p.has(k)&&p.get(k)!=='true'))return null;
 let startFrom=null,startBefore=null;try{if(p.has('startDate'))startFrom=jstDate(p.get('startDate'));if(p.has('endDate'))startBefore=jstDate(p.get('endDate'));}catch{return null;}
 if(startFrom&&startBefore&&startFrom>=startBefore)return null;
 return {category,support:supportOnly,region,format,tag,audience,fee,networking,q,sort,country,prefecture,travelSupport:p.has('travelSupport')?true:null,vocationalEligible:p.has('vocationalEligible')?true:null,startFrom,startBefore,when,page:Number(pageNum),offset:(Number(pageNum)-1)*PAGE_SIZE,limit:PAGE_SIZE+1};
}
function pageLink(url,num){const p=baseQuery(url);if(num===1)p.delete('page');else p.set('page',String(num));return esc(canonicalPath(url.pathname)+(p.size?'?'+p.toString():''));}
function listNav(env){return '<nav class="filters"><a href="/events/">開催予定</a>'+(env.NATURAL_SEARCH_ENABLED==='true'?'<a href="/events/ai/">自然言語検索（試験）</a>':'')+(env.SCHOLARSHIP_REPORT_ENABLED==='true'?'<a href="/scholarships/report/">学生支援の集計</a>':'')+'<a href="/events/?when=past">過去</a><a href="/conferences/">カンファレンス</a><a href="/hackathons/">ハッカソン</a><a href="/meetups/">勉強会</a><a href="/scholarships/">学生支援</a><a href="/events/kansai/">大阪・関西</a><a href="/events/online/">オンライン</a><a href="/events/?sort=new">新着</a><a href="/events/?sort=deadline">締切順</a></nav>';}
function selectField(name,label,items,selected){return '<label>'+label+'<select name="'+name+'"><option value="">すべて</option>'+Object.entries(items).map(([k,v])=>'<option value="'+esc(k)+'"'+(k===selected?' selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';}
function filterForm(opts){return '<form class="search-form" action="/events/" method="get"><label>キーワード<input name="q" maxlength="80" value="'+esc(opts.q??'')+'" placeholder="イベント名・説明・主催者"></label>'+selectField('when','開催期間',{upcoming:'開催予定',past:'過去',all:'すべて'},opts.when)+selectField('category','形式',categoryLabels,opts.category)+selectField('format','開催形式',formats,opts.format)+selectField('region','地域',{kansai:'大阪・関西'},opts.region)+selectField('country','対象国',{JP:'日本（確認済み）'},opts.country)+selectField('prefecture','都道府県',Object.fromEntries(PREFECTURES.map(p=>[p,p])),opts.prefecture)+'<label>開催開始日（JST）<input type="date" name="startDate" value="'+esc(opts.startFrom?new Date(Date.parse(opts.startFrom)+9*3600000).toISOString().slice(0,10):'')+'"></label><label>開催開始日の上限（この日を含まない）<input type="date" name="endDate" value="'+esc(opts.startBefore?new Date(Date.parse(opts.startBefore)+9*3600000).toISOString().slice(0,10):'')+'"></label><label><input type="checkbox" name="travelSupport" value="true"'+(opts.travelSupport?' checked':'')+'> 交通費支援あり</label><label><input type="checkbox" name="vocationalEligible" value="true"'+(opts.vocationalEligible?' checked':'')+'> 専門学生が支援対象</label>'+selectField('tag','技術',TAGS,opts.tag)+selectField('audience','対象',AUDIENCES,opts.audience)+selectField('fee','費用',{free:'無料',paid:'有料'},opts.fee)+selectField('sort','並び順',{date:'開催日',new:'新着',deadline:'募集締切'},opts.sort) +selectField('support','学生支援',{yes:'支援制度あり',deadline_future:'応募期限前（募集状況は要確認）'},opts.support===true?'yes':opts.support)+'<label><input type="checkbox" name="networking" value="yes"'+(opts.networking?' checked':'')+'> 懇親会あり</label><button type="submit">検索</button><a href="/events/">リセット</a></form>';}
function categoryIndex(env,path,rows){if(path==='/events/')return rows.length>0;const allow=(env.CATALOG_INDEX_CATEGORIES??'').split(',').map(x=>x.trim());return Object.hasOwn(categoryRoutes,path)&&allow.includes(path)&&rows.length>=3;}
function editorialSection(path){const e=categoryContent[path];return e?'<section class="editorial-note"><h2>'+esc(e.heading)+'</h2><p>'+esc(e.text)+'</p><p><a href="'+guidePath(e.guide)+'">詳しい探し方・確認手順</a> ／ <a href="/about/">掲載方針</a></p></section>':'';}
const crumbsFor=(title,path)=>[{name:SITE,path:'/'},...(path!=='/events/'&&path.startsWith('/events/')?[{name:'技術イベント一覧',path:'/events/'}]:[]),{name:title,path}];
function programMarkup(e){const warning=e.scholarship_recheck_required?'<p role="status">学生支援の公式情報に再確認が必要な項目があります。最新条件は公式要項をご確認ください。</p>':'';return warning+(e.scholarship_programs.length?'<section><h2>個別の学生支援制度</h2>'+e.scholarship_programs.map(p=>'<article class="event-card"><h3>'+esc(p.name)+'</h3><p>提供者：'+value(p.provider)+'</p><p>対象：'+value(p.eligibility)+'</p><p>内容：'+value(p.benefits)+'</p><p>交通費支援：'+value({yes:'あり',no:'なし',unknown:'未確認'}[p.travel_support])+' ／ 専門学生：'+value({yes:'対象',no:'対象外',unknown:'未確認'}[p.vocational_eligible])+'</p><p>応募期限：'+localTime(p.deadline,p.deadline_at)+'</p><a href="'+esc(p.url)+'" rel="noopener noreferrer">公式支援要項</a></article>').join('')+'</section>':e.support==='yes'?'<p>個別制度への紐付けは未確認です。複数の支援条件を同時に満たすとは限りません。</p>':'');}
function discordCTA(invite){return invite?'<aside class="discord-cta"><h2>最新のイベント情報はDiscordで。</h2><p>新着イベントの共有や、参加者同士の交流はコミュニティへ。公式の参加申し込みは各イベントページで確認できます。</p><a class="cta" href="'+esc(invite)+'" rel="noopener noreferrer">Discordコミュニティに参加する ↗</a></aside>':'';}
export async function summaryApi(request,env){const c=config(env,request);const h=headers('application/json; charset=utf-8');if(!c.enabled)return Response.json({error:'not found'},{status:404,headers:h});try{return Response.json(await catalog(env.EVENTS_DB).summary(),{headers:h});}catch{return Response.json({error:'unavailable'},{status:503,headers:h});}}
export async function listPage(request,env,fixed={}){
 const c=config(env,request);if(!c.enabled)return errorPage(404,'ページが見つかりません');
 const url=new URL(request.url),opts=listOptions(url,fixed);if(!opts)return errorPage(400,'検索条件が不正です');
 try{
  const events=await catalog(env.EVENTS_DB).list(opts),hasNext=events.length>PAGE_SIZE,rows=events.slice(0,PAGE_SIZE);
  if(opts.page>1&&!rows.length)return errorPage(404,'ページが見つかりません');
  const title=fixed.support?'学生支援のある技術イベント':fixed.category==='hackathon'?'ハッカソン情報':fixed.region==='kansai'?'大阪・関西の技術イベント':fixed.category==='conference'?'技術カンファレンス':fixed.category==='meetup'?'技術勉強会・LT':fixed.format==='online'?'オンライン技術イベント':'技術イベント一覧';
  const path=canonicalPath(url.pathname),query=baseQuery(url);for(const [k,v] of [...query])if(v==='')query.delete(k);
  const index=c.indexable&&query.size===0&&categoryIndex(env,path,rows);
  // Curated category pages need useful independent content before indexing.
  const canonical=c.url?new URL(path+(query.size?'?'+query.toString():''),c.url).href:null;
  const intro=fixed.support?'交通費・宿泊費・参加費の支援などが公式情報で確認されたイベントを掲載します。支援内容・対象・募集期限は公式募集要項を確認してください。':fixed.category==='hackathon'?'開催形式、対象、応募期限、参加費を確認し、公式ページから申し込んでください。':fixed.region==='kansai'?'大阪・京都・兵庫・奈良・滋賀・和歌山の現地またはハイブリッド開催を、確認済みの都道府県情報に基づいて掲載します。会場・アクセスは公式情報を確認してください。':'公式情報を確認・承認した技術イベントを掲載します。日程や募集条件は変更される場合があります。';
  const content='<p class="eyebrow">EVENT CATALOG</p><h1>'+title+'</h1><p>'+intro+'</p>'+listNav(env)+editorialSection(path)+filterForm(opts)+(rows.length?rows.map(card).join(''):'<p>掲載条件に一致する公開イベントはまだありません。</p>')+'<nav class="pagination">'+(opts.page>1?'<a href="'+pageLink(url,opts.page-1)+'">前へ</a>':'')+(hasNext?'<a href="'+pageLink(url,opts.page+1)+'">次へ</a>':'')+'</nav>'+discordCTA(c.invite);
  return html(page({title,description:intro,content,canonical,index,crumbs:crumbsFor(title,path),invite:c.invite}),{index});
 }catch{return errorPage(503,'イベント情報を取得できません');}
}
export function eventSchema(e,canonical){
 // Google's Event feature requires a real physical location and a specific event page.
 if(e.event_recheck_required||e.public_access!=='yes'||e.format!=='offline'||!e.venue_name||!e.street_address||!e.address_locality||!e.address_region||!e.address_country||!e.description||!canonical||e.event_status==='postponed')return null;
 const address={'@type':'PostalAddress',streetAddress:e.street_address,addressLocality:e.address_locality,addressRegion:e.address_region,addressCountry:e.address_country,...(e.postal_code?{postalCode:e.postal_code}:{})};
 const schema={'@context':'https://schema.org','@type':'Event',name:e.name,startDate:e.start,url:canonical,description:e.description,location:{'@type':'Place',name:e.venue_name,address},...(e.end?{endDate:e.end}:{}),...(e.organizer?{organizer:{'@type':'Organization',name:e.organizer}}:{})};
 if(e.event_status==='cancelled')schema.eventStatus='https://schema.org/EventCancelled';
 else if(e.event_status==='scheduled')schema.eventStatus='https://schema.org/EventScheduled';
 if(e.format==='offline')schema.eventAttendanceMode='https://schema.org/OfflineEventAttendanceMode';
 return schema;
}
export async function detailPage(request,env,slug){
 const c=config(env,request);if(!c.enabled||!validSlug(slug))return errorPage(404,'イベントが見つかりません');
 try{
  const db=catalog(env.EVENTS_DB),e=await db.get(slug);if(!e)return errorPage(404,'イベントが見つかりません');
  const history=await db.changes(slug,e.revision);
  const historyHtml=history.length?'<section><h2>公開情報の更新履歴</h2><p>承認された掲載情報の変更分類です。主催者が変更した日時とは限りません。</p><ul>'+history.map(h=>'<li><time datetime="'+esc(h.published_at)+'">'+esc(h.published_at.slice(0,10))+'</time>：'+esc(h.kinds.map(k=>changeLabels[k]).join('・'))+'</li>').join('')+'</ul></section>':'';
  const canonical=c.url?new URL(pathFor(e.slug),c.url).href:null,index=c.indexable&&detailIndexable(e);
  const addr=[e.venue_name,e.street_address,e.address_locality,e.address_region,e.address_country,e.postal_code].filter(Boolean).join(' / ');
  const facts=[['開催日時',localTime(e.start,e.start_at)+(e.end?' ～ '+localTime(e.end,e.end_at):'')],['開催状況',esc(statuses[e.event_phase??e.event_status])],['開催形式',esc(formats[e.format])],['地域・会場',value(e.location)],['会場住所',value(addr)],['主催者',value(e.organizer)],['参加費',value(e.fee??({free:'無料',paid:'有料'}[e.fee_kind]))],['募集状況',esc(registration[e.registration_state])],['募集期限',localTime(e.deadline,e.deadline_at)],['学生支援',esc(e.support==='yes'?'あり':e.support==='no'?'なし':'未確認')],['学生支援の応募状況',esc(support[e.support_state])],['学生支援の概要（個別制度は下記）',value(e.support_details)],['旧集約の応募期限（個別制度とは別）',localTime(e.support_deadline,e.support_deadline_at)],['交通費支援（集約・制度の紐付けは別）',value({yes:'あり',no:'なし',unknown:'未確認'}[e.travel_support])],['宿泊費支援',value({yes:'あり',no:'なし',unknown:'未確認'}[e.lodging_support])],['参加費支援',value({yes:'あり',no:'なし',unknown:'未確認'}[e.ticket_support])],['専門学生の支援対象（集約・制度の紐付けは別）',value({yes:'対象',no:'対象外',unknown:'未確認'}[e.vocational_eligible])],['懇親会',value({yes:'あり',no:'なし',unknown:'未確認'}[e.networking])],['公式情報確認日',value(e.source_checked_at?.slice(0,10))],['公開承認日',value(e.published_at?.slice(0,10))],['情報の鮮度',e.stale?'公式情報の再確認が必要':'確認から14日以内']];
  const content='<h1>'+esc(e.name)+'</h1>'+(e.event_recheck_required?'<p role="status">イベントの公式情報に再確認が必要な項目があります。最新の日程・募集条件は公式ページをご確認ください。</p>':'')+tagMarkup(e)+(e.description?'<p class="lead">'+esc(e.description)+'</p>':'')+'<dl>'+facts.map(([k,v])=>'<dt>'+k+'</dt><dd>'+v+'</dd>').join('')+'</dl>'+programMarkup(e)+historyHtml+'<section><h2>公式情報・申し込み</h2><p>このページはイベント共有鯖が掲載した情報です。主催者による公式告知ではありません。未確認の項目は「なし」を意味しません。最新の募集条件は主催者の公式ページで確認してください。</p><p><a href="/about/">情報の確認・掲載方針</a></p><p><a class="cta" href="'+esc(e.url)+'" rel="noopener noreferrer">公式イベントページ ↗</a></p>'+(e.support_url?'<p><a href="'+esc(e.support_url)+'" rel="noopener noreferrer">公式の学生支援情報 ↗</a></p>':'')+'</section>'+discordCTA(c.invite);
  return html(page({title:e.name,description:e.description??e.name+'の開催情報と公式リンク。',content,canonical,index,schema:eventSchema(e,canonical),crumbs:crumbsFor(e.name,pathFor(e.slug)),invite:c.invite}),{index});
 }catch{return errorPage(503,'イベント情報を取得できません');}
}
export async function listApi(request,env){
 const c=config(env,request),h=headers('application/json; charset=utf-8');if(!c.enabled)return Response.json({error:'not found'},{status:404,headers:h});
 const opts=listOptions(new URL(request.url));if(!opts)return Response.json({error:'invalid query'},{status:400,headers:h});
 try{const rows=await catalog(env.EVENTS_DB).list(opts);return Response.json({events:rows.slice(0,PAGE_SIZE),page:opts.page,hasNext:rows.length>PAGE_SIZE},{headers:h});}catch{return Response.json({error:'unavailable'},{status:503,headers:h});}
}
export async function detailApi(request,env,slug){
 const c=config(env,request),h=headers('application/json; charset=utf-8');if(!c.enabled||!validSlug(slug))return Response.json({error:'not found'},{status:404,headers:h});
 try{const db=catalog(env.EVENTS_DB),e=await db.get(slug);return e?Response.json({...e,changes:await db.changes(slug,e.revision)},{headers:h}):Response.json({error:'not found'},{status:404,headers:h});}catch{return Response.json({error:'unavailable'},{status:503,headers:h});}
}
export async function sitemapResponse(request,env,next){
 const c=config(env,request);if(!c.enabled)return next();
 const h=headers('application/xml; charset=utf-8',c.indexable);
 if(!c.indexable)return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>',{headers:h});
 try{
  const db=catalog(env.EVENTS_DB),rows=await db.sitemapRows(),upcoming=await db.list({limit:1});
  const routes=[...staticRoutes,...(upcoming.length?['/events/']:[])];
  for(const [path,fixed] of Object.entries(categoryRoutes)){if(!(env.CATALOG_INDEX_CATEGORIES??'').split(',').map(x=>x.trim()).includes(path))continue;const candidates=await db.list({...fixed,limit:3});if(categoryIndex(env,path,candidates))routes.push(path);}
  const xml=routes.map(path=>'<url><loc>'+esc(new URL(path,c.url).href)+'</loc></url>').concat(rows.map(row=>'<url><loc>'+esc(new URL(pathFor(row.slug),c.url).href)+'</loc><lastmod>'+esc(row.published_at)+'</lastmod></url>')).join('');
  return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+xml+'</urlset>',{headers:h});
 }catch{return new Response('Sitemap unavailable',{status:503,headers:headers('text/plain; charset=utf-8')});}
}

export async function naturalSearchPage(request,env){
 const c=config(env,request);if(!c.enabled||env.NATURAL_SEARCH_ENABLED!=='true')return errorPage(404,'ページが見つかりません');
 const title='自然言語で技術イベントを探す（試験）';
 let formText='',analysis='';
 if(request.method==='POST'){
  const origin=request.headers.get('Origin');if(origin!==new URL(request.url).origin)return errorPage(403,'検索元が不正です');
  if(!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))return errorPage(415,'入力形式が不正です');
  const reader=request.body?.getReader();if(!reader)return errorPage(400,'入力がありません');
  let total=0,body='';const decoder=new TextDecoder();
  try{while(true){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>4096){void reader.cancel().catch(()=>{});return errorPage(413,'入力が長すぎます');}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}finally{reader.releaseLock();}
  const params=new URLSearchParams(body);if(params.getAll('query').length!==1||[...params.keys()].some(k=>k!=='query'))return errorPage(400,'入力が不正です');
  formText=params.get('query');if(formText.length>240)return errorPage(413,'入力が長すぎます');const intent=interpret(formText);
  analysis='<section aria-live="polite"><h2>検索条件の解釈</h2>'+ (intent.status==='ready'?'<p>条件を確認してから検索してください。元の入力は外部AIへ送信しません。</p><dl>'+Object.entries(intent.args).map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>').join('')+'</dl><p>対象国：日本と確認済みの公開イベント</p><a class="cta" href="/events/?'+esc(intentQuery(intent.args))+'">この条件で検索する</a>':'<p>条件を完全に解釈できませんでした。条件を勝手に緩和しません。</p><ul>'+intent.reasons.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>')+'</section>';
 }
 const content='<h1>'+title+'</h1><p>対応する条件をルールで抽出します。LLMは使用しません。未対応の条件があるときは通常検索・公式情報で確認してください。</p><form method="post" action="/events/ai/"><label for="query">探したいイベント</label><textarea id="query" name="query" rows="3" maxlength="240" required>'+esc(formText)+'</textarea><button type="submit">条件を確認する</button></form><p>例：来週大阪でGoの勉強会 ／ 交通費支援ありのカンファレンス</p>'+analysis+'<p><a href="/events/">通常検索へ戻る</a></p>';
 return html(page({title,description:'日本語の検索条件を確認する試験機能',content,index:false,invite:c.invite}),{index:false});
}

export async function scholarshipReportPage(request,env){
 const c=config(env,request);if(!c.enabled||env.SCHOLARSHIP_REPORT_ENABLED!=='true')return errorPage(404,'ページが見つかりません');
 if(new URL(request.url).search)return errorPage(400,'検索条件が不正です');
 try{
  const r=await catalog(env.EVENTS_DB).scholarshipReport();
  const items=[['掲載イベント総数',r.events],['学生支援あり',r.support_events],['支援なし（確認済み）',r.no_support_events],['学生支援未確認',r.unknown_events],['支援あり・個別制度未登録',r.aggregate_only_events],['登録済み個別制度数',r.programs],['交通費支援あり',r.travel],['宿泊費支援あり',r.lodging],['参加費支援あり',r.ticket],['専門学生が支援対象',r.vocational],['同一制度で交通費支援あり・専門学生対象',r.travel_vocational],['応募期限前の制度（受付中とは限らない）',r.future_deadline]];
  const title='技術イベント学生支援の掲載データ集計';
  const content='<h1>'+title+'</h1><p>集計時点：<time datetime="'+esc(r.as_of)+'">'+esc(r.as_of)+'</time></p><p>対象：日本開催と確認済みの承認済み掲載イベントのうち、終了時刻が過ぎておらず、中止・延期・終了扱いではないもの。国内全体の統計ではありません。制度数とイベント数は別の母数で、支援種別は重複します。未確認は支援なしを意味しません。</p>'+(r.events===0?'<p>現在、集計対象の掲載データはありません。</p>':'')+'<table><caption>公開カタログの集計（件）</caption><tbody>'+items.map(([k,v])=>'<tr><th scope="row">'+esc(k)+'</th><td>'+esc(v)+'</td></tr>').join('')+'</tbody></table><p><a href="/scholarships/">掲載済み学生支援を探す</a> ／ <a href="/guides/student-support/">支援制度の確認方法</a></p>'+discordCTA(c.invite);
  return html(page({title,description:'確認済み公開カタログにおける学生支援の集計。国内全体を網羅しません。',content,index:false,invite:c.invite}),{index:false});
 }catch{return errorPage(503,'集計を取得できません');}
}
