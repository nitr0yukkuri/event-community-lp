const measurementPattern = /^G-[A-Z0-9]+$/;
const cloudflareTokenPattern = /^[A-Za-z0-9_-]{1,128}$/;
const verificationPattern = /^[A-Za-z0-9+/=_-]{1,256}$/;

function escapeAttribute(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function analyticsMarkup({
  ga4MeasurementId,
  ga4PrivacyAcknowledged = false,
  cloudflareAnalyticsToken,
  googleVerificationToken,
  includeSearchConsoleVerification = false,
} = {}) {
  const ga4 =
    ga4PrivacyAcknowledged === true && measurementPattern.test(ga4MeasurementId ?? '')
      ? ga4MeasurementId
      : '';
  const cloudflare = cloudflareTokenPattern.test(cloudflareAnalyticsToken ?? '')
    ? cloudflareAnalyticsToken
    : '';
  const verification =
    includeSearchConsoleVerification && verificationPattern.test(googleVerificationToken ?? '')
      ? '<meta name="google-site-verification" content="' +
        escapeAttribute(googleVerificationToken) +
        '">'
      : '';

  if (!ga4 && !cloudflare) return verification;

  const attributes = [
    ga4 ? ' data-ga4-id="' + escapeAttribute(ga4) + '"' : '',
    cloudflare ? ' data-cf-token="' + escapeAttribute(cloudflare) + '"' : '',
  ].join('');

  return verification + '<script defer src="/site-analytics.js"' + attributes + '></script>';
}
