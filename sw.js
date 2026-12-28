const CACHE = 'campbox-sales-os3-signed-fact-2026-11-03b-site-bonus-2026-11-18-contracting-2026-11-24-v5-20261211opening-paytemplate-20261215activityoutcomes-20261218debtlines-marketer-sidebar3-20261221debtworktabs-20261222personalsalaryowner-20261228rollbackplans-20261228sdklocal-20261228directionplans2-20261228plansscroll3-20261228xss1-20261228result1';
const SHELL = [
  './vendor-supabase-2-121-0.js',
  './vendor-exceljs-4-4-0.js',
  './vendor-jszip-3-10-1.js',
  './marketing-board.js?v=20261228directionplans2',
  './sales-v4.js?v=20261228result1', './sales-v4.css?v=20261209debt1', './sales-design-v5.css?v=20261215activityoutcomes',
  './sales-board.css?v=20261027reqa',
  './team-daily-cards.css?v=20261215requisites',
  './', './index.html', './manifest.webmanifest', './icon.svg',
  './sales-coach.js?v=20261103signedfact',
  './team-daily-cards.js?v=20261215requisites',
  './os3-report.js?v=20261103signedfact',
  './ui-v13.js?v=20261228result1',
  './salary-v1.js?v=20261222personalsalaryowner',
  './finance-ledger.js?v=20261209debt1',
  './sales-visual-charts.js?v=20261027qa2',
  './sales-report-v2.js?v=20261103signedfact',
  './refined-ui.js?v=20261027a',
  './product-v2.js?v=20261027os3',
  './ios-v3.js?v=20261215activityoutcomes',
  './ios-v4.js?v=20261027d',
  './os3-components.js?v=20261027qa2',
  './os3-charts.js?v=20261027qa2',
  './os3-ui.js?v=20261209design5',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Dedicated authenticated analytics is network-only, not a PWA shell.
  const scope = new URL(self.registration.scope).pathname;
  if (url.pathname === scope+'ai-reader' || url.pathname.startsWith(scope+'ai-reader/')) return;
  if (req.mode === 'navigate' && url.pathname !== scope && url.pathname !== scope+'index.html') return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(cache => cache.put('./index.html', copy));
        return res;
      }).catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(cached => cached || fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(cache => cache.put(req, copy));
      return res;
    }))
  );
});
