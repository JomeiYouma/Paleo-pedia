/**
 * socialMeta.js — Open Graph / Twitter tags injected on the server.
 *
 * A SPA sets its meta tags in JavaScript, which social network crawlers
 * (LinkedIn, Facebook, WhatsApp, Discord…) do NOT run: they only read the
 * raw HTML served by Express. Without injection, every page — whatever the
 * domain — inherits the generic tags of index.html ("Paléo-Énergétique" +
 * museum banner). Hence the wrong preview when sharing a subsite link
 * (e.g. paleo-h2o.org/frise).
 *
 * So the request context is resolved and the tags are rewritten:
 *   - cartel page (/cartel/:id, /site/:slug/cartel/:id) → cartel details,
 *     signed by its subsite if it has one;
 *   - subsite page (dedicated host such as paleo-h2o.org, OR /site/:slug/…)
 *     → subsite identity (name, description, logo);
 *   - otherwise → the default tags of index.html (main site).
 */
import { SubsiteModel } from '../models/Subsite.js';
import { CartelModel } from '../models/Cartel.js';
import { ShopItemModel } from '../models/ShopItem.js';
// Single source of truth for the host → subsite slug mapping (App.jsx uses
// it for routing). The file is pure (no imports, window guards) so it can be
// imported as is from Node.
import { HOST_TO_SUBSITE_SLUG } from '../../src/utils/subsiteHost.js';
// Pure helper (front end + server): extracts the UUID from a "<slug>-<uuid>" product handle.
import { idFromHandle } from '../../src/utils/shopHelpers.js';

const SITE_NAME = 'Paléo-Énergétique';
// Fallback image when neither the cartel nor the subsite has its own visual.
const DEFAULT_IMAGE = '/photos/museum-banner.png';

const escapeHtml = (s = '') => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const stripHtml = (s = '') => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const truncate = (s, n = 200) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// Absolute image URL from the stored formats (http…, /api/images/…,
// images/…). See the legacy image_path note in DEPLOY.md.
const absoluteImageUrl = (base, p) => {
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) return p;
  if (p.startsWith('/')) return base + p;
  return base + '/api/images/' + p.replace(/^images\//, '');
};

// First content block usable as a description (FR then EN). A paragraph
// (`text`) is preferred — more descriptive than a heading — before falling
// back to a quote, then a heading.
const firstBlockText = (...blockLists) => {
  const all = blockLists.filter(Array.isArray).flat()
    .filter(b => b && typeof b === 'object' && b.content?.trim());
  for (const type of ['text', 'quote', 'title']) {
    const hit = all.find(b => b.type === type);
    if (hit) return hit.content.trim();
  }
  return '';
};

// First image of the content blocks (direct image or first of a gallery).
const firstBlockImage = (...blockLists) => {
  for (const blocks of blockLists) {
    if (!Array.isArray(blocks)) continue;
    for (const b of blocks) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'image' && b.url) return b.url;
      if (b.type === 'gallery' && Array.isArray(b.items) && b.items[0]?.url) return b.items[0].url;
    }
  }
  return null;
};

// Removes the default <title> + OG/Twitter/description tags of index.html
// (otherwise duplicates → a crawler may keep the generic image), then
// injects the given ones right before </head>. `name="author"` is kept.
const replaceHead = (html, tags) => html
  .replace(/<title>[\s\S]*?<\/title>/i, '')
  .replace(/\s*<meta\b[^>]*\b(?:property="og:[^"]*"|name="twitter:[^"]*"|name="description")[^>]*>/gi, '')
  .replace('</head>', `  ${tags.filter(Boolean).join('\n  ')}\n</head>`);

// Tags for a cartel (title, description, image), signed by its subsite.
const cartelTags = (cartel, pageUrl, base) => {
  const siteName = escapeHtml(cartel.subsite_name || SITE_NAME);
  const title = escapeHtml(cartel.titre || cartel.titre_en || 'Cartel');
  const desc = escapeHtml(truncate(stripHtml(cartel.description || cartel.description_en || '')));
  const img = absoluteImageUrl(base, cartel.image_path);
  return [
    `<title>${title} ${siteName}</title>`,
    `<meta name="description" content="${desc}" />`,
    `<meta property="og:type" content="article" />`,
    `<meta property="og:site_name" content="${siteName}" />`,
    `<meta property="og:locale" content="fr_FR" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${desc}" />`,
    `<meta property="og:url" content="${escapeHtml(pageUrl)}" />`,
    img ? `<meta property="og:image" content="${escapeHtml(img)}" />` : '',
    `<meta name="twitter:card" content="${img ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${desc}" />`,
    img ? `<meta name="twitter:image" content="${escapeHtml(img)}" />` : '',
  ];
};

