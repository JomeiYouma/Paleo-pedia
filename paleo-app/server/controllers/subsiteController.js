/**
 * subsiteController.js
 * Subsite CRUD + management of the associated partners.
 *
 * Create/delete: superadmin only (requireAdmin on the route).
 * Update: superadmin OR subsite owner (can_manage_team +
 *   home_subsite_id === subsite.id). The owner can only edit a subset of
 *   fields (home page content, colour, partners) — the source
 *   (category/workshop) and the slug stay locked.
 */
import { SubsiteModel } from '../models/Subsite.js';
import { dispatchEvent } from '../services/eventDispatcher.js';
import { SUBSITE_VISIBILITIES, canSeeSubsite } from '../lib/subsiteVisibility.js';
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

const SUPERADMIN_EDITABLE = ['name', 'primary_color', 'planet_type', 'visibility', 'content_blocks', 'content_blocks_en', 'slug'];
const OWNER_EDITABLE      = ['primary_color', 'planet_type', 'content_blocks', 'content_blocks_en'];

const invalidVisibility = (v) => v !== undefined && !SUBSITE_VISIBILITIES.includes(v);

export const SubsiteController = {

  async getAll(req, res) {
    try {
      // Admin-only subsites are only shown to those with access
      // (optionalAuth route). Listed / unlisted sorting happens in the front end.
      const list = await SubsiteModel.findAll();
      res.json(list.filter(s => canSeeSubsite(req.user, s)));
    } catch (e) { res.status(500).json({ error: e.message }); }
  },

  async getOne(req, res) {
    try {
      const subsite = await SubsiteModel.findBySlug(req.params.slug);
      if (!subsite || !canSeeSubsite(req.user, subsite)) return res.status(404).json({ error: 'Sous-site introuvable' });
      res.json(subsite);
    } catch (e) { res.status(500).json({ error: e.message }); }
  },

  async create(req, res) {
    try {
      const { slug, name, category_id, workshop_id, primary_color, planet_type, visibility, content_blocks, content_blocks_en, partner_ids, primary_partner_ids } = req.body;
      if (!slug || !name) {
        return res.status(400).json({ error: 'slug et name sont requis' });
      }
      if (invalidVisibility(visibility)) {
        return res.status(400).json({ error: `visibility doit valoir ${SUBSITE_VISIBILITIES.join(', ')}.` });
      }
      // Source = exactly one of the two. Both degenerate cases are rejected.
      const hasCategory = !!category_id;
      const hasWorkshop = !!workshop_id;
      if (hasCategory === hasWorkshop) {
        return res.status(400).json({
          error: 'Le subsite doit être basé sur une catégorie OU un atelier (exactement un des deux).',
        });
      }
      const subsite = await SubsiteModel.create({
        slug, name,
        category_id: hasCategory ? category_id : null,
        workshop_id: hasWorkshop ? workshop_id : null,
        primary_color, planet_type, visibility, content_blocks, content_blocks_en,
      });
      if (partner_ids !== undefined || primary_partner_ids !== undefined) {
        await SubsiteModel.setPartners(subsite.id, {
          partnerIds: Array.isArray(partner_ids) ? partner_ids : [],
          primaryPartnerIds: Array.isArray(primary_partner_ids) ? primary_partner_ids : [],
        });
      }
      const created = await SubsiteModel.findBySlug(subsite.slug);
      dispatch({
        type: 'subsite.created', req,
        targetId: created.id, subsiteId: created.id,
        summary: `${created.name} (${created.slug})`,
        payload: { slug: created.slug, category_id: created.category_id, workshop_id: created.workshop_id, visibility: created.visibility },
      });
      res.status(201).json(created);
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ce slug est déjà utilisé.' });
      res.status(500).json({ error: e.message });
    }
  },

  async update(req, res) {
    try {
      const subsite = await SubsiteModel.findBySlug(req.params.slug);
      if (!subsite) return res.status(404).json({ error: 'Sous-site introuvable' });

      // Permissions: superadmin = everything; owner of the current subsite = subset.
      const isSuperadmin = !!req.user?.can_manage_admin;
      const isOwnerOfThis = !!req.user?.can_manage_team
        && req.user?.home_subsite_id === subsite.id;
      if (!isSuperadmin && !isOwnerOfThis) {
        return res.status(403).json({ error: 'Permission refusée sur ce sous-site.' });
      }
      const allowed = isSuperadmin ? SUPERADMIN_EDITABLE : OWNER_EDITABLE;

      const { partner_ids, primary_partner_ids, ...data } = req.body;
      if (invalidVisibility(data.visibility)) {
        return res.status(400).json({ error: `visibility doit valoir ${SUBSITE_VISIBILITIES.join(', ')}.` });
      }
      const updated = await SubsiteModel.update(req.params.slug, data, allowed);
      // Partners are editable by the superadmin AND the owner (consistent
      // with "manage the home page content").
      if (partner_ids !== undefined || primary_partner_ids !== undefined) {
        await SubsiteModel.setPartners(subsite.id, {
          partnerIds: Array.isArray(partner_ids) ? partner_ids : [],
          primaryPartnerIds: Array.isArray(primary_partner_ids) ? primary_partner_ids : [],
        });
      }
      const fresh = await SubsiteModel.findBySlug(updated.slug);
      dispatch({
        type: 'subsite.updated', req,
        targetId: fresh.id, subsiteId: fresh.id,
        summary: `${fresh.name} (${fresh.slug})`,
      });
      res.json(fresh);
    } catch (e) { res.status(500).json({ error: e.message }); }
  },

  async remove(req, res) {
    try {
      const existing = await SubsiteModel.findBySlug(req.params.slug);
      if (!existing) return res.status(404).json({ error: 'Sous-site introuvable' });
      await SubsiteModel.delete(req.params.slug);
      dispatch({
        type: 'subsite.deleted', req,
        targetId: existing.id, subsiteId: existing.id,
        summary: `${existing.name} (${existing.slug})`,
      });
      res.sendStatus(204);
    } catch (e) { res.status(500).json({ error: e.message }); }
  },
};
