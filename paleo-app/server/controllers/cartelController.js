import { CartelModel } from '../models/Cartel.js';
import { WorkshopModel } from '../models/Workshop.js';
import { SettingModel } from '../models/Setting.js';
import { dispatchEvent } from '../services/eventDispatcher.js';
import { maskHiddenSubsite } from '../lib/subsiteVisibility.js';

// Local helper: fire-and-forget dispatch (never blocking)
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

const VALID_STATUSES = ['draft', 'pending_review', 'published', 'archived'];

/**
 * Maximum length per field (in characters). Reasonable bounds so that a
 * client cannot send 10 MB of text in description and fill up the database.
 * A legitimate visitor never reaches these limits; a bot or an attack does.
 */
const MAX_LENGTHS = {
  titre:          200,
  titre_en:       200,
  annee:          50,
  description:    10000,
  description_en: 10000,
  exhume_par:     200,
  location:       300,
  location_en:    300,
  image_credit:   300,
  imageCredit:    300,
  image_path:     500,
  url_qr:         500,
  submitter_contact: 255,
};

/**
 * Validates the size of the text fields present in `data`. Returns a readable
 * error message if a field exceeds its limit, `null` otherwise. Missing fields
 * are ignored so partial updates keep working.
 */
function validateFieldLengths(data) {
  if (!data || typeof data !== 'object') return 'Payload invalide';
  for (const [field, max] of Object.entries(MAX_LENGTHS)) {
    const v = data[field];
    if (typeof v === 'string' && v.length > max) {
      return `Le champ "${field}" dépasse la longueur maximale (${max} caractères).`;
    }
  }
  // details_blocks: JSON array serialised in the database. Capped at ~500 KB of
  // JSON so a client cannot send a huge payload. Plenty for dozens of blocks
  // (text, image, embedded video, etc.).
  if ('details_blocks' in data && data.details_blocks != null) {
    if (!Array.isArray(data.details_blocks)) {
      return 'details_blocks doit être un tableau';
    }
    try {
      const serialized = JSON.stringify(data.details_blocks);
      if (serialized.length > 500_000) {
        return 'details_blocks dépasse la taille maximale (500 Ko)';
      }
    } catch {
      return 'details_blocks contient des données non sérialisables';
    }
  }
  return null;
}

function sanitizeWorkshopFields(body, canManageAdmin) {
  if (canManageAdmin) return body;
  const cleaned = { ...body };
  delete cleaned.workshop_ids;
  delete cleaned.workshopIds;
  return cleaned;
}

/**
 * Computes the scope filter from the request. Rules:
 *   - /s/:slug/* route                        → scope = that exact subsite
 *   - Global superadmin on /cartels           → 'none' (sees everything)
 *   - User attached to a subsite              → their home_subsite_id
 *   - Anonymous on /cartels (read)            → 'main_feed' (main + approved submissions)
 *   - Anonymous on /cartels (write)           → 'main' (submission to the main site)
 */
function resolveSubsiteFilter(req, { anonymousIsMainFeed = true } = {}) {
  // In workshop mode, pass workshopId to the model so filtering goes through
  // workshop_cartels (live view) rather than cartels.subsite_id.
  if (req.tenant) {
    return req.tenant.workshop_id
      ? { id: req.tenant.id, workshopId: req.tenant.workshop_id }
      : { id: req.tenant.id };
  }
  if (req.user?.can_manage_admin) return 'none';
  if (req.user?.home_subsite_id) return { id: req.user.home_subsite_id };
  return anonymousIsMainFeed ? 'main_feed' : 'main';
}

/** Checks that a cartel loaded from the database falls within the allowed scope.
 *  The cartel must have been loaded with `includeWorkshops: true` when the
 *  filter is in workshop mode (otherwise cartel.workshopIds is undefined). */
function cartelInScope(cartel, filter) {
  if (filter === 'none') return true;
  if (filter === 'main')      return cartel.subsite_id === null;
  if (filter === 'main_feed') return cartel.subsite_id === null || !!cartel.visible_on_main;
  if (filter && typeof filter === 'object') {
    // Workshop mode: "in scope" covers two cases:
    //   - the cartel is subsite-owned (cartels created through this workshop subsite)
    //   - the cartel belongs to the source workshop (existing main-site cartels
    //     that the subsite team is responsible for moderating)
    if (filter.workshopId) {
      return cartel.subsite_id === filter.id
          || (Array.isArray(cartel.workshopIds) && cartel.workshopIds.includes(filter.workshopId));
    }
    return cartel.subsite_id === filter.id;
  }
  return false;
}

