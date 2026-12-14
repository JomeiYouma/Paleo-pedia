/**
 * Subsite.js — MySQL model for subsites
 *
 * A subsite is bound to ONE source that defines its cartel corpus:
 *   - category mode: `category_id` set, `workshop_id` null. The subsite's
 *     cartels are those with `cartels.subsite_id = subsite.id`
 *     (manual curation through the subsite admin).
 *   - workshop mode: `workshop_id` set, `category_id` null. The subsite's
 *     cartels are the workshop's, through the `workshop_cartels` table
 *     (live view, `cartels.subsite_id` is not changed).
 *
 * The "exactly one of the two" constraint is enforced in the controller
 * (see SubsiteController).
 */
import pool from '../lib/db.js';

const parseBlocks = (raw) => {
  if (!raw) return [];
  try { return JSON.parse(raw); } catch { return []; }
};

// JOIN shared by findAll and findBySlug. The LEFT JOINs let a subsite have
// EITHER category_id OR workshop_id without losing the row.
const BASE_SELECT = `
  SELECT s.*,
         c.name  AS category_name,
         c.color AS category_color,
         w.name  AS workshop_name
  FROM subsites s
  LEFT JOIN categories c ON c.id = s.category_id
  LEFT JOIN workshops  w ON w.id = s.workshop_id
`;

export const SubsiteModel = {

  /** Every subsite (with the source's name: category or workshop) */
  async findAll() {
    const [rows] = await pool.query(`${BASE_SELECT} ORDER BY s.name ASC`);
    return rows.map(r => ({
      ...r,
      content_blocks: parseBlocks(r.content_blocks),
      content_blocks_en: parseBlocks(r.content_blocks_en),
    }));
  },

  /** A subsite by slug — light version (a single query, without the
   *  partners). Enough to build the Open Graph tags served on every page
   *  load (see lib/socialMeta.js) without paying for findBySlug's partner
   *  queries. */
  async findMetaBySlug(slug) {
    const [[row]] = await pool.query(`${BASE_SELECT} WHERE s.slug = ?`, [slug]);
    if (!row) return null;
    return {
      ...row,
      content_blocks: parseBlocks(row.content_blocks),
      content_blocks_en: parseBlocks(row.content_blocks_en),
    };
  },

  /** A subsite by slug, with its partners (picks + mandatory + exclusive) */
  async findBySlug(slug) {
    const [[row]] = await pool.query(`${BASE_SELECT} WHERE s.slug = ?`, [slug]);
    if (!row) return null;

    // Explicit picks (through subsite_partners)
    const [picked] = await pool.query(`
      SELECT p.*, sp.sort_order, sp.partner_tier
      FROM partners p
      JOIN subsite_partners sp ON sp.partner_id = p.id
      WHERE sp.subsite_id = ?
      ORDER BY CASE WHEN sp.partner_tier = 'primary' THEN 0 ELSE 1 END, sp.sort_order ASC, p.name ASC
    `, [row.id]);

    // Mandatory partners (shown as regular on every subsite, unless already picked)
    const [mandatory] = await pool.query(`
      SELECT * FROM partners WHERE is_mandatory = 1 ORDER BY name ASC
    `);

    const pickedIds = new Set(picked.map(p => p.id));
    const extraMandatory = mandatory
      .filter(p => !pickedIds.has(p.id))
      .map(p => ({ ...p, partner_tier: 'regular', sort_order: 9999 }));

    const all = [...picked, ...extraMandatory];
    const primary_partners = all.filter(p => p.partner_tier === 'primary');
    const regular_partners = all.filter(p => p.partner_tier !== 'primary');

    return {
      ...row,
      content_blocks: parseBlocks(row.content_blocks),
      content_blocks_en: parseBlocks(row.content_blocks_en),
      primary_partners,
      partners: regular_partners,
    };
  },

  /** Creates a subsite (category mode OR workshop mode — XOR enforced in the controller) */
  async create({ slug, name, category_id = null, workshop_id = null, primary_color = '#D65A5A', planet_type = null, visibility = 'listed', content_blocks = [], content_blocks_en = [] }) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO subsites (id, slug, name, category_id, workshop_id, primary_color, planet_type, visibility, content_blocks, content_blocks_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, slug, name, category_id, workshop_id, primary_color, planet_type || null, visibility, JSON.stringify(content_blocks), JSON.stringify(content_blocks_en)]
    );
    return this.findBySlug(slug);
  },

  /** Updates a subsite.
   *  `allowedFields` restricts the editable columns — passed by the
   *  controller depending on the role (owner = subset, superadmin = everything
   *  except the source, which is frozen once the subsite exists). */
  async update(slug, data, allowedFields = ['name', 'primary_color', 'content_blocks', 'content_blocks_en', 'slug']) {
    const JSON_FIELDS = new Set(['content_blocks', 'content_blocks_en']);
    const sets = [];
    const vals = [];
    for (const k of allowedFields) {
      if (k in data) {
        sets.push(`\`${k}\` = ?`);
        vals.push(JSON_FIELDS.has(k) ? JSON.stringify(data[k]) : data[k]);
      }
    }
    if (!sets.length) return this.findBySlug(slug);
    vals.push(slug);
    await pool.query(`UPDATE subsites SET ${sets.join(', ')} WHERE slug = ?`, vals);
    return this.findBySlug(data.slug ?? slug);
  },

  /** Links partners to a subsite (replaces all of them) */
  async setPartners(subsiteId, payload = []) {
    const isArrayPayload = Array.isArray(payload);
    const primaryPartnerIds = isArrayPayload ? [] : (payload.primaryPartnerIds || []);
    const partnerIds = isArrayPayload ? payload : (payload.partnerIds || []);

    const primary = Array.from(new Set(primaryPartnerIds.map(String)));
    const regular = Array.from(new Set(partnerIds.map(String))).filter(id => !primary.includes(id));

    await pool.query('DELETE FROM subsite_partners WHERE subsite_id = ?', [subsiteId]);
    const rows = [
      ...primary.map((pid, i) => [subsiteId, pid, 'primary', i]),
      ...regular.map((pid, i) => [subsiteId, pid, 'regular', i]),
    ];

    if (!rows.length) return;
    await pool.query(
      'INSERT INTO subsite_partners (subsite_id, partner_id, partner_tier, sort_order) VALUES ?',
      [rows]
    );
  },

  /** Deletes a subsite */
  async delete(slug) {
    await pool.query('DELETE FROM subsites WHERE slug = ?', [slug]);
  },
};
