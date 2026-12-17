// Response headers shared by every machine-facing (JSON / non-page) endpoint.
// Never cacheable, never indexed, no MIME sniffing. Frozen so no handler can mutate a shared copy.
export const NO_STORE_NOINDEX = Object.freeze({
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
});
