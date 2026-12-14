import { query, getClient } from '../lib/db.js';
import { randomUUID } from 'crypto';

const TEXT_FIELDS = [
  'titre', 'titre_en', 'annee', 'description', 'description_en',
  'exhume_par', 'location', 'location_en', 'image_path', 'url_qr',
  'date', 'visible', 'lat', 'lng', 'submitter_contact',
];

// `details_blocks` is a JSON.stringify of an array of blocks in the database.
// `use_internal_details` is a TINYINT(1) exposed as a boolean by the API.
const parseDetailsBlocks = (raw) => {
  if (!raw) return [];
  try { return JSON.parse(raw); } catch { return []; }
};

function buildSelectFull({ includeWorkshops = false } = {}) {
  return `
  SELECT
    c.*,
    u.email AS created_by_email,
    s.slug  AS subsite_slug,
    s.name  AS subsite_name,
    s.visibility AS subsite_visibility,
    GROUP_CONCAT(
      DISTINCT CONCAT_WS('||', cat.id, cat.name, cat.name_en, cat.color, cat.icon)
      SEPARATOR ';;'
    ) AS categories_raw${includeWorkshops ? `,
    GROUP_CONCAT(
      DISTINCT CONCAT_WS('||', w.id, w.name, w.is_immersive)
      SEPARATOR ';;'
    ) AS workshops_raw` : ''}
  FROM cartels c
  LEFT JOIN users u ON u.id = c.created_by
  LEFT JOIN subsites s ON s.id = c.subsite_id
  LEFT JOIN cartel_categories cc ON cc.cartel_id = c.id
  LEFT JOIN categories cat ON cat.id = cc.category_id${includeWorkshops ? '\n  LEFT JOIN workshop_cartels wc ON wc.cartel_id = c.id\n  LEFT JOIN workshops w ON w.id = wc.workshop_id' : ''}
`;
}

/** Parses the returned categories (MySQL returns JSON as a string depending on the driver) */
function parseCartel(row) {
  if (!row) return null;
  
  if (row.categories_raw) {
    const cats_full = row.categories_raw.split(';;').map(catStr => {
      const [id, name, name_en, color, icon] = catStr.split('||');
      return { id, name, name_en, color, icon };
    }).filter(c => c.id);
    row.categories = cats_full.map(c => c.name);
    row.categories_en = cats_full.map(c => c.name_en || c.name);
    row.category_objects = cats_full;
  } else {
    row.categories = [];
    row.categories_en = [];
    row.category_objects = [];
  }
  delete row.categories_raw;

  if (row.workshops_raw) {
    const workshops = row.workshops_raw.split(';;').map(workshopStr => {
      const [id, name, isImmersive] = workshopStr.split('||');
      return { id, name, is_immersive: isImmersive === '1' || isImmersive === 'true' };
    }).filter(w => w.id);
    row.workshopIds = workshops.map(w => w.id);
    row.workshop_objects = workshops;
  } else {
    row.workshopIds = [];
    row.workshop_objects = [];
  }
  delete row.workshops_raw;

  row.imageCredit = row.image_credit || '';
  delete row.image_credit;
  // Convert TINYINT(1) to boolean
  row.visible = !!row.visible;
  row.use_internal_details = !!row.use_internal_details;
  row.details_blocks = parseDetailsBlocks(row.details_blocks);
  return row;
}

