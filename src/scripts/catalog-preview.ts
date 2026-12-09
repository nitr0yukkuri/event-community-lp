// The catalog link and category links remain available without JavaScript.
const target=document.querySelector('#latest-events');
const status=document.querySelector('#latest-status');
if(target&&status){
 const load=async()=>{try{
  const r=await fetch('/api/events/summary',{signal:AbortSignal.timeout(5000)});
  if(!r.ok)throw Error('unavailable');
  const data=await r.json();
  if(!Array.isArray(data.latest)||!data.counts)throw Error('invalid');
  for(const el of document.querySelectorAll<HTMLElement>('[data-count]')){
   const n=data.counts[el.dataset.count??''];if(Number.isSafeInteger(n)&&n>=0)el.textContent=n+'件（開催予定）';
  }
  const nodes:HTMLElement[]=[];
  for(const e of data.latest.slice(0,4)){
   if(!e||typeof e.name!=='string'||typeof e.slug!=='string'||!/^event-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(e.slug))continue;
   const card=document.createElement('article'),title=document.createElement('h3'),link=document.createElement('a'),info=document.createElement('p');
   link.href='/events/'+e.slug+'/';link.textContent=e.name+' ↗';title.append(link);
   info.textContent=[e.start,e.location].filter(x=>typeof x==='string').join(' / ');card.append(title,info);nodes.push(card);
  }
  target.replaceChildren(...nodes);status.textContent=nodes.length?'承認済みの新着イベント':'公開イベントはまだありません。';
 }catch{status.textContent='新着情報を取得できません。イベント一覧から確認してください。';}};
 if(document.readyState==='complete')void load();else window.addEventListener('load',()=>void load(),{once:true});
}
