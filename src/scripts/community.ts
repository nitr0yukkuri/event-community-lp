const visual = document.querySelector<HTMLElement>('#visual')!;
let canvas = document.querySelector<HTMLCanvasElement>('#particles')!;
const countNode = document.querySelector<HTMLElement>('#member-count')!;
const countLabel = document.querySelector<HTMLElement>('#count-label')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let count = Number(countNode.textContent) || 0;
let worker: Worker | undefined;
let observer: ResizeObserver | undefined;
let startup: ReturnType<typeof setTimeout> | undefined;
let visible = !('IntersectionObserver' in window);
let loaded = document.readyState === 'complete';
let failed = false;
let disposed = false;
let transferred = false;
let deferred: number | undefined;
function stop(permanent = false) {
  failed ||= permanent;
  clearTimeout(startup);
  clearTimeout(deferred);
  deferred = undefined;
  observer?.disconnect();
  observer = undefined;
  worker?.terminate();
  worker = undefined;
  if (transferred) {
    const replacement = canvas.cloneNode(false) as HTMLCanvasElement;
    canvas.replaceWith(replacement);
    canvas = replacement;
    transferred = false;
  }
  visual.dataset.renderer = 'static';
}
function size() {
  const rect = visual.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  return {
    width: Math.max(1, Math.min(1920, Math.round(rect.width * dpr))),
    height: Math.max(1, Math.min(1920, Math.round(rect.height * dpr))),
  };
}
function pause() {
  if (worker && (document.hidden || !visible) && visual.dataset.renderer === 'starting') {
    stop();
    return;
  }
  worker?.postMessage({ type: 'pause', paused: document.hidden || reduced.matches || !visible });
}
function maybeStart() {
  if (
    !loaded ||
    !visible ||
    document.hidden ||
    reduced.matches ||
    disposed ||
    failed ||
    worker ||
    deferred !== undefined
  )
    return;
  deferred = window.setTimeout(() => {
    deferred = undefined;
    if (!visible || document.hidden || reduced.matches || disposed || failed || worker) return;
    startRenderer();
  }, 150);
}
function startRenderer() {
  if (!('Worker' in window) || !('transferControlToOffscreen' in canvas)) {
    failed = true;
    return;
  }
  try {
    const w = new Worker('/graphics-worker.mjs', { type: 'module' });
    worker = w;
    visual.dataset.renderer = 'starting';
    w.onmessage = ({ data }) => {
      if (worker !== w) return;
      if (data.type === 'ready') {
        clearTimeout(startup);
        visual.dataset.renderer = 'webgpu';
        pause();
      }
      if (data.type === 'error') stop(true);
    };
    w.onerror = () => {
      if (worker === w) stop(true);
    };
    w.onmessageerror = () => {
      if (worker === w) stop(true);
    };
    const offscreen = canvas.transferControlToOffscreen();
    transferred = true;
    w.postMessage({ type: 'init', canvas: offscreen, count, ...size() }, [offscreen]);
    startup = setTimeout(() => {
      if (worker === w) stop(true);
    }, 12000);
    if ('ResizeObserver' in window) {
      observer = new ResizeObserver(() => {
        if (worker === w) w.postMessage({ type: 'resize', ...size() });
      });
      observer.observe(visual);
    }
  } catch {
    stop(true);
  }
}
const intersection =
  'IntersectionObserver' in window
    ? new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        pause();
        maybeStart();
      })
    : undefined;
intersection?.observe(visual);
if (!loaded)
  window.addEventListener(
    'load',
    () => {
      loaded = true;
      maybeStart();
    },
    { once: true },
  );
maybeStart();
reduced.addEventListener('change', () => {
  if (reduced.matches) stop();
  else maybeStart();
});
document.addEventListener('visibilitychange', () => {
  pause();
  maybeStart();
});
window.addEventListener('pagehide', () => {
  disposed = true;
  stop();
  intersection?.disconnect();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    disposed = false;
    visible = !intersection;
    intersection?.observe(visual);
    maybeStart();
    void refreshCount();
  }
});
async function refreshCount() {
  try {
    const response = await fetch('/api/members', { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return;
    const data = await response.json();
    if (
      !Number.isSafeInteger(data.count) ||
      data.count < 0 ||
      data.count > 100000000 ||
      typeof data.updatedAt !== 'string' ||
      !Number.isFinite(Date.parse(data.updatedAt)) ||
      Date.parse(data.updatedAt) > Date.now() + 60000
    )
      return;
    count = data.count;
    countNode.textContent = String(count);
    countLabel.textContent =
      (data.stale ? '最終取得：' : '概算・取得：') +
      new Date(data.updatedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
    worker?.postMessage({ type: 'count', count });
  } catch {
    /* retain explicitly dated snapshot */
  }
}
void refreshCount();
