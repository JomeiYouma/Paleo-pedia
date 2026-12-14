/**
 * partnerController.js
 * Global partner CRUD with per-subsite isolation:
 *   - Superadmin  : full access, can create mandatory partners
 *   - Tenant admin: sees the public pool + their exclusives, can only
 *                   create/edit their exclusives (owner_subsite_id = home_subsite_id)
 *   - Anonymous   : only sees the public pool
 */
import { PartnerModel } from '../models/Partner.js';
import { dispatchEvent } from '../services/eventDispatcher.js';
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

function resolvePartnerScope(req) {
  if (req.user?.can_manage_admin) return 'all';
  if (req.user?.home_subsite_id) return { id: req.user.home_subsite_id };
  return 'public_pool';
}

function canModifyPartner(req, partner) {
  if (req.user?.can_manage_admin) return true;
  // An account only edits partners in ITS perimeter: owner_subsite_id must
  // equal its home_subsite_id (null = main site pool).
  return partner.owner_subsite_id === (req.user?.home_subsite_id ?? null);
}

/**
 * May create/edit partners (v33 model):
 *   - superadmin
 *   - subsite owner (can_manage_team) → their exclusives
 *   - content manager (can_manage_content) → their perimeter
 *     (main-site account → main pool; subsite account → its exclusives)
 * The exact perimeter is then checked by canModifyPartner.
 */
function canManagePartners(req) {
  if (req.user?.can_manage_admin) return true;
  if (req.user?.can_manage_content) return true;
  return !!req.user?.home_subsite_id && !!req.user?.can_manage_team;
}

export const PartnerController = {

  async getAll(req, res) {
    try {
      const subsiteFilter = resolvePartnerScope(req);
      res.json(await PartnerModel.findAll({ subsiteFilter }));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async getSiteSelection(req, res) {
    try {
      res.json(await PartnerModel.getSiteSelection());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async setSiteSelection(req, res) {
    try {
      const primary_partner_ids = Array.isArray(req.body?.primary_partner_ids) ? req.body.primary_partner_ids : [];
      const partner_ids = Array.isArray(req.body?.partner_ids) ? req.body.partner_ids : [];
      const data = await PartnerModel.setSiteSelection({
        primaryPartnerIds: primary_partner_ids,
        partnerIds: partner_ids,
      });
      dispatch({
        type: 'partner.site_selection_updated', req,
        summary: `${primary_partner_ids.length} à la une · ${partner_ids.length} affichés`,
        payload: { primary_partner_ids, partner_ids },
      });
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async create(req, res) {
    try {
      if (!canManagePartners(req)) {
        return res.status(403).json({ error: 'Non autorisé' });
      }
      const { name, logo_path, url } = req.body;
      if (!name) return res.status(400).json({ error: 'name est requis' });

      const isSuperadmin = !!req.user?.can_manage_admin;
      // Sensitive flags from the body are ignored for non-superadmins
      const is_mandatory = isSuperadmin ? !!req.body.is_mandatory : false;
      const owner_subsite_id = isSuperadmin
        ? (req.body.owner_subsite_id ?? null)
        : (req.user?.home_subsite_id ?? null);

      const created = await PartnerModel.create({
        name, logo_path, url, is_mandatory, owner_subsite_id,
      });
      dispatch({
        type: 'partner.created', req,
        targetId: created.id, subsiteId: created.owner_subsite_id ?? null,
        summary: created.name,
      });
      res.status(201).json(created);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async update(req, res) {
    try {
      if (!canManagePartners(req)) {
        return res.status(403).json({ error: 'Non autorisé' });
      }
      const p = await PartnerModel.findById(req.params.id);
      if (!p) return res.status(404).json({ error: 'Partenaire introuvable' });

      if (!canModifyPartner(req, p)) {
        return res.status(403).json({ error: 'Non autorisé' });
      }

      // Filter out sensitive fields for non-superadmins
      const isSuperadmin = !!req.user?.can_manage_admin;
      const data = { ...req.body };
      if (!isSuperadmin) {
        delete data.is_mandatory;
        delete data.owner_subsite_id;
      }

      const updated = await PartnerModel.update(req.params.id, data);
      dispatch({
        type: 'partner.updated', req,
        targetId: updated.id, subsiteId: updated.owner_subsite_id ?? null,
        summary: updated.name,
      });
      res.json(updated);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async remove(req, res) {
    try {
      if (!canManagePartners(req)) {
        return res.status(403).json({ error: 'Non autorisé' });
      }
      const p = await PartnerModel.findById(req.params.id);
      if (!p) return res.status(404).json({ error: 'Partenaire introuvable' });

      if (!canModifyPartner(req, p)) {
        return res.status(403).json({ error: 'Non autorisé' });
      }

      await PartnerModel.delete(req.params.id);
      dispatch({
        type: 'partner.deleted', req,
        targetId: p.id, subsiteId: p.owner_subsite_id ?? null,
        summary: p.name,
      });
      res.sendStatus(204);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },
};