export const CartelModel = {

  async findAll({ status, visible, category, search, limit = 50, offset = 0, includeWorkshops = false, subsiteFilter } = {}) {
    const conditions = [];
    const values = [];

    // Per-subsite isolation — always applied; the value 'none' = no filter
    // (superadmin only; controllers must never send 'none' for a non-superadmin)
    //
    // "Workshop mode" subsite: if the filter contains workshopId, the corpus
    // is NOT cartels.subsite_id = subsite.id (empty most of the time, since a
    // workshop's cartels live elsewhere) but every cartel belonging to the
    // workshop through workshop_cartels. It is a live view of the workshop —
    // additions/removals in the workshop show up immediately.
    if (subsiteFilter === 'main') {
      conditions.push('c.subsite_id IS NULL');
    } else if (subsiteFilter === 'main_feed') {
      conditions.push('(c.subsite_id IS NULL OR c.visible_on_main = 1)');
    } else if (subsiteFilter && typeof subsiteFilter === 'object' && subsiteFilter.workshopId) {
      conditions.push('c.id IN (SELECT cartel_id FROM workshop_cartels WHERE workshop_id = ?)');
      values.push(subsiteFilter.workshopId);
    } else if (subsiteFilter && typeof subsiteFilter === 'object' && subsiteFilter.id) {
      conditions.push('c.subsite_id = ?');
      values.push(subsiteFilter.id);
    }
    // subsiteFilter === 'none' or undefined → no filter (global superadmin)

    if (status)              { conditions.push('c.status = ?');   values.push(status); }
    if (visible !== undefined) { conditions.push('c.visible = ?'); values.push(visible ? 1 : 0); }
    if (category) {
      conditions.push('c.id IN (SELECT cartel_id FROM cartel_categories WHERE category_id = ?)');
      values.push(category);
    }
    if (search) {
      conditions.push('(c.titre LIKE ? OR c.description LIKE ?)');
      values.push(`%${search}%`, `%${search}%`);
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const { rows } = await query(
      `${buildSelectFull({ includeWorkshops })} ${where}
       GROUP BY c.id
       ORDER BY c.created_at DESC
       LIMIT ${parseInt(limit)} OFFSET ${parseInt(offset)}`,
      values
    );
    return rows.map(parseCartel);
  },

  async findById(id, { includeWorkshops = false } = {}) {
    const { rows } = await query(
      `${buildSelectFull({ includeWorkshops })} WHERE c.id = ? GROUP BY c.id`,
      [id]
    );
    return parseCartel(rows[0]);
  },

  async create(data, userId, submitterIp = null, subsiteId = null) {
    const client = await getClient();
    try {
      await client.query('START TRANSACTION');
      const id = randomUUID();

      // `visible` follows `status='published'`: the column is vestigial but
      // still read by the front end to hide unpublished cartels. It is synced
      // here so a cartel created directly as 'published' shows up for
      // anonymous visitors.
      const cartelStatus = data.status ?? 'draft';
      const visible = cartelStatus === 'published' ? 1 : (data.visible ? 1 : 0);

      // submitter_contact: email/phone of the person to contact about the cartel.
      // - Anonymous visitor: their own contact (mandatory field in the UI).
      // - Logged-in admin: a third party's contact when entering the cartel for
      //   someone else (see Create.jsx label "Contact de l'auteur"). When empty,
      //   null is stored and the account email is used when following up.
      const submitterContact = typeof data.submitter_contact === 'string'
        ? data.submitter_contact.trim().slice(0, 255) || null
        : null;

      const detailsBlocksJson = Array.isArray(data.details_blocks)
        ? JSON.stringify(data.details_blocks)
        : null;
      const useInternalDetails = data.use_internal_details ? 1 : 0;

      await client.query(
        `INSERT INTO cartels (
           id, created_by, subsite_id, titre, titre_en, annee, description, description_en,
           exhume_par, location, location_en, lat, lng,
           image_path, image_credit, url_qr, details_blocks, use_internal_details,
           date, status, visible, submitter_ip, submitter_contact
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, userId ?? null, subsiteId,
          data.titre,            data.titre_en      ?? '',
          data.annee             ?? '',
          data.description       ?? '',
          data.description_en    ?? '',
          data.exhume_par        ?? '',
          data.location          ?? '',
          data.location_en       ?? '',
          data.lat               ?? null,
          data.lng               ?? null,
          data.image_path        ?? '',
          data.imageCredit       ?? data.image_credit ?? '',
          data.url_qr            ?? '',
          detailsBlocksJson,
          useInternalDetails,
          data.date              ?? null,
          cartelStatus,
          visible,
          submitterIp,
          submitterContact,
        ]
      );

      await CartelModel._syncCategories(client, id, data.category_ids ?? []);
      if (data.workshop_ids !== undefined || data.workshopIds !== undefined) {
        await CartelModel._syncWorkshops(client, id, data.workshop_ids ?? data.workshopIds ?? []);
      }
      await client.query('COMMIT');
      return this.findById(id, { includeWorkshops: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async update(id, data) {
    const client = await getClient();
    try {
      await client.query('START TRANSACTION');

      const sets = [];
      const values = [];
      for (const field of TEXT_FIELDS) {
        if (field in data) {
          sets.push(`${field} = ?`);
          values.push(field === 'visible' ? (data[field] ? 1 : 0) : data[field]);
        }
      }
      if ('imageCredit' in data) {
        sets.push('image_credit = ?');
        values.push(data.imageCredit ?? '');
      } else if ('image_credit' in data) {
        sets.push('image_credit = ?');
        values.push(data.image_credit ?? '');
      }
      if ('details_blocks' in data) {
        sets.push('details_blocks = ?');
        values.push(Array.isArray(data.details_blocks) ? JSON.stringify(data.details_blocks) : null);
      }
      if ('use_internal_details' in data) {
        sets.push('use_internal_details = ?');
        values.push(data.use_internal_details ? 1 : 0);
      }
      if (sets.length) {
        values.push(id);
        await client.query(`UPDATE cartels SET ${sets.join(', ')} WHERE id = ?`, values);
      }

      if (data.category_ids !== undefined) {
        await CartelModel._syncCategories(client, id, data.category_ids);
      }
      if (data.workshop_ids !== undefined || data.workshopIds !== undefined) {
        await CartelModel._syncWorkshops(client, id, data.workshop_ids ?? data.workshopIds ?? []);
      }

      await client.query('COMMIT');
      return this.findById(id, { includeWorkshops: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async setStatus(id, status) {
    // `visible` is a vestigial column still read by the front end
    // (Library.jsx filters anonymous visitors on c.visible). It is kept in
    // sync with the status: visible=1 only when published.
    const visible = status === 'published' ? 1 : 0;
    if (status === 'archived') {
      // Archiving: remember the original status in archived_from so a badge
      // ("Brouillon" / "En attente") can be shown and so we know where the
      // cartel goes back when unarchived. IF(...) makes the operation
      // idempotent: re-archiving an archived cartel does not overwrite the
      // original value with 'archived'. The archived_from assignment comes
      // before the status one so it reads the OLD value (MySQL evaluates SET
      // left to right).
      await query(
        `UPDATE cartels
            SET archived_from = IF(status <> 'archived', status, archived_from),
                status = 'archived',
                visible = 0
          WHERE id = ?`,
        [id]
      );
    } else if (status === 'published') {
      // Leaving the archived state (or simply publishing): clear archived_from.
      await query(
        'UPDATE cartels SET status = ?, visible = ?, archived_from = NULL, published_at = NOW() WHERE id = ?',
        [status, visible, id]
      );
    } else {
      // draft / pending_review: same, clear the archive memory.
      await query(
        'UPDATE cartels SET status = ?, visible = ?, archived_from = NULL WHERE id = ?',
        [status, visible, id]
      );
    }
    return this.findById(id);
  },

  /** Marks a subsite cartel as submitted for review on the main site */
  /**
   * Marks a cartel as submitted for review on the main site.
   * Idempotent: if submitted_to_main_at is already set, the timestamp of
   * the first submission is kept (so history is not lost when the
   * controller calls this method on every update).
   */
  async markSubmittedToMain(id) {
    await query(
      `UPDATE cartels
         SET submitted_to_main_at = IFNULL(submitted_to_main_at, NOW()),
             visible_on_main = 0
       WHERE id = ?`,
      [id]
    );
    return this.findById(id);
  },

  /** Withdraws a submission (owner side) or rejects it (superadmin side) */
  async clearSubmissionToMain(id) {
    await query(
      'UPDATE cartels SET submitted_to_main_at = NULL, visible_on_main = 0 WHERE id = ?',
      [id]
    );
    return this.findById(id);
  },

  /** Superadmin: approves a submitted cartel for display on the main site */
  async approveForMain(id) {
    await query('UPDATE cartels SET visible_on_main = 1 WHERE id = ?', [id]);
    return this.findById(id);
  },

  /**
   * Re-queues for main-site review a cartel ALREADY approved that its subsite
   * has just edited ('strict' mode). It is removed from the main site
   * (visible_on_main = 0) and the timestamp is refreshed so the submission
   * shows up at the bottom of the queue (unlike markSubmittedToMain, which
   * keeps the original date through IFNULL).
   */
  async requeueForMain(id) {
    await query(
      'UPDATE cartels SET visible_on_main = 0, submitted_to_main_at = NOW() WHERE id = ?',
      [id]
    );
    return this.findById(id);
  },

  /** Lists subsite cartels that were submitted and await a decision */
  async findPendingSubmissions({ limit = 50, offset = 0 } = {}) {
    const { rows } = await query(
      `${buildSelectFull()}
       WHERE c.submitted_to_main_at IS NOT NULL
         AND c.visible_on_main = 0
         AND c.subsite_id IS NOT NULL
       GROUP BY c.id
       ORDER BY c.submitted_to_main_at ASC
       LIMIT ${parseInt(limit)} OFFSET ${parseInt(offset)}`,
      []
    );
    return rows.map(parseCartel);
  },

  async delete(id) {
    await query('DELETE FROM cartels WHERE id = ?', [id]);
  },

  /**
   * Aggregations for the admin statistics page.
   *
   * Every filter applies to the subset of cartels counted by each
   * aggregation. Several queries run in parallel rather than one big
   * aggregated query: easier to read, each GROUP BY has its own logic.
   *
   * `subsiteFilter` follows the same contract as findAll(): 'none' = no filter
   * (global superadmin), 'main' = main site only, { id } = one subsite.
   * The controller must never pass 'none' for a non-superadmin.
   */
  async getStats({
    subsiteFilter,
    categoryIds,
    statuses,
    createdFrom,
    createdTo,
    yearMin,
    yearMax,
    exhumePar,
    visible,
  } = {}) {
    const conditions = [];
    const values = [];

    // See findAll() for the subsiteFilter semantics (workshopId in particular).
    if (subsiteFilter === 'main') {
      conditions.push('c.subsite_id IS NULL');
    } else if (subsiteFilter && typeof subsiteFilter === 'object' && subsiteFilter.workshopId) {
      conditions.push('c.id IN (SELECT cartel_id FROM workshop_cartels WHERE workshop_id = ?)');
      values.push(subsiteFilter.workshopId);
    } else if (subsiteFilter && typeof subsiteFilter === 'object' && subsiteFilter.id) {
      conditions.push('c.subsite_id = ?');
      values.push(subsiteFilter.id);
    }

    if (Array.isArray(statuses) && statuses.length) {
      conditions.push(`c.status IN (${statuses.map(() => '?').join(',')})`);
      values.push(...statuses);
    }
    if (createdFrom) { conditions.push('c.created_at >= ?'); values.push(createdFrom); }
    if (createdTo)   { conditions.push('c.created_at <= ?'); values.push(createdTo); }
    if (exhumePar)   { conditions.push('c.exhume_par LIKE ?'); values.push(`%${exhumePar}%`); }
    if (visible !== undefined) { conditions.push('c.visible = ?'); values.push(visible ? 1 : 0); }

    // Bounds on `annee`: the column is a VARCHAR (may hold "Antiquité",
    // "vers 1750"…). The numeric filter only applies to values made
    // entirely of an integer (optional sign).
    if (yearMin !== undefined && yearMin !== null && yearMin !== '') {
      conditions.push(`c.annee REGEXP '^-?[0-9]+$' AND CAST(c.annee AS SIGNED) >= ?`);
      values.push(parseInt(yearMin, 10));
    }
    if (yearMax !== undefined && yearMax !== null && yearMax !== '') {
      conditions.push(`c.annee REGEXP '^-?[0-9]+$' AND CAST(c.annee AS SIGNED) <= ?`);
      values.push(parseInt(yearMax, 10));
    }

    if (Array.isArray(categoryIds) && categoryIds.length) {
      conditions.push(
        `c.id IN (SELECT cartel_id FROM cartel_categories WHERE category_id IN (${categoryIds.map(() => '?').join(',')}))`
      );
      values.push(...categoryIds);
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const andOrWhere = where ? 'AND' : 'WHERE';

    const [
      totalRes,
      byCategoryRes,
      bySubsiteRes,
      byStatusRes,
      byMonthRes,
      byYearRes,
      topExhumeRes,
    ] = await Promise.all([
      query(`SELECT COUNT(*) AS total FROM cartels c ${where}`, values),

      query(
        `SELECT cat.id, cat.name, cat.name_en, cat.color, COUNT(DISTINCT c.id) AS count
           FROM cartels c
           JOIN cartel_categories cc ON cc.cartel_id = c.id
           JOIN categories cat ON cat.id = cc.category_id
           ${where}
           GROUP BY cat.id, cat.name, cat.name_en, cat.color
           ORDER BY count DESC`,
        values
      ),

      query(
        `SELECT s.id, s.name, s.slug, s.primary_color, COUNT(*) AS count
           FROM cartels c
           LEFT JOIN subsites s ON s.id = c.subsite_id
           ${where}
           GROUP BY s.id, s.name, s.slug, s.primary_color
           ORDER BY count DESC`,
        values
      ),

      query(
        `SELECT c.status, COUNT(*) AS count
           FROM cartels c
           ${where}
           GROUP BY c.status`,
        values
      ),

      query(
        `SELECT DATE_FORMAT(c.created_at, '%Y-%m') AS month, COUNT(*) AS count
           FROM cartels c
           ${where}
           GROUP BY month
           ORDER BY month ASC`,
        values
      ),

      // Distribution by era: only numeric `annee` values are kept so the
      // client can bucket them cleanly (50 or 100 years depending on the range).
      query(
        `SELECT CAST(c.annee AS SIGNED) AS year, COUNT(*) AS count
           FROM cartels c
           ${where} ${andOrWhere} c.annee REGEXP '^-?[0-9]+$'
           GROUP BY year
           ORDER BY year ASC`,
        values
      ),

      // `exhume_par` is free text and often holds several names separated by
      // commas, "et" or "&" ("Jean Dupont, Marie Curie et Paul X"). The raw
      // strings are fetched and split in JS so each contributor is counted
      // individually; otherwise "Alice, Bob" and "Alice" would count as two
      // distinct contributors.
      query(
        `SELECT c.exhume_par AS raw
           FROM cartels c
           ${where} ${andOrWhere} TRIM(c.exhume_par) <> ''`,
        values
      ),
    ]);

    // Contributor aggregation: split on "," "&" and "et" (with word
    // boundaries so names like "Etienne" are not broken), trim, dedupe on a
    // normalised form (lowercase + no diacritics + collapsed spaces) to merge
    // "Cédric Carles", "Cedric Carles" and "cedric  carles". For display, the
    // most accented spelling seen wins (Cédric over Cedric); on equal
    // diacritic count, the first one.
    const SPLIT_RE = /\s*(?:,|&|\bet\b|\bET\b)\s*/g;
    const normalizeKey = (s) =>
      s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ');
    const diacriticCount = (s) => {
      const decomposed = s.normalize('NFD');
      const stripped = decomposed.replace(/\p{Diacritic}/gu, '');
      return decomposed.length - stripped.length;
    };
    const exhumeCounts = new Map(); // normalised key → { name, count }
    for (const row of topExhumeRes.rows) {
      const raw = (row.raw || '').trim();
      if (!raw) continue;
      const parts = raw.split(SPLIT_RE).map(s => s.trim()).filter(Boolean);
      for (const part of parts) {
        const key = normalizeKey(part);
        const existing = exhumeCounts.get(key);
        if (existing) {
          existing.count += 1;
          if (diacriticCount(part) > diacriticCount(existing.name)) {
            existing.name = part;
          }
        } else {
          exhumeCounts.set(key, { name: part, count: 1 });
        }
      }
    }
    const topExhumePar = [...exhumeCounts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);

    return {
      total: totalRes.rows[0]?.total ?? 0,
      byCategory: byCategoryRes.rows.map(r => ({
        id: r.id, name: r.name, name_en: r.name_en, color: r.color, count: Number(r.count),
      })),
      bySubsite: bySubsiteRes.rows.map(r => ({
        id: r.id, name: r.name || 'Site principal', slug: r.slug, color: r.primary_color, count: Number(r.count),
      })),
      byStatus: byStatusRes.rows.map(r => ({ status: r.status, count: Number(r.count) })),
      byMonth: byMonthRes.rows.map(r => ({ month: r.month, count: Number(r.count) })),
      byYear: byYearRes.rows.map(r => ({ year: Number(r.year), count: Number(r.count) })),
      topExhumePar,
    };
  },

  async _syncCategories(client, cartelId, categoryIds) {
    await client.query('DELETE FROM cartel_categories WHERE cartel_id = ?', [cartelId]);
    for (const catId of categoryIds) {
      await client.query(
        'INSERT IGNORE INTO cartel_categories (cartel_id, category_id) VALUES (?, ?)',
        [cartelId, catId]
      );
    }
  },

  async _syncWorkshops(client, cartelId, workshopIds) {
    await client.query('DELETE FROM workshop_cartels WHERE cartel_id = ?', [cartelId]);
    for (const workshopId of workshopIds) {
      await client.query(
        'INSERT IGNORE INTO workshop_cartels (workshop_id, cartel_id) VALUES (?, ?)',
        [workshopId, cartelId]
      );
    }
  },
};
