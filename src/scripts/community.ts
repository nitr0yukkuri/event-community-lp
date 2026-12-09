const visual = document.querySelector<HTMLElement>('#visual')!;
const canvas = document.querySelector<HTMLCanvasElement>('#particles')!;
const countNode = document.querySelector<HTMLElement>('#member-count')!;
const countLabel = document.querySelector<HTMLElement>('#count-label')!;
const rendererLabel = document.querySelector<HTMLElement>('#renderer-label')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let count = 160;
let worker: Worker | undefined;
let observer: ResizeObserver | undefined;
let startup: ReturnType<typeof setTimeout> | undefined;
let visible = !('IntersectionObserver' in window);
let loaded = document.readyState === 'complete';
let attempted = false;
let disposed = false;
let deferred: number | undefined;
function stop() {
  clearTimeout(startup); observer?.disconnect(); worker?.terminate(); worker = undefined;
  visual.dataset.renderer = 'static'; rendererLabel.textContent = 'STATIC / FALLBACK';
}
function size() {
  const rect = visual.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  return {width: Math.max(1, Math.min(1920, Math.round(rect.width*dpr))), height: Math.max(1, Math.min(1920, Math.round(rect.height*dpr)))};
}
function pause() { worker?.postMessage({type:'pause', paused: document.hidden || reduced.matches || !visible}); }
function maybeStart() {
  if (!loaded || !visible || document.hidden || reduced.matches || disposed || attempted || deferred !== undefined) return;
  // Give static content and the join CTA the first opportunity to paint.
  deferred = window.setTimeout(() => {
    deferred = undefined;
    if (!visible || document.hidden || reduced.matches || disposed || attempted) return;
    startRenderer();
  }, 150);
}
function startRenderer() {
  attempted = true;
  if (!('Worker' in window) || !('transferControlToOffscreen' in canvas)) return;
  try {
    const w = new Worker('/graphics-worker.mjs', {type:'module'}); worker = w;
    w.onmessage = ({data}) => {
      if (data.type === 'ready') { clearTimeout(startup); visual.dataset.renderer = 'webgpu'; rendererLabel.textContent = 'RUST / WGPU / WEBGPU'; pause(); }
      if (data.type === 'error') stop();
    };
    w.onerror = stop;
    const offscreen = canvas.transferControlToOffscreen();
    w.postMessage({type:'init',canvas:offscreen,count,...size()}, [offscreen]);
    startup = setTimeout(stop, 12000);
    if ('ResizeObserver' in window) { observer = new ResizeObserver(() => w.postMessage({type:'resize',...size()})); observer.observe(visual); }
  } catch { stop(); }
}
const intersection = 'IntersectionObserver' in window ? new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;pause();maybeStart();}) : undefined;
intersection?.observe(visual);
if (!loaded) window.addEventListener('load',()=>{loaded=true;maybeStart();},{once:true});
maybeStart();
reduced.addEventListener('change', () => { if(reduced.matches) stop(); else maybeStart(); });
document.addEventListener('visibilitychange',()=>{pause();maybeStart();});
window.addEventListener('pagehide',()=>{disposed=true;clearTimeout(deferred);stop();intersection?.disconnect();},{once:true});
async function refreshCount() {
  try {
    const response=await fetch('/api/members',{signal:AbortSignal.timeout(4000)});
    if(!response.ok)return;
    const data=await response.json();
    if(!Number.isSafeInteger(data.count)||data.count<0||typeof data.updatedAt!=='string'||!Number.isFinite(Date.parse(data.updatedAt)))return;
    count=data.count; countNode.textContent=String(count);
    countLabel.textContent=(data.stale?'最終取得：':'概算・取得：')+new Date(data.updatedAt).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'});
    worker?.postMessage({type:'count',count});
  } catch { /* retain explicitly dated snapshot */ }
}
void refreshCount();