// Tags for a shop product (title, description, visual, product type).
const shopItemTags = (item, pageUrl, base) => {
  const title = escapeHtml(item.title || 'Produit');
  const desc = escapeHtml(truncate(stripHtml(item.description || item.subtitle || ''))
    || 'Boutique du programme de recherche Paléo-Énergétique.');
  const img = absoluteImageUrl(base, item.image_path || DEFAULT_IMAGE);
  return [
    `<title>${title} ${escapeHtml(SITE_NAME)}</title>`,
    `<meta name="description" content="${desc}" />`,
    `<meta property="og:type" content="product" />`,
    `<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />`,
    `<meta property="og:locale" content="fr_FR" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${desc}" />`,
    `<meta property="og:url" content="${escapeHtml(pageUrl)}" />`,
    img ? `<meta property="og:image" content="${escapeHtml(img)}" />` : '',
    `<meta name="twitter:card" content="${img ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${desc}" />`,
    img ? `<meta name="twitter:image" content="${escapeHtml(img)}" />` : '',
  ];
};

// Tags for a subsite (name, description, logo/visual). The subsite's name
// wins over the network's: IT is what must show in the preview.
const subsiteTags = (subsite, pageUrl, base) => {
  const name = escapeHtml(subsite.name || SITE_NAME);
  const descRaw = firstBlockText(subsite.content_blocks, subsite.content_blocks_en)
    || (subsite.category_name
      ? `Thématique : ${subsite.category_name} — un sous-site du programme Paléo-Énergétique.`
      : `${subsite.name} — un sous-site du programme de recherche participatif Paléo-Énergétique.`);
  const desc = escapeHtml(truncate(stripHtml(descRaw)));
  const img = absoluteImageUrl(base, subsite.logo_path
    || firstBlockImage(subsite.content_blocks, subsite.content_blocks_en)
    || DEFAULT_IMAGE);
  return [
    `<title>${name}</title>`,
    `<meta name="description" content="${desc}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${name}" />`,
    `<meta property="og:locale" content="fr_FR" />`,
    `<meta property="og:title" content="${name}" />`,
    `<meta property="og:description" content="${desc}" />`,
    `<meta property="og:url" content="${escapeHtml(pageUrl)}" />`,
    img ? `<meta property="og:image" content="${escapeHtml(img)}" />` : '',
    `<meta name="twitter:card" content="${img ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${name}" />`,
    `<meta name="twitter:description" content="${desc}" />`,
    img ? `<meta name="twitter:image" content="${escapeHtml(img)}" />` : '',
  ];
};

// Slug of the subsite targeted by the request: the /site/:slug/… path wins (it
// works on any host), otherwise the dedicated host is mapped (paleo-h2o.org…).
export const subsiteSlugForRequest = (req) => {
  const m = req.path.match(/^\/site\/([^/]+)(?:\/|$)/);
  if (m) return decodeURIComponent(m[1]);
  return HOST_TO_SUBSITE_SLUG[req.hostname] || null;
};

/**
 * Returns index.html with OG/Twitter tags matching the request context.
 * Falls back silently to the original HTML when nothing matches or on
 * error (the SPA then sets its default tags on the client).
 */
export async function injectSocialMeta(html, req) {
  const base = `${req.protocol}://${req.get('host')}`;
  const pageUrl = base + req.originalUrl;

  // 0) Shop product page (/boutique/<slug>-<uuid>) → product details.
  const shopMatch = req.path.match(/^\/boutique\/([^/]+)\/?$/);
  if (shopMatch) {
    const item = await ShopItemModel.findById(idFromHandle(shopMatch[1]));
    if (item && item.is_published) return replaceHead(html, shopItemTags(item, pageUrl, base));
    // product not found/hidden → carry on (default).
  }

  // 1) Cartel detail page → cartel details.
  const cartelMatch = req.path.match(/(?:^|\/)cartel\/([^/]+)\/?$/);
  if (cartelMatch) {
    const cartel = await CartelModel.findById(cartelMatch[1]);
    if (cartel) return replaceHead(html, cartelTags(cartel, pageUrl, base));
    // cartel not found → carry on (subsite or default).
  }

  // 2) Subsite page (dedicated host or /site/:slug/…) → subsite identity.
  const slug = subsiteSlugForRequest(req);
  if (slug) {
    const subsite = await SubsiteModel.findMetaBySlug(slug);
    // Admin-only subsite: nothing may leak into share previews.
    if (subsite && subsite.visibility !== 'admin') return replaceHead(html, subsiteTags(subsite, pageUrl, base));
  }

  // 3) Default: index.html tags (Paléo-Énergétique main site).
  return html;
}