/** True if the current filter requires loading the cartel's workshops
 *  (needed by cartelInScope in workshop mode). Combine with
 *  includeWorkshops in findById/findAll. */
function filterNeedsWorkshops(filter) {
  return !!(filter && typeof filter === 'object' && filter.workshopId);
}

/** Helper: loads a cartel by id, making sure workshops are loaded when the
 *  filter requires it. Centralises the findById + cartelInScope pattern
 *  used by every single-cartel route (PATCH/DELETE/getOne…).
 *  Returns the cartel when in scope, null otherwise (the caller answers 404). */
async function loadCartelInScope(id, filter) {
  const cartel = await CartelModel.findById(id, {
    includeWorkshops: filterNeedsWorkshops(filter) || filter === 'none',
  });
  if (!cartel) return null;
  if (!cartelInScope(cartel, filter)) return null;
  return cartel;
}

/** True if the user, as owner of a subsite, may legitimately moderate this
 *  cartel. Covers:
 *   - cartels directly attached to the subsite (cartels.subsite_id = home)
 *   - cartels belonging to the source workshop of a workshop subsite (live view)
 *  The second branch can only be tested when the cartel was loaded with
 *  includeWorkshops:true (workshopIds present). */
function canTenantOwnerEdit(req, cartel) {
  if (!req.user?.can_manage_team) return false;
  if (cartel.subsite_id && cartel.subsite_id === req.user.home_subsite_id) return true;
  // For the workshop branch, the request must be in the current tenant
  // (req.tenant) so the workshop_id is known without another database round trip.
  if (req.tenant?.workshop_id && req.tenant.id === req.user.home_subsite_id
      && Array.isArray(cartel.workshopIds)
      && cartel.workshopIds.includes(req.tenant.workshop_id)) {
    return true;
  }
  return false;
}

/** Resolves the subsite_id to store for a cartel created by this request.
 *  In workshop mode the cartel becomes subsite-owned (subsite_id = tenant.id):
 *  this allows later edits by the owners AND routing through the additional
 *  submission flow once the cartel is published. */
function resolveTargetSubsiteId(req) {
  if (req.tenant) return req.tenant.id;
  // On /cartels, an admin attached to a subsite creates in their subsite.
  // A superadmin with no subsite creates on the main site (subsite_id = NULL).
  if (req.user?.home_subsite_id && !req.user?.can_manage_admin) return req.user.home_subsite_id;
  return null;
}

/**
 * Determines the status allowed at creation time from the sender's identity.
 *
 * An anonymous visitor can NEVER publish directly: their cartel always goes
 * to `pending_review`, whatever `status` the body contains. Without this
 * guard an attacker could POST `{status: 'published'}` and bypass
 * moderation (the model used to honour `data.status ?? 'draft'`).
 */
/**
 * "Manage cartels" capability (v33 model): create/edit/publish/archive.
 * Superadmins and owners hold it implicitly; otherwise can_manage_cartels is needed.
 * The PERIMETER (which cartels) is bounded upstream by resolveSubsiteFilter /
 * resolveTargetSubsiteId, so this boolean only judges the capability, not the target.
 */
function userCanManageCartels(user) {
  return !!user && (user.can_manage_admin || user.can_manage_team || user.can_manage_cartels);
}

function resolveCreateStatus(req, requestedStatus) {
  // Anonyme : on force pending_review, point final.
  if (!req.user) return 'pending_review';

  // Authenticated but unable to manage cartels: at best they can submit as
  // pending_review; 'published' and 'archived' are silently downgraded
  // to a draft.
  if (!userCanManageCartels(req.user)) {
    if (requestedStatus === 'published' || requestedStatus === 'archived') {
      return 'pending_review';
    }
    return VALID_STATUSES.includes(requestedStatus) ? requestedStatus : 'draft';
  }

  // Sufficient permissions: honour the client's choice when valid.
  return VALID_STATUSES.includes(requestedStatus) ? requestedStatus : 'draft';
}

