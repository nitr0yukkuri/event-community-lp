(() => {
  const configElement = document.currentScript;
  if (!configElement) return;

  const ga4Id = configElement.dataset.ga4Id ?? '';
  const cloudflareToken = configElement.dataset.cfToken ?? '';

  if (/^G-[A-Z0-9]+$/.test(ga4Id)) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () {
      window.dataLayer.push(arguments);
    };

    const gtagScript = document.createElement('script');
    gtagScript.async = true;
    gtagScript.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ga4Id);
    document.head.appendChild(gtagScript);

    window.gtag('js', new Date());
    const page = {
      page_location: window.location.origin + window.location.pathname,
    };
    if (document.referrer) {
      try {
        page.page_referrer = new URL(document.referrer).origin;
      } catch {
        // Ignore malformed referrers.
      }
    }
    window.gtag('config', ga4Id, page);

    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const link = target?.closest('a[href]');
      if (!link) return;

      let destination;
      try {
        destination = new URL(link.href, window.location.href);
      } catch {
        return;
      }

      const host = destination.hostname.toLowerCase();
      const isInvite =
        host === 'discord.gg' ||
        (host === 'discord.com' && destination.pathname.startsWith('/invite/'));
      const isOfficialEvent =
        link.dataset.analyticsEvent === 'official-event' &&
        destination.origin !== window.location.origin;
      const eventName = isInvite
        ? 'discord_invite_click'
        : isOfficialEvent
          ? 'official_event_click'
          : '';
      if (!eventName) return;

      window.gtag('event', eventName, {
        link_domain: host,
        page_location: window.location.origin + window.location.pathname,
      });
    });
  }

  if (/^[A-Za-z0-9_-]{1,128}$/.test(cloudflareToken)) {
    const beacon = document.createElement('script');
    beacon.type = 'module';
    beacon.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    beacon.setAttribute('data-cf-beacon', JSON.stringify({ token: cloudflareToken }));
    document.head.appendChild(beacon);
  }
})();
