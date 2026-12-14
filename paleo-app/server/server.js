import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import routes from './routes/index.js';
import { UPLOADS_DIR, LEGACY_UPLOADS_DIR } from './controllers/uploadController.js';
import { injectSocialMeta } from './lib/socialMeta.js';
import { startClickDigestScheduler } from './services/clickDigest.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === 'production';

// ── Config guard: JWT secret is mandatory ────────────────────
// Without JWT_SECRET, signing tokens fails (and so does every login).
// Fail early and clearly in production rather than crashing obscurely on
// the first login attempt.
if (!process.env.JWT_SECRET) {
  if (isProd) {
    console.error('❌ JWT_SECRET is not set. Refusing to start in production.');
    process.exit(1);
  } else {
    console.warn('⚠️  JWT_SECRET is not set: logins will fail. Set it in your .env.');
  }
}

// ── SEO: Open Graph tags rendered on the server ──────────────
// The logic (resolving cartel / subsite / main site + rewriting the tags)
// lives in lib/socialMeta.js — see injectSocialMeta below.

const app  = express();
const PORT = process.env.PORT || 3001;

// ── Trust proxy ──────────────────────────────────────────────
// The hosting platform puts a reverse proxy in front of Node. Without this
// setting, req.ip is the loopback address and X-Forwarded-For can be forged.
// The number of hops is configurable with TRUST_PROXY (default "1" = a single
// known proxy in front of Node).
app.set('trust proxy', process.env.TRUST_PROXY ?? 1);

// ── HTTP → HTTPS redirect (production only) ──────────────────
// The proxy forwards the client's real protocol in X-Forwarded-Proto.
// Redirect before any other middleware so no CPU is wasted on requests that
// will be redirected anyway. In dev (NODE_ENV ≠ production) there is no
// redirect: the header may be missing.
app.use((req, res, next) => {
  if (isProd && req.headers['x-forwarded-proto'] === 'http') {
    return res.redirect(301, `https://${req.headers.host}${req.url}`);
  }
  next();
});

// ── Middleware ───────────────────────────────────────────────
app.use(express.json({ limit: '10mb' }));

// ── Security headers (every response) ───────────────────────
// "Standard" hardening without a strict global CSP, so the 3D view
// (three.js), Leaflet maps and embeds (YouTube, Calaméo, Sketchfab) keep
// working. SVGs are neutralised further down, on /api/images.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '0'); // legacy filter disabled (modern best practice)
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), browsing-topics=()');
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// ── CORS ─────────────────────────────────────────────────────
// ALLOWED_ORIGIN: allowed origins, comma-separated. In production with no
// value, NO CORS header is sent (the app and the API are same-origin, nothing
// to allow cross-origin). In dev, "*" is allowed for the Vite proxy.
const corsOrigins = (process.env.ALLOWED_ORIGIN || (isProd ? '' : '*'))
  .split(',').map(s => s.trim()).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (corsOrigins.includes('*')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (origin && corsOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ── Old WordPress URLs (decommissioned multisite): redirects + SEO ─────────
// The paleo-energetique.org WordPress (apex + subdomains) is retired. What
// matters (communication + SEO) gets a 301, everything else a 410 (Gone): the
// abandoned subdomain + the spam pages injected by the WordPress hack.
// Based on req.hostname (reliable through trust proxy). Inert on other hosts.
const LEGACY_HOST_301 = {
  // aero.paleo-energetique.org: NOT here — it is a dedicated host that SERVES
  // the paleo-aerospace subsite (see HOST_TO_SUBSITE_SLUG), not a redirect.
  'cyclo.paleo-energetique.org': 'https://paleo-pedia.org',
  'paleo-pedia.com':             'https://paleo-pedia.org',
  'www.paleo-pedia.com':         'https://paleo-pedia.org',
};
// WordPress "character" pages, encoded in the "globe" QR codes of the printed
// signs (the "cube" QR targets /ARVR_musee/<name>/, served further down from
// ARVR_DIR). Key = lowercase path without trailing slash; value = detail page
// of the matching cartel.
const LEGACY_PATH_301 = {
  '/en/holy-mouchot-life':   '/cartel/c66b0845-cf53-41c5-8ea2-34e47556557a', // Mouchot's solar concentrator
  '/en/holy-kordesch-life':  '/cartel/1771927454026',                        // Rechargeable alkaline batteries
  '/en/holy-telkes-life':    '/cartel/1771861824327',                        // Maria Telkes
  '/en/holy-maccready-life': '/cartel/6cfafcd5-ad6d-4c8f-baf0-9ce8229afd9c', // Pedal-powered aircraft
};
const LEGACY_HOST_410 = new Set(['stockage.paleo-energetique.org']);
// Spam injected through the hacked WordPress: slug ending in "-k-<digits>".
const SPAM_PATH = /-k-\d+\/?$/;
app.use((req, res, next) => {
  const dest = LEGACY_HOST_301[req.hostname];
  if (dest) return res.redirect(301, dest);
  const pathDest = LEGACY_PATH_301[req.path.replace(/\/+$/, '').toLowerCase()];
  if (pathDest) return res.redirect(301, pathDest);
  if (LEGACY_HOST_410.has(req.hostname) || SPAM_PATH.test(req.path)) {
    return res.status(410).type('text/plain').send('410 Gone');
  }
  next();
});

// ── AR scenes & audio stories of the signs (/ARVR_musee) ─────
// The "cube" QR codes on the printed signs target /ARVR_musee/<scene>/ and
// /ARVR_musee/audio/<name>/ (frozen URLs). The PAGES are rendered by the React
// app (src/pages/ArvrMusee.jsx, through the SPA fallback); only the heavy
// FILES (.glb, .usdz, .mp3 ≈ 180 MB) recovered from the old WordPress are
// served here, stored outside the Git tree like the uploads.
// - .usdz: Express 4 would serve it as application/octet-stream, which can
//   stop Quick Look (iPhone AR) from opening → forced type.
// - Old static pages (index.html / index.php) → 301 to the app page.
// - The folder is read on every request: copying files needs no restart;
//   missing folder → files 404, pages are still served.
const ARVR_DIR = process.env.ARVR_DIR || '/srv/customer/ARVR_musee';
const ARVR_FILE = /\.(glb|usdz|mp3)$/i;
const arvrStatic = express.static(ARVR_DIR, {
  index: false,
  setHeaders: (res, filePath) => {
    if (filePath.toLowerCase().endsWith('.usdz')) res.setHeader('Content-Type', 'model/vnd.usdz+zip');
  },
});
app.use('/ARVR_musee', (req, res, next) => {
  if (/\/index\.(html|php)$/i.test(req.path)) {
    return res.redirect(301, req.baseUrl + req.path.replace(/index\.(html|php)$/i, ''));
  }
  if (!ARVR_FILE.test(req.path)) return next(); // page → React app
  arvrStatic(req, res, () => res.status(404).type('text/plain').send('404 Not Found'));
});

// ── Serve uploaded images ─────────────────────────────────────
// XSS neutralisation: a malicious SVG opened DIRECTLY (top-level navigation
// to /api/images/x.svg) could run JavaScript. A "sandbox" CSP is set on .svg
// responses (scripts neutralised) and nosniff on every image. Display through
// <img> is unaffected.
const imageStaticHeaders = (res, filePath) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (filePath.toLowerCase().endsWith('.svg')) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  }
};
app.use('/api/images', express.static(UPLOADS_DIR, { setHeaders: imageStaticHeaders }));
app.use('/api/images', express.static(LEGACY_UPLOADS_DIR, { setHeaders: imageStaticHeaders }));

