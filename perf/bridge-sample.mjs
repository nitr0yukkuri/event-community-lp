// One observation cohort for all three local bridge trends. A timeout or
// partial/invalid diagnostic response counts as missing, never as a fast sample.
const nonnegative = (headers, name) => {
  const raw = headers?.[name];
  if (typeof raw !== 'string' || raw.trim() === '') return NaN;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : NaN;
};

export function bridgeSample(headers) {
  const processingMs = nonnegative(headers, 'X-Perf-Bridge-Processing-Ms');
  const bodyReadMs = nonnegative(headers, 'X-Perf-Bridge-Body-Read-Ms');
  const responseBytes = nonnegative(headers, 'X-Perf-Response-Bytes');
  if (
    !Number.isFinite(processingMs) ||
    !Number.isFinite(bodyReadMs) ||
    processingMs < bodyReadMs ||
    !Number.isSafeInteger(responseBytes)
  )
    return null;
  return { processingMs, bodyReadMs, responseBytes };
}
