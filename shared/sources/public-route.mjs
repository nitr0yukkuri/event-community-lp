// Validate a parsed URL's path without decoding or rewriting the destination.
// A positive result is not proof of publication rights or of arbitrary upstream
// router semantics. Keep the literal path for identity and source-policy matching.
export function hasPublicSourceRoute(url) {
  try {
    const segments = url.pathname.split('/').map(decodeURIComponent);
    return (
      !/%2f|%5c|%2e/i.test(url.pathname) &&
      !segments.some(
        (segment) =>
          /[\\/;=?#%\p{Cc}]/u.test(segment) ||
          /^(?:private|invite|secret|token|auth|authorization|share[-_]token|access[-_]token|api[-_]key|session|credential|credentials|password|signature|signed|login)$/i.test(
            segment,
          ),
      )
    );
  } catch {
    return false;
  }
}
