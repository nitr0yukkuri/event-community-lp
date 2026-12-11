const target=document.querySelector('#latest-events'),status=document.querySelector('#latest-status');
const categories:Record<string,string>={conference:'カンファレンス',hackathon:'ハッカソン',meetup:'勉強会・LT',other:'その他'};
if(target&&status){
 const load=async()=>{try{
  const r=await fetch('/api/events/summary',{signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('unavailable');const data=await r.json();if(!Array.isArray(data.latest))throw Error('invalid');
  const nodes:HTMLElement[]=[];
  for(const e of data.latest.slice(0,6)){
   if(!e||typeof e.name!=='string'||typeof e.slug!=='string'||!/^event-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(e.slug))continue;
   const row=document.createElement('a');row.className='event-row';row.href='/events/'+e.slug+'/';
   const date=document.createElement('div');date.className='event-date';const day=document.createElement('strong');const match=typeof e.start==='string'?/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(e.start):null;date.textContent=match?match[1]+'年 '+Number(match[2])+'月':'';day.textContent=match?String(Number(match[3])):'—';date.append(day);if(match)date.append(document.createTextNode(match[4]));
   const body=document.createElement('div'),name=document.createElement('div'),meta=document.createElement('div'),arrow=document.createElement('span');name.className='event-name';name.textContent=e.name;meta.className='event-meta';const formats:Record<string,string>={online:'オンライン',offline:'現地開催',hybrid:'ハイブリッド'};const registrations:Record<string,string>={open:'募集あり（公式確認時点）',closed:'募集終了・受付対象外',unknown:'募集状況未確認'};meta.textContent=[categories[e.category],formats[e.format]??'開催形式未確認',e.location,e.fee_kind==='free'?'無料':e.fee_kind==='paid'?'有料':'参加費未確認',e.support==='yes'?'学生支援あり':null,registrations[e.registration_state]??'募集状況未確認',e.event_recheck_required||e.scholarship_recheck_required?'公式情報を再確認':null].filter(Boolean).join(' · ');body.append(name,meta);arrow.className='event-arrow';arrow.textContent='↗';arrow.setAttribute('aria-hidden','true');row.append(date,body,arrow);nodes.push(row);
  }
  target.replaceChildren(...nodes);status.textContent=nodes.length?'':'公開済みの共有イベントはまだありません。';
 }catch{status.textContent='イベントを取得できませんでした。一覧から確認してください。';}};
 void load();
}
