/* LangNepal: analytics consent (D-023).
   Google Tag Manager loads only after the visitor accepts. Until then nothing is requested from Google and no
   analytics cookie is set. Consent Mode v2 defaults are all "denied"; accepting grants analytics_storage only
   (no ads on this site). The choice is kept in localStorage and can be changed with the footer's "Cookie settings".
   The build adds this script only when site.config.json sets gtm_id, and never in pull request previews. */
(() => {
  'use strict';
  const ID = window.LANGNEPAL_GTM;
  const KEY = 'langnepal-consent'; // 'granted' | 'denied'
  if (!ID || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = window.gtag || gtag;
  gtag('consent', 'default', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });

  const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const store = (v) => { try { localStorage.setItem(KEY, v); } catch { /* private mode: ask again next visit */ } };

  let loaded = false;
  function loadGtm() {
    if (loaded) return;
    loaded = true;
    gtag('consent', 'update', { analytics_storage: 'granted' });
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' }); // fires GTM's Page View / Initialization triggers
    const s = document.createElement('script');
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(ID)}`;
    document.head.appendChild(s);
    pageView();
  }
  // Withdrawn consent: deny storage and remove Google Analytics cookies already set on this host.
  function revoke() {
    gtag('consent', 'update', { analytics_storage: 'denied' });
    for (const c of document.cookie.split(';')) {
      const name = c.split('=')[0].trim();
      if (/^(_ga|_gid|_gat)/.test(name)) document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax`;
    }
  }

  // The site routes by URL hash, so each view is reported as a virtual page view (GTM trigger: lnp_page_view).
  function pageView() {
    if (!loaded) return;
    window.dataLayer.push({ event: 'lnp_page_view', page_path: location.pathname + location.hash, page_location: location.href, page_title: document.title });
  }
  window.addEventListener('hashchange', () => setTimeout(pageView, 50)); // after the view sets its title

  // What people use: figure exports, citations and data downloads (GTM trigger: lnp_action).
  document.addEventListener('click', (e) => {
    if (!loaded) return;
    const exp = e.target.closest('[data-export]');
    const cite = e.target.closest('[data-cite]');
    const file = e.target.closest('a[href^="data/"], a[href*="/releases/"]');
    const action = exp ? ['figure_export', exp.dataset.export] : cite ? ['figure_cite', cite.dataset.cite] : file ? ['data_download', file.getAttribute('href')] : null;
    if (action) window.dataLayer.push({ event: 'lnp_action', lnp_action: action[0], lnp_target: action[1] });
  });

  // ---------- consent bar ----------
  function bar() {
    if (document.getElementById('consentBar')) return;
    const el = document.createElement('div');
    el.id = 'consentBar';
    el.className = 'consent-bar';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Analytics consent');
    el.innerHTML = `<p>May we count your visit? With your permission we use Google Analytics (through Google Tag Manager) to see how many people visit and which data and figures they use. It sets cookies on this site. No ads, and nothing is loaded from Google unless you accept.</p>
      <div class="consent-actions"><button type="button" data-consent="denied">Reject</button><button type="button" data-consent="granted">Accept</button></div>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-consent]');
      if (!b) return;
      const choice = b.dataset.consent;
      store(choice);
      if (choice === 'granted') loadGtm(); else revoke();
      el.remove();
    });
    document.body.appendChild(el);
    el.querySelector('[data-consent="granted"]').focus({ preventScroll: true });
  }
  window.LangNepalConsent = { open: bar };
  document.addEventListener('click', (e) => { if (e.target.closest('[data-consent-settings]')) { e.preventDefault(); bar(); } });

  if (stored() === 'granted') loadGtm();
  const start = () => { if (!stored()) bar(); document.querySelectorAll('[data-consent-settings]').forEach((x) => { x.hidden = false; }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
