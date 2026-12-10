const target=document.querySelector('#latest-events'),status=document.querySelector('#latest-status');
const categories:Record<string,string>={conference:'カンファレンス',hackathon:'ハッカソン',meetup:'勉強会・LT',other:'その他'};
if(target&&status){
 const load=async()=>{try{
  const r=await fetch('/api/events/summary',{signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('unavailable');const data=await r.json();if(!Array.isArray(data.latest))throw Error('invalid');
  const nodes:HTMLElement[]=[];
  for(const e of data.latest.slice(0,6)){
   if(!e||typeof e.name!=='string'||typeof e.slug!=='string'||!/^event-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(e.slug))continue;
   const row=document.createElement('a');row.className='event-row';row.href='/events/'+e.slug+'/';
   const date=document.createElement('div');date.className='event-date';const day=document.createElement('strong');const match=typeof e.start==='string'?/^(\d{4})-(\d{2})-(\d{2})T/.exec(e.start):null;date.textContent=match?Number(match[2])+'月':'';day.textContent=match?String(Number(match[3])):'—';date.append(day);
   const body=document.createElement('div'),name=document.createElement('div'),meta=document.createElement('div'),arrow=document.createElement('span');name.className='event-name';name.textContent=e.name;meta.className='event-meta';meta.textContent=[categories[e.category],e.location??(e.format==='online'?'オンライン':null),e.support==='yes'?'学生支援あり':null,e.event_recheck_required||e.scholarship_recheck_required?'公式情報を再確認':null].filter(Boolean).join(' · ');body.append(name,meta);arrow.className='event-arrow';arrow.textContent='↗';arrow.setAttribute('aria-hidden','true');row.append(date,body,arrow);nodes.push(row);
  }
  target.replaceChildren(...nodes);status.textContent=nodes.length?'':'公開済みの共有イベントはまだありません。';
 }catch{status.textContent='イベントを取得できませんでした。一覧から確認してください。';}};
 void load();
}