/**
 * Auto-submission to the main site: only fires when the cartel is on a
 * subsite AND published locally AND not yet visible on the main site.
 *   - Drafts / pending_review: no submission (the owner moderates first)
 *   - Already approved (visible_on_main=1): not re-queued; the owner can
 *     withdraw + resubmit by hand to ask for a new review
 */
async function maybeAutoSubmitToMain(cartel) {
  if (!cartel) return cartel;
  if (!cartel.subsite_id) return cartel;
  if (cartel.status !== 'published') return cartel;
  if (cartel.visible_on_main) return cartel;
  if (cartel.submitted_to_main_at) return cartel; // already queued, idempotent
  return await CartelModel.markSubmittedToMain(cartel.id);
}

/**
 * Content fields whose change, on a cartel already approved on the main
 * site, warrants a new review. Non-content fields (local visibility, lat/lng,
 * order…) are deliberately ignored: a cosmetic tweak must not queue a new
 * submission.
 */
const REVALIDATION_FIELDS = [
  'titre', 'titre_en', 'annee', 'description', 'description_en',
  'exhume_par', 'location', 'location_en', 'image_path', 'url_qr', 'imageCredit',
];

function contentChangedForRevalidation(before, after) {
  for (const f of REVALIDATION_FIELDS) {
    if ((before?.[f] ?? '') !== (after?.[f] ?? '')) return true;
  }
  // Categories and detail blocks: structural comparison (arrays)
  if (JSON.stringify(before?.categories ?? []) !== JSON.stringify(after?.categories ?? [])) return true;
  if (JSON.stringify(before?.details_blocks ?? []) !== JSON.stringify(after?.details_blocks ?? [])) return true;
  return false;
}

/**
 * New review after editing a subsite cartel ALREADY approved on the main
 * site. Driven by the `subsite_edit_revalidation` setting:
 *   - 'off'    : do nothing — edits go straight through (legacy behaviour)
 *   - 'strict' : remove from the main site + queue again for superadmin review
 * (A 'soft' mode — stay online + "to be re-checked" flag — is planned but not
 * shipped yet: any value other than 'strict' is treated as 'off'.)
 *
 * Returns `{ cartel, requeued }`: `requeued=true` means a new submission was
 * created (to trigger the superadmin notification).
 */
async function maybeRevalidateAfterEdit(existing, updated) {
  if (!updated || !existing) return { cartel: updated, requeued: false };
  if (!existing.subsite_id) return { cartel: updated, requeued: false };      // not a subsite cartel
  if (!existing.visible_on_main) return { cartel: updated, requeued: false }; // not (yet) approved on the main site
  if (!contentChangedForRevalidation(existing, updated)) return { cartel: updated, requeued: false };

  const policy = (await SettingModel.get('subsite_edit_revalidation')) || 'off';
  if (policy === 'strict') {
    return { cartel: await CartelModel.requeueForMain(updated.id), requeued: true };
  }
  return { cartel: updated, requeued: false };
}