// ── Routes ───────────────────────────────────────────────────
app.use('/api', routes);

// ── Healthcheck ─────────────────────────────────────────────
app.get('/health', (_, res) => res.json({ status: 'ok', ts: new Date().toISOString() }));

// ── React front end (production only) ──────────────────────
// Serves the Vite build and provides the SPA fallback (react-router)
const distPath = path.join(__dirname, '..', 'dist');
if (isProd && fs.existsSync(distPath)) {
  // Multi-domain SEO: robots.txt / sitemap.xml depend on the host. The main
  // site (Paléo-Énergétique) and the showcase (Paléo-Pédia) share this app
  // but expose different URLs, so one variant per domain is served BEFORE
  // the static middleware (otherwise express.static would send the same file
  // to every host). req.hostname follows X-Forwarded-Host via trust proxy.
  const PEDIA_HOSTS = new Set(['paleo-pedia.org', 'www.paleo-pedia.org']);
  app.get('/robots.txt', (req, res) =>
    res.sendFile(path.join(distPath, PEDIA_HOSTS.has(req.hostname) ? 'robots-pedia.txt' : 'robots.txt')));
  app.get('/sitemap.xml', (req, res) =>
    res.sendFile(path.join(distPath, PEDIA_HOSTS.has(req.hostname) ? 'sitemap-pedia.xml' : 'sitemap.xml')));

  // index: false → "directory" requests ("/", "/frise"…) are NOT
  // short-circuited by the static index.html: they fall through to the
  // fallback below to receive their contextual OG tags. Otherwise a subsite
  // shared at its root would inherit the site's generic tags.
  app.use(express.static(distPath, { index: false }));

  // index.html is frozen after the build → read once at startup.
  const indexHtml = fs.readFileSync(path.join(distPath, 'index.html'), 'utf8');

  // SPA fallback: every non-API route returns index.html, with Open Graph
  // tags matching the context (cartel / subsite / main site — see
  // lib/socialMeta.js). Falls back silently to the raw HTML on error.
  app.get('*', async (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    try {
      res.type('html').send(await injectSocialMeta(indexHtml, req));
    } catch {
      res.type('html').send(indexHtml);
    }
  });
}

// ── 404 API ──────────────────────────────────────────────────
app.use((_, res) => res.status(404).json({ error: 'Route introuvable' }));

app.listen(PORT, () => {
  console.log(`\n🌿 paleo-api listening on http://localhost:${PORT}`);
  console.log(`   Environment: ${process.env.NODE_ENV ?? 'development'}\n`);
  // Daily shop click digest (no-op until enabled in the admin).
  startClickDigestScheduler();
});