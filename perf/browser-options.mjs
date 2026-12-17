export function browserOptions(profile, measureGpu) {
  return {
    viewport: { width: profile.width, height: profile.height },
    reducedMotion: measureGpu ? 'no-preference' : 'reduce',
  };
}

export async function waitForMeasurement(page, measureGpu) {
  if (measureGpu) {
    // WebGPU may be unavailable; retain the fallback state in the report.
    await page
      .waitForFunction(
        () => document.querySelector('#hero-visual')?.dataset.renderer === 'webgpu',
        null,
        { timeout: 15000 },
      )
      .catch(() => {});
  } else await page.waitForTimeout(1000);
}
