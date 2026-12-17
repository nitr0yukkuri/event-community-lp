const visual = document.querySelector<HTMLElement>('#hero-visual');
let canvas = document.querySelector<HTMLCanvasElement>('#hero-particles');

if (visual && canvas) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  let worker: Worker | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let startup: number | undefined;
  let deferred: number | undefined;
  let transferred = false;
  let failed = false;
  let rendererStartedAt = 0;
  let disposed = false;
  let visible = !('IntersectionObserver' in window);
  let loaded = document.readyState === 'complete';

  function stop(permanent = false) {
    failed ||= permanent;
    clearTimeout(startup);
    clearTimeout(deferred);
    deferred = undefined;
    resizeObserver?.disconnect();
    resizeObserver = undefined;
    worker?.terminate();
    worker = undefined;
    if (transferred && canvas) {
      const replacement = canvas.cloneNode(false) as HTMLCanvasElement;
      canvas.replaceWith(replacement);
      canvas = replacement;
      transferred = false;
    }
    visual!.dataset.renderer = 'static';
  }

  function size() {
    const rect = visual!.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 1.5);
    return {
      width: Math.max(1, Math.min(1920, Math.round(rect.width * scale))),
      height: Math.max(1, Math.min(1920, Math.round(rect.height * scale))),
    };
  }

  function pause() {
    if (worker && (document.hidden || !visible) && visual!.dataset.renderer === 'starting') {
      stop();
      return;
    }
    worker?.postMessage({ type: 'pause', paused: document.hidden || !visible || motion.matches });
  }

  function start() {
    if (!canvas || !('Worker' in window) || !('transferControlToOffscreen' in canvas)) return;
    try {
      const current = new Worker('/graphics-worker.mjs', { type: 'module' });
      rendererStartedAt = performance.now();
      worker = current;
      visual!.dataset.renderer = 'starting';
      current.onmessage = ({ data }) => {
        if (worker !== current) return;
        if (data.type === 'ready') {
          performance.measure('event-lp:gpu-ready', {
            start: rendererStartedAt,
            end: performance.now(),
          });
          clearTimeout(startup);
          visual!.dataset.renderer = 'webgpu';
          pause();
        } else if (data.type === 'error') {
          stop(true);
        }
      };
      current.onerror = () => {
        if (worker === current) stop(true);
      };
      current.onmessageerror = () => {
        if (worker === current) stop(true);
      };
      const offscreen = canvas.transferControlToOffscreen();
      transferred = true;
      current.postMessage({ type: 'init', canvas: offscreen, count: 176, ...size() }, [offscreen]);
      startup = window.setTimeout(() => {
        if (worker === current) stop(true);
      }, 12000);
      if ('ResizeObserver' in window) {
        resizeObserver = new ResizeObserver(() => {
          if (worker === current) current.postMessage({ type: 'resize', ...size() });
        });
        resizeObserver.observe(visual!);
      }
    } catch {
      stop(true);
    }
  }

  function maybeStart() {
    if (
      !loaded ||
      !visible ||
      document.hidden ||
      motion.matches ||
      connection?.saveData ||
      disposed ||
      failed ||
      worker ||
      deferred !== undefined
    )
      return;
    deferred = window.setTimeout(() => {
      deferred = undefined;
      if (
        loaded &&
        visible &&
        !document.hidden &&
        !motion.matches &&
        !connection?.saveData &&
        !disposed &&
        !failed &&
        !worker
      )
        start();
    }, 200);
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
  motion.addEventListener('change', () => {
    if (motion.matches) stop();
    else maybeStart();
  });
  document.addEventListener('visibilitychange', () => {
    pause();
    maybeStart();
  });
  window.addEventListener('resize', () => {
    if (worker && !resizeObserver) worker.postMessage({ type: 'resize', ...size() });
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
    }
  });
}
