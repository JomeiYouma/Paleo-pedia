/**
 * ShopItem.js — MySQL model for the shop items
 * (books, games, other) shown on the public /boutique page.
 * No cart or payment on the site: each item links to one or more Stripe
 * payment links.
 *
 * An item offers several VARIANTS (e.g. Paperback / E-book), and each
 * variant several PAYMENT OPTIONS (e.g. shipping methods), with one Stripe
 * link per option:
 *   versions: [
 *     { label:'Papier', label_en:'Paperback', options: [
 *         { label:'Point Relais', price:'4,15 €', url:'https://buy.stripe.com/…' },
 *         { label:'À domicile',   price:'7,49 €', url:'…' },
 *     ] },
 *     { label:'E-book', options: [ { label:'', price:'9,99 €', url:'…' } ] },
 *   ]
 * Stored as JSON in the `versions` column (LONGTEXT). Backward compatibility:
 * a "flat" variant (with `url` but no `options`) is folded into a single
 * option. The `external_url` / `price_text` columns are kept as a fallback
 * (items not migrated) and mirrored from the first option of the first
 * variant.
 */
import pool from '../lib/db.js';

const ALLOWED_CATEGORIES = new Set(['book', 'game', 'other']);

const ALLOWED_FIELDS = [
  'category',
  'title',
  'title_en',
  'subtitle',
  'subtitle_en',
  'description',
  'description_en',
  'image_path',
  'external_url',
  'price_text',
  'versions',
  'display_order',
  'is_published',
];

function normalizeCategory(value) {
  if (typeof value !== 'string') return 'book';
  const v = value.trim().toLowerCase();
  return ALLOWED_CATEGORIES.has(v) ? v : 'book';
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// Cleans an array of payment options → [{label,label_en,price,url}].
// Any option without a link (url) is dropped.
function normalizeOptions(input) {
  if (!Array.isArray(input)) return [];
  return input
    .map((o) => ({
      label:    str(o?.label),
      label_en: str(o?.label_en),
      price:    str(o?.price),
      url:      str(o?.url),
    }))
    .filter((o) => o.url);
}

// Cleans an array of variants → [{label,label_en,price,url,options[]}].
// - `options` is normalised; a "flat" variant (url without options) is
//   folded into a single option (backward compatibility with the old format).
// - The variant's `url`/`price` = mirror of its first option (legacy fallback).
// - Any variant without a valid option is dropped.
function normalizeVersions(input) {
  if (!Array.isArray(input)) return [];
  return input
    .map((v) => {
      let options = normalizeOptions(v?.options);
      if (!options.length && str(v?.url)) {
        options = [{ label: '', label_en: '', price: str(v?.price), url: str(v?.url) }];
      }
      const first = options[0] || null;
      return {
        label:    str(v?.label),
        label_en: str(v?.label_en),
        price:    str(v?.price) || (first ? first.price : ''),
        url:      first ? first.url : '',
        options,
      };
    })
    .filter((v) => v.options.length);
}

// First option of the first variant — used as the legacy mirror (external_url/price_text).
function firstOptionOf(versions) {
  return versions[0]?.options?.[0] || null;
}

// Enriches a database row with a normalised `versions` array:
//   the `versions` column when present, otherwise falls back to external_url/price_text.
function withVersions(row) {
  if (!row) return row;
  let versions = [];
  if (row.versions) {
    try {
      const arr = typeof row.versions === 'string' ? JSON.parse(row.versions) : row.versions;
      versions = normalizeVersions(arr);
    } catch {
      versions = [];
    }
  }
  if (!versions.length && row.external_url) {
    const opt = { label: '', label_en: '', price: row.price_text || '', url: row.external_url };
    versions = [{ label: '', label_en: '', price: opt.price, url: opt.url, options: [opt] }];
  }
  return { ...row, versions };
}

export const ShopItemModel = {

  async findAll({ publishedOnly = false } = {}) {
    let sql = `
      SELECT * FROM shop_items
    `;
    if (publishedOnly) sql += ` WHERE is_published = 1`;
    sql += ` ORDER BY FIELD(category, 'book', 'game', 'other'), display_order ASC, created_at ASC`;
    const [rows] = await pool.query(sql);
    return rows.map(withVersions);
  },

  async findById(id) {
    const [[row]] = await pool.query('SELECT * FROM shop_items WHERE id = ?', [id]);
    return withVersions(row ?? null);
  },

  async create(data) {
    const id = crypto.randomUUID();
    const title = (data.title || '').trim();
    if (!title) {
      const err = new Error('title est requis');
      err.status = 400;
      throw err;
    }
    // Versions = source of truth; external_url/price_text mirror the first
    // OPTION of the first variant (fallback + compatibility for legacy readers).
    // Only real arrays are handled: versions absent/undefined → keep
    // external_url/price_text.
    const versions = Array.isArray(data.versions) ? normalizeVersions(data.versions) : [];
    const firstOpt = firstOptionOf(versions);
    const payload = {
      category:       normalizeCategory(data.category),
      title,
      title_en:       data.title_en       ?? null,
      subtitle:       data.subtitle       ?? null,
      subtitle_en:    data.subtitle_en    ?? null,
      description:    data.description    ?? null,
      description_en: data.description_en ?? null,
      image_path:     data.image_path     ?? null,
      external_url:   firstOpt ? firstOpt.url : (data.external_url ?? null),
      price_text:     firstOpt ? (firstOpt.price || null) : (data.price_text ?? null),
      versions:       versions.length ? JSON.stringify(versions) : null,
      display_order:  Number.isFinite(+data.display_order) ? +data.display_order : 0,
      is_published:   data.is_published === false ? 0 : 1,
    };
    await pool.query(
      `INSERT INTO shop_items
        (id, category, title, title_en, subtitle, subtitle_en, description, description_en, image_path, external_url, price_text, versions, display_order, is_published)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        payload.category,
        payload.title,
        payload.title_en,
        payload.subtitle,
        payload.subtitle_en,
        payload.description,
        payload.description_en,
        payload.image_path,
        payload.external_url,
        payload.price_text,
        payload.versions,
        payload.display_order,
        payload.is_published,
      ]
    );
    return this.findById(id);
  },

  async update(id, data) {
    const sets = [];
    const vals = [];
    for (const k of ALLOWED_FIELDS) {
      if (k === 'versions') continue; // handled separately (serialisation + mirror)
      if (k in data) {
        let v = data[k];
        if (k === 'category')      v = normalizeCategory(v);
        if (k === 'is_published')  v = v ? 1 : 0;
        if (k === 'display_order') v = Number.isFinite(+v) ? +v : 0;
        sets.push(`\`${k}\` = ?`);
        vals.push(v ?? null);
      }
    }
    if (Array.isArray(data.versions)) {
      const versions = normalizeVersions(data.versions);
      const firstOpt = firstOptionOf(versions);
      sets.push('`versions` = ?');      vals.push(versions.length ? JSON.stringify(versions) : null);
      // Resync the legacy fallback with the first option of the first variant.
      sets.push('`external_url` = ?');  vals.push(firstOpt ? firstOpt.url : null);
      sets.push('`price_text` = ?');    vals.push(firstOpt ? (firstOpt.price || null) : null);
    }
    if (!sets.length) return this.findById(id);
    vals.push(id);
    await pool.query(`UPDATE shop_items SET ${sets.join(', ')} WHERE id = ?`, vals);
    return this.findById(id);
  },

  async delete(id) {
    await pool.query('DELETE FROM shop_items WHERE id = ?', [id]);
  },
};
