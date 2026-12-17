import test from 'node:test';
import assert from 'node:assert/strict';
import { browserOptions, waitForMeasurement } from '../perf/browser-options.mjs';

test('GPU measurement enables motion and waits for the renderer; the default remains static', async () => {
  const profile = { width: 375, height: 812 };
  assert.equal(browserOptions(profile, true).reducedMotion, 'no-preference');
  assert.equal(browserOptions(profile, false).reducedMotion, 'reduce');
  let waited;
  const page = {
    waitForFunction: async (fn, arg, options) => {
      waited = { fn, arg, options };
    },
    waitForTimeout: async (ms) => {
      waited = ms;
    },
  };
  await waitForMeasurement(page, true);
  assert.equal(waited.options.timeout, 15000);
  await waitForMeasurement(page, false);
  assert.equal(waited, 1000);
  await waitForMeasurement(
    {
      waitForFunction: async () => {
        throw Error('GPU unavailable');
      },
    },
    true,
  );
});
