// The former staging name is also a destination of the deployed legacy Gateway.
// Preserve the existing worker, route, database, and Discord application until
// a separately reviewed candidate and operator-only ingress have been verified.
// Fail before reading environment variables or writing a config.
throw Error(
  'Publisher staging deployment is blocked: legacy Gateway ingress is not reconciled. See docs/publisher-cutover.md.',
);
