import { analyticsMarkup } from './analytics.mjs';
function responseWithAnalyticsPolicy(response, { ga4, cloudflare }) {
  const policy = response.headers.get('Content-Security-Policy');
  if (!policy) return response;
  const directives = new Map(
    policy
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => {
        const [name, ...sources] = x.split(/\s+/);
        return [name, sources];
      }),
  );
  const add = (name, sources) => {
    const allowed = new Set(
      directives.get(name) ?? (name === 'script-src' || name === 'connect-src' ? ["'self'"] : []),
    );
    for (const source of sources) allowed.add(source);
    directives.set(name, [...allowed]);
  };
  if (ga4) {
    add('script-src', ['https://www.googletagmanager.com']);
    add('connect-src', [
      'https://www.google-analytics.com',
      'https://region1.google-analytics.com',
      'https://analytics.google.com',
    ]);
    add('img-src', ['https://www.google-analytics.com', 'https://region1.google-analytics.com']);
  }
  if (cloudflare) {
    add('script-src', ['https://static.cloudflareinsights.com']);
    add('connect-src', ['https://cloudflareinsights.com']);
  }
  const headers = new Headers(response.headers);
  headers.set(
    'Content-Security-Policy',
    [...directives].map(([name, sources]) => name + ' ' + sources.join(' ')).join('; '),
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
function injectAnalytics(response, env) {
  const ga4 = env.GA4_PRIVACY_ACK === 'true' && /^G-[A-Z0-9]+$/.test(env.GA4_MEASUREMENT_ID ?? '');
  const cloudflare = /^[A-Za-z0-9_-]{1,128}$/.test(env.CF_WEB_ANALYTICS_TOKEN ?? '');
  const markup = analyticsMarkup({
    ga4MeasurementId: env.GA4_MEASUREMENT_ID,
    ga4PrivacyAcknowledged: ga4,
    cloudflareAnalyticsToken: env.CF_WEB_ANALYTICS_TOKEN,
  });
  if (!markup || !(response.headers.get('content-type') ?? '').toLowerCase().includes('text/html'))
    return response;
  response = responseWithAnalyticsPolicy(response, { ga4, cloudflare });
  return new HTMLRewriter()
    .on('head', {
      element(head) {
        head.append(markup, { html: true });
      },
    })
    .transform(response);
}

// HEAD follows the existing Site contract: render as GET, but only return the
// unmodified response headers and no body. In particular, do not inject tags
// or relax the Content-Security-Policy for a HEAD request.
export const catalogReadRequest = (request) =>
  request.method === 'HEAD'
    ? new Request(request.url, { method: 'GET', headers: request.headers })
    : request;

export function finalizeCatalogResponse(request, response, env) {
  if (request.method === 'HEAD')
    return new Response(null, { status: response.status, headers: response.headers });
  return injectAnalytics(response, env);
}

// The compiled Pages routes deliberately use the same finalizer as the
// Site Worker. Only the dynamic HTML adapters use this factory; API and
// feed adapters retain their existing routing and response contracts.
export function pagesCatalogPage(render) {
  return async ({ request, env, params }) => {
    const response = await render(catalogReadRequest(request), env, params);
    return finalizeCatalogResponse(request, response, env);
  };
}