export const CartelController = {

  async getAll(req, res) {
    try {
      // Sees unpublished cartels (any status): superadmin, owner, or an account
      // with "manage cartels". Export-only accounts stay on published cartels
      // (read only). The perimeter is bounded by resolveSubsiteFilter.
      const isAdmin = !!req.user && (req.user.can_manage_admin || req.user.can_manage_team || req.user.can_manage_cartels);
      const { category, search, limit, offset } = req.query;

      const filters = {
        category, search,
        limit:  limit  ? parseInt(limit)  : 5000,
        offset: offset ? parseInt(offset) : 0,
        subsiteFilter: resolveSubsiteFilter(req),
      };

      if (!isAdmin) filters.status = 'published';
      // Always include workshops: the front end needs them to filter the public
      // display of workshop subsites (Library/SubsiteFrise match cartels by
      // workshop membership, not only by subsite_id).
      filters.includeWorkshops = true;

      const cartels = await CartelModel.findAll(filters);
      res.json(cartels.map(c => maskHiddenSubsite(req.user, c)));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  async getOne(req, res) {
    try {
      const filter = resolveSubsiteFilter(req);
      const cartel = await loadCartelInScope(req.params.id, filter);
      // Do not disclose that an out-of-scope cartel exists
      if (!cartel) return res.status(404).json({ error: 'Cartel introuvable' });
      res.json(maskHiddenSubsite(req.user, cartel));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  async create(req, res) {
    try {
      const lengthError = validateFieldLengths(req.body);
      if (lengthError) return res.status(400).json({ error: lengthError });

      const targetSubsiteId = resolveTargetSubsiteId(req);
      const body = sanitizeWorkshopFields(req.body, req.user?.can_manage_admin);
      // The client's status is ignored when the user may not choose it
      // (see resolveCreateStatus). Stops an anonymous visitor posting {status:'published'}.
      body.status = resolveCreateStatus(req, body.status);
      let cartel = await CartelModel.create(
        body,
        req.user?.id ?? null,
        req.submitterIp ?? null,
        targetSubsiteId,
      );
      // Workshop subsite: the new cartel automatically joins the source
      // workshop. Otherwise it would be subsite-owned but invisible in the
      // live view (filtered through workshop_cartels).
      if (req.tenant?.workshop_id) {
        await WorkshopModel.addCartels(req.tenant.workshop_id, [cartel.id]);
      }
      cartel = await maybeAutoSubmitToMain(cartel);

      // Event type: anonymous → submission_pending, otherwise based on status
      let eventType;
      if (!req.user) eventType = 'cartel.submission_pending';
      else if (cartel.status === 'published') eventType = cartel.subsite_id ? 'cartel.subsite_published' : 'cartel.published';
      else if (cartel.status === 'draft') eventType = 'cartel.draft_created';
      else eventType = 'cartel.created';
      dispatch({
        type: eventType, req,
        targetId: cartel.id, subsiteId: cartel.subsite_id ?? null,
        summary: cartel.titre || '(sans titre)',
        payload: { status: cartel.status, anonymous: !req.user },
      });
      res.status(201).json(cartel);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  async update(req, res) {
    try {
      const lengthError = validateFieldLengths(req.body);
      if (lengthError) return res.status(400).json({ error: lengthError });

      const filter = resolveSubsiteFilter(req, { anonymousIsMainFeed: false });
      const existing = await loadCartelInScope(req.params.id, filter);
      if (!existing) return res.status(404).json({ error: 'Cartel introuvable' });

      const isOwner = existing.created_by === req.user.id;
      const isEditor = req.user.can_manage_admin || req.user.can_manage_cartels;
      // Subsite owner: may moderate any cartel attached to their subsite,
      // either directly (subsite_id) or through the source workshop (workshop subsite).
      const isTenantOwnerOfThisCartel = canTenantOwnerEdit(req, existing);
      if (!isOwner && !isEditor && !isTenantOwnerOfThisCartel) {
        return res.status(403).json({ error: 'Non autorisé' });
      }

      let cartel = await CartelModel.update(
        req.params.id,
        sanitizeWorkshopFields(req.body, req.user?.can_manage_admin)
      );
      cartel = await maybeAutoSubmitToMain(cartel);

      // Cartel already approved on the main site + edited → new review depending
      // on the `subsite_edit_revalidation` setting ('strict' = removal + re-queue).
      const revalidation = await maybeRevalidateAfterEdit(existing, cartel);
      cartel = revalidation.cartel;

      // An update that sets the status to "published" is semantically a publication
      const becamePublished = existing.status !== 'published' && cartel.status === 'published';
      dispatch({
        type: becamePublished
          ? (cartel.subsite_id ? 'cartel.subsite_published' : 'cartel.published')
          : 'cartel.updated',
        req,
        targetId: cartel.id, subsiteId: cartel.subsite_id ?? null,
        summary: cartel.titre || '(sans titre)',
        payload: { previousStatus: existing.status, status: cartel.status },
      });

      // Re-queued after editing an approved cartel → notify the superadmin
      // (reuses the subsite → main submission event, already wired to emails).
      if (revalidation.requeued) {
        dispatch({
          type: 'cartel.subsite_submitted',
          req,
          targetId: cartel.id, subsiteId: cartel.subsite_id ?? null,
          summary: cartel.titre || '(sans titre)',
          payload: { reason: 'edited_after_approval' },
        });
      }
      res.json(cartel);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  async setStatus(req, res) {
    try {
      const { status } = req.body;
      if (!VALID_STATUSES.includes(status)) {
        return res.status(400).json({ error: `Statut invalide. Valeurs acceptées: ${VALID_STATUSES.join(', ')}` });
      }

      const filter = resolveSubsiteFilter(req, { anonymousIsMainFeed: false });
      const existing = await loadCartelInScope(req.params.id, filter);
      if (!existing) return res.status(404).json({ error: 'Cartel introuvable' });

      if (status === 'published' && !userCanManageCartels(req.user)) {
        return res.status(403).json({ error: 'Permission can_manage_cartels requise' });
      }

      let cartel = await CartelModel.setStatus(req.params.id, status);
      // Publishing a subsite cartel → send it to the main-site review queue
      cartel = await maybeAutoSubmitToMain(cartel);

      const becamePublished = existing.status !== 'published' && cartel.status === 'published';
      dispatch({
        type: becamePublished
          ? (cartel.subsite_id ? 'cartel.subsite_published' : 'cartel.published')
          : 'cartel.updated',
        req,
        targetId: cartel.id, subsiteId: cartel.subsite_id ?? null,
        summary: cartel.titre || '(sans titre)',
        payload: { previousStatus: existing.status, status: cartel.status },
      });
      res.json(cartel);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  async delete(req, res) {
    try {
      const filter = resolveSubsiteFilter(req, { anonymousIsMainFeed: false });
      const existing = await loadCartelInScope(req.params.id, filter);
      if (!existing) return res.status(404).json({ error: 'Cartel introuvable' });

      const isOwner = existing.created_by === req.user.id;
      // The cartel is already bounded to the account's perimeter by loadCartelInScope,
      // so a cartel manager may delete it within that perimeter.
      const isEditor = req.user.can_manage_admin || req.user.can_manage_cartels;
      const isTenantOwnerOfThisCartel = canTenantOwnerEdit(req, existing);
      if (!isOwner && !isEditor && !isTenantOwnerOfThisCartel) {
        return res.status(403).json({ error: 'Non autorisé' });
      }

      await CartelModel.delete(req.params.id);
      dispatch({
        type: 'cartel.deleted', req,
        targetId: existing.id, subsiteId: existing.subsite_id ?? null,
        summary: existing.titre || '(sans titre)',
        payload: { status: existing.status },
      });
      res.status(204).send();
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  /**
   * Aggregations for the admin Stats page.
   *
   * Available to admins (superadmin or attached to a subsite). The
   * superadmin can filter freely by subsite (?subsiteId=...) or see
   * everything. A subsite admin is pinned to their own perimeter whatever
   * they send in the query, as everywhere else in the app.
   */
  async getStats(req, res) {
    try {
      const isSuperadmin = !!req.user?.can_manage_admin;
      const isTenantAdmin = !!req.user?.home_subsite_id;
      if (!isSuperadmin && !isTenantAdmin) {
        return res.status(403).json({ error: 'Non autorisé' });
      }

      let subsiteFilter;
      if (isSuperadmin) {
        const sub = req.query.subsiteId;
        if (sub === 'main') subsiteFilter = 'main';
        else if (sub && sub !== 'all') subsiteFilter = { id: sub };
        else subsiteFilter = 'none';
      } else {
        subsiteFilter = { id: req.user.home_subsite_id };
      }

      const csv = (v) => (typeof v === 'string' && v.length ? v.split(',').filter(Boolean) : undefined);

      const filters = {
        subsiteFilter,
        categoryIds: csv(req.query.categoryIds),
        statuses:    csv(req.query.statuses),
        createdFrom: req.query.createdFrom || undefined,
        createdTo:   req.query.createdTo   || undefined,
        yearMin:     req.query.yearMin     || undefined,
        yearMax:     req.query.yearMax     || undefined,
        exhumePar:   req.query.exhumePar   || undefined,
        visible:     req.query.visible === 'true' ? true
                   : req.query.visible === 'false' ? false
                   : undefined,
      };

      const stats = await CartelModel.getStats(filters);
      res.json(stats);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  // ── Submission workflow to the main site ───────────────────

  /** A subsite owner submits a published cartel for display on the main site */
  async submitToMain(req, res) {
    try {
      const filter = resolveSubsiteFilter(req, { anonymousIsMainFeed: false });
      const existing = await loadCartelInScope(req.params.id, filter);
      if (!existing) return res.status(404).json({ error: 'Cartel introuvable' });

      // Subsite cartels only, published locally
      if (existing.subsite_id === null) {
        return res.status(400).json({ error: 'Seul un cartel de sous-site peut être soumis au site principal' });
      }
      if (existing.status !== 'published') {
        return res.status(400).json({ error: 'Seul un cartel publié peut être soumis' });
      }

      const isOwnerOfTenant = !!req.user?.can_manage_team && req.user.home_subsite_id === existing.subsite_id;
      const isSuperadmin = !!req.user?.can_manage_admin;
      if (!isOwnerOfTenant && !isSuperadmin) {
        return res.status(403).json({ error: 'Permission can_manage_team requise' });
      }

      const cartel = await CartelModel.markSubmittedToMain(req.params.id);
      dispatch({
        type: 'cartel.subsite_submitted', req,
        targetId: cartel.id, subsiteId: cartel.subsite_id ?? null,
        summary: cartel.titre || '(sans titre)',
        payload: { subsite_id: cartel.subsite_id },
      });
      res.json(cartel);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  /** The owner withdraws a submission (cancels the request or removes an already approved cartel) */
  async withdrawFromMain(req, res) {
    try {
      const filter = resolveSubsiteFilter(req, { anonymousIsMainFeed: false });
      const existing = await loadCartelInScope(req.params.id, filter);
      if (!existing) return res.status(404).json({ error: 'Cartel introuvable' });
      if (existing.subsite_id === null) {
        return res.status(400).json({ error: 'Non applicable aux cartels du site principal' });
      }

      const isOwnerOfTenant = !!req.user?.can_manage_team && req.user.home_subsite_id === existing.subsite_id;
      const isSuperadmin = !!req.user?.can_manage_admin;
      if (!isOwnerOfTenant && !isSuperadmin) {
        return res.status(403).json({ error: 'Permission can_manage_team requise' });
      }

      const cartel = await CartelModel.clearSubmissionToMain(req.params.id);
      dispatch({
        type: 'cartel.subsite_withdrawn', req,
        targetId: cartel.id, subsiteId: cartel.subsite_id ?? null,
        summary: cartel.titre || '(sans titre)',
        payload: { previousStatus: existing.status, wasApproved: !!existing.visible_on_main },
      });
      res.json(cartel);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  /** Superadmin: lists submitted cartels awaiting a decision */
  async listSubmissions(req, res) {
    try {
      const { limit, offset } = req.query;
      const cartels = await CartelModel.findPendingSubmissions({
        limit:  limit  ? parseInt(limit)  : 50,
        offset: offset ? parseInt(offset) : 0,
      });
      res.json(cartels);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  /** Superadmin : approuve un cartel soumis → visible_on_main = 1 */
  async approveSubmission(req, res) {
    try {
      const existing = await CartelModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Cartel introuvable' });
      if (!existing.submitted_to_main_at || existing.subsite_id === null) {
        return res.status(400).json({ error: 'Ce cartel n\'est pas en attente de validation' });
      }
      const cartel = await CartelModel.approveForMain(req.params.id);
      dispatch({
        type: 'cartel.subsite_approved', req,
        targetId: cartel.id, subsiteId: cartel.subsite_id ?? null,
        summary: cartel.titre || '(sans titre)',
      });
      res.json(cartel);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  /** Superadmin: rejects a submission → removes it from the queue */
  async rejectSubmission(req, res) {
    try {
      const existing = await CartelModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Cartel introuvable' });
      if (!existing.submitted_to_main_at || existing.subsite_id === null) {
        return res.status(400).json({ error: 'Ce cartel n\'est pas en attente de validation' });
      }
      const cartel = await CartelModel.clearSubmissionToMain(req.params.id);
      dispatch({
        type: 'cartel.subsite_rejected', req,
        targetId: cartel.id, subsiteId: cartel.subsite_id ?? null,
        summary: cartel.titre || '(sans titre)',
      });
      res.json(cartel);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },
};
