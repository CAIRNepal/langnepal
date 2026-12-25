/* LangNepal: analytics consent bar (D-023, D-024).
   The page head sets Consent Mode v2 defaults (all denied, or the stored choice) and then loads Google Tag Manager
   with Google's own snippet. Until the visitor accepts, Google tags run without analytics or ad storage: no
   analytics cookies are set. Accepting grants analytics_storage only (no ads on this site). The choice is kept in
   localStorage and can be changed with "Cookie settings" in the footer. The build adds all of this only when
   site.config.json sets gtm_id, and never in pull request previews. */
(() => {
  'use strict';
  const KEY = 'langnepal-consent'; // 'granted' | 'denied'
  window.dataLayer = window.dataLayer || [];
  const gtag = window.gtag || function () { window.dataLayer.push(arguments); };

  const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const store = (v) => { try { localStorage.setItem(KEY, v); } catch { /* private mode: ask again next visit */ } };

  function grant() { gtag('consent', 'update', { analytics_storage: 'granted' }); }
  // Withdrawn or refused: deny storage and remove Google Analytics cookies already set on this host.
  function revoke() {
    gtag('consent', 'update', { analytics_storage: 'denied' });
    for (const c of document.cookie.split(';')) {
      const name = c.split('=')[0].trim();
      if (/^(_ga|_gid|_gat)/.test(name)) document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax`;
    }
  }

  // GA4 drops the URL fragment, and the site routes by hash (#/catalog, #/record/…), so its own page_view fires only
  // on the first load. Each later view is sent here with the full URL. The events go to the Google tag that GTM
  // loads (gtag commands on the dataLayer), so the container needs no extra trigger. Consent Mode applies to them.
  window.addEventListener('hashchange', () => setTimeout(() => {
    gtag('event', 'page_view', { page_location: location.href, page_path: location.pathname + location.hash, page_title: document.title });
  }, 50)); // after the view sets its title

  // What people use: figure exports, citations and data downloads, as GA4 events.
  document.addEventListener('click', (e) => {
    const exp = e.target.closest('[data-export]');
    const cite = e.target.closest('[data-cite]');
    const file = e.target.closest('a[href^="data/"], a[href*="/releases/"]');
    if (exp) {
      const [figure, format] = exp.dataset.export.split(':');
      gtag('event', 'figure_export', { figure, format: format || figure });
    } else if (cite) gtag('event', 'figure_cite', { figure: cite.dataset.cite });
    else if (file) gtag('event', 'data_download', { file_path: file.getAttribute('href') });
  });

  // ---------- consent bar ----------
  function bar() {
    if (document.getElementById('consentBar')) return;
    const el = document.createElement('div');
    el.id = 'consentBar';
    el.className = 'consent-bar';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Analytics consent');
    el.innerHTML = `<p>May we count your visit? We use Google Analytics (through Google Tag Manager) to see how many people visit and which data and figures they use. With your permission it sets analytics cookies; without it, no analytics cookies are set. No ads.</p>
      <div class="consent-actions"><button type="button" data-consent="denied">Reject</button><button type="button" data-consent="granted">Accept</button></div>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-consent]');
      if (!b) return;
      const choice = b.dataset.consent;
      store(choice);
      if (choice === 'granted') grant(); else revoke();
      el.remove();
    });
    document.body.appendChild(el);
    el.querySelector('[data-consent="granted"]').focus({ preventScroll: true });
  }
  window.LangNepalConsent = { open: bar };
  document.addEventListener('click', (e) => { if (e.target.closest('[data-consent-settings]')) { e.preventDefault(); bar(); } });

  const start = () => {
    if (!stored()) bar();
    document.querySelectorAll('[data-consent-settings]').forEach((x) => { x.hidden = false; });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
