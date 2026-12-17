import { chromium } from '@playwright/test';
import { browserOptions, waitForMeasurement } from './browser-options.mjs';
const browser = await chromium.launch({ headless: true });
const measureGpu = process.env.PERF_GPU === '1';
try {
  for (const profile of [
    { name: 'desktop', width: 1366, height: 768 },
    { name: 'mobile', width: 375, height: 812 },
  ]) {
    const context = await browser.newContext(browserOptions(profile, measureGpu));
    const page = await context.newPage();
    await page.addInitScript(() => {
      const values = { lcp: null, cls: 0 };
      window.__lab = values;
      for (const [type, fn] of [
        ['largest-contentful-paint', (e) => (values.lcp = e.startTime)],
        [
          'layout-shift',
          (e) => {
            if (!e.hadRecentInput) values.cls += e.value;
          },
        ],
      ]) {
        try {
          new PerformanceObserver((list) => list.getEntries().forEach(fn)).observe({
            type,
            buffered: true,
          });
        } catch {}
      }
    });
    const response = await page.goto('http://127.0.0.1:4321/', { waitUntil: 'load' });
    if (response?.status() !== 200) throw Error('Homepage unavailable');
    await page.locator('h1').waitFor();
    await waitForMeasurement(page, measureGpu);
    const result = await page.evaluate(() => ({
      lcp_candidate_ms: window.__lab.lcp,
      cls_sum: window.__lab.cls,
      inp_ms: null,
      transfer_bytes: performance
        .getEntriesByType('navigation')
        .concat(performance.getEntriesByType('resource'))
        .reduce((a, e) => a + (e.transferSize || 0), 0),
      gpu_ready_ms: performance.getEntriesByName('event-lp:gpu-ready').at(-1)?.duration ?? null,
      renderer: document.querySelector('#hero-visual')?.dataset.renderer,
    }));
    console.log(
      JSON.stringify({
        kind: 'local-browser-lab',
        profile: profile.name,
        gpu_mode: measureGpu ? 'requested' : 'disabled',
        ...result,
      }),
    );
    await context.close();
  }
} finally {
  await browser.close();
}
