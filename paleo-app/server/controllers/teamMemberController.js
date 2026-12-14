/**
 * teamMemberController.js
 * CRUD for the team members shown on the public "À propos" page.
 *
 * Scoping (v27): each call resolves its scope from req.tenant when present
 * (/s/:slug/team-members route) or from the ?subsiteId=... query for the
 * global superadmin. The default scope (/team-members route without tenant
 * or query) stays the main site's team (subsite_id IS NULL).
 *
 * Permissions:
 *   - Public read (no auth).
 *   - Write: superadmin (any scope) OR owner of the current subsite on the
 *     scoped routes.
 *
 * Note: named "teamMember" rather than "team" to avoid clashing with
 * teamController.js (which manages subsite user accounts).
 */
import { TeamMemberModel } from '../models/TeamMember.js';
import { dispatchEvent } from '../services/eventDispatcher.js';

// Local helper: fire-and-forget logging (never blocking).
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

/** Resolves the target subsite_id:
 *   - req.tenant      → current subsite
 *   - ?subsiteId=...  → superadmin only (ignored otherwise)
 *   - otherwise       → main site (null)
 *  The query string accepts 'all' = everything (superadmin only). */
function resolveScope(req) {
  if (req.tenant) return req.tenant.id;
  if (req.user?.can_manage_admin) {
    const q = req.query?.subsiteId;
    if (q === 'all') return 'all';
    if (q === 'main' || q === null) return null;
    if (q) return q;
  }
  return null;
}

/**
 * True if the user may write in the requested scope (v33 model).
 *   - superadmin: everywhere
 *   - subsite route (/s/:slug): owner OR content manager attached to THAT subsite
 *   - main route: main-site account (home_subsite_id null) with can_manage_content
 */
function canWrite(req) {
  if (req.user?.can_manage_admin) return true;
  if (req.tenant) {
    if (req.tenant.id !== req.user?.home_subsite_id) return false;
    return !!req.user?.can_manage_team || !!req.user?.can_manage_content;
  }
  return req.user?.home_subsite_id == null && !!req.user?.can_manage_content;
}

export const TeamMemberController = {

  async getAll(req, res) {
    try {
      const scope = resolveScope(req);
      // On public scoped routes (anonymous), fall back to the main site's
      // team when the subsite has not configured its own yet. For the admin
      // (explicit read of the subsite's team) there is no fallback, so the
      // real state is not hidden.
      const fallback = !req.user?.can_manage_admin && !req.user?.can_manage_team && !req.user?.can_manage_content;
      res.json(await TeamMemberModel.findAll({ subsiteId: scope, fallbackToMain: fallback }));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async create(req, res) {
    try {
      if (!canWrite(req)) return res.status(403).json({ error: 'Permission refusée' });
      const scope = resolveScope(req);
      // With 'all' (global superadmin outside a tenant), take subsiteId from the body when given, otherwise null.
      const targetSubsite = scope === 'all' ? (req.body?.subsite_id ?? null) : scope;
      const created = await TeamMemberModel.create(req.body || {}, { subsiteId: targetSubsite });
      dispatch({ type: 'team_member.created', req, targetId: created.id, subsiteId: targetSubsite, summary: created.name || '' });
      res.status(201).json(created);
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  },

  async update(req, res) {
    try {
      if (!canWrite(req)) return res.status(403).json({ error: 'Permission refusée' });
      const existing = await TeamMemberModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Membre introuvable' });
      // Cross-tenant guard: an owner cannot edit a member of another subsite.
      if (req.tenant && existing.subsite_id !== req.tenant.id) {
        return res.status(404).json({ error: 'Membre introuvable' });
      }
      const updated = await TeamMemberModel.update(req.params.id, req.body || {});
      dispatch({ type: 'team_member.updated', req, targetId: req.params.id, subsiteId: existing.subsite_id ?? null, summary: updated?.name || existing.name || '' });
      res.json(updated);
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  },

  async remove(req, res) {
    try {
      if (!canWrite(req)) return res.status(403).json({ error: 'Permission refusée' });
      const existing = await TeamMemberModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Membre introuvable' });
      if (req.tenant && existing.subsite_id !== req.tenant.id) {
        return res.status(404).json({ error: 'Membre introuvable' });
      }
      await TeamMemberModel.delete(req.params.id);
      dispatch({ type: 'team_member.deleted', req, targetId: req.params.id, subsiteId: existing.subsite_id ?? null, summary: existing.name || '' });
      res.sendStatus(204);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },
};
