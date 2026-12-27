(() => {
  const nav = document.querySelector('.mobile-tabbar');
  if (!nav) return;

  const syncCurrentTab = () => {
    const onEventsSection = location.pathname === '/' && location.hash === '#events';
    const activeTab = onEventsSection ? 'events' : nav.dataset.currentTab;

    nav.querySelectorAll('[data-tab]').forEach((link) => {
      if (link.dataset.tab === activeTab)
        link.setAttribute('aria-current', onEventsSection ? 'location' : 'page');
      else link.removeAttribute('aria-current');
    });
  };

  syncCurrentTab();
  addEventListener('hashchange', syncCurrentTab);
})();
