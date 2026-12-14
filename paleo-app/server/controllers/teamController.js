/**
 * teamController.js
 * Team management scoped to one subsite (/api/s/:slug/users).
 *
 * Security rules:
 *   - Actions allowed for: superadmin (can_manage_admin) OR
 *     the subsite owner (can_manage_team && home_subsite_id === req.tenant.id)
 *   - An owner can NOT create or promote a superadmin (can_manage_admin)
 *   - An owner can NOT move a user to another subsite
 *   - An owner can NOT edit/delete a superadmin
 *   - Managed users must have home_subsite_id === req.tenant.id
 */
import { z } from 'zod';
import { UserModel } from '../models/User.js';
import { dispatchEvent } from '../services/eventDispatcher.js';
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

const CreateSchema = z.object({
  email:    z.string().email('Email invalide'),
  password: z.string().min(8, 'Mot de passe : 8 caractères minimum'),
});

// v33 permissions an owner may grant to their members. Deliberately WITHOUT
// can_manage_admin (an owner does not create superadmins) or home_subsite_id
// (no cross-subsite moves) — see the guard in update().
const UpdateSchema = z.object({
  can_manage_cartels:    z.boolean().optional(),
  can_export_cartels:    z.boolean().optional(),
  can_export_translated: z.boolean().optional(),
  can_manage_content:    z.boolean().optional(),
  can_manage_team:       z.boolean().optional(),
  role:                  z.enum(['contributor', 'editor', 'admin', 'superadmin']).optional(),
}).strict();

const PasswordSchema = z.object({
  new_password: z.string().min(8, 'Nouveau mot de passe : 8 caractères minimum'),
}).strict();

function isAllowed(req) {
  if (!req.user || !req.tenant) return false;
  if (req.user.can_manage_admin) return true;
  return !!req.user.can_manage_team && req.user.home_subsite_id === req.tenant.id;
}

export const TeamController = {

  async list(req, res) {
    try {
      if (!isAllowed(req)) return res.status(403).json({ error: 'Non autorisé' });
      const users = await UserModel.findBySubsite(req.tenant.id);
      res.json(users);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async create(req, res) {
    try {
      if (!isAllowed(req)) return res.status(403).json({ error: 'Non autorisé' });

      const parsed = CreateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }
      const { email, password } = parsed.data;

      const existing = await UserModel.findByEmail(email);
      if (existing) return res.status(409).json({ error: 'Email déjà utilisé' });

      const user = await UserModel.create({
        email,
        password,
        role:                  'contributor',
        // Default: may manage the cartels of their subsite. The rest is set
        // later with the toggles. An owner never creates a superadmin.
        can_manage_cartels:    true,
        can_export_cartels:    false,
        can_export_translated: false,
        can_manage_content:    false,
        can_manage_admin:      false,
        can_manage_team:       false,
        home_subsite_id:       req.tenant.id,
      });

      const { password_hash, ...safe } = user;
      dispatch({
        type: 'user.assigned_subsite', req,
        targetId: user.id, subsiteId: req.tenant.id,
        summary: user.email,
        payload: { home_subsite_id: req.tenant.id, slug: req.tenant.slug },
      });
      res.status(201).json(safe);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async update(req, res) {
    try {
      if (!isAllowed(req)) return res.status(403).json({ error: 'Non autorisé' });

      const target = await UserModel.findById(req.params.id);
      if (!target) return res.status(404).json({ error: 'Utilisateur introuvable' });
      // Do not disclose that users outside the tenant exist
      if (target.home_subsite_id !== req.tenant.id) {
        return res.status(404).json({ error: 'Utilisateur introuvable' });
      }
      // An owner does not touch a superadmin
      if (target.can_manage_admin && !req.user.can_manage_admin) {
        return res.status(403).json({ error: 'Non autorisé à modifier un superadmin' });
      }

      const parsed = UpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }

      const updated = await UserModel.update(req.params.id, parsed.data);
      const { password_hash, ...safe } = updated;
      dispatch({
        type: 'user.updated', req,
        targetId: updated.id, subsiteId: req.tenant.id,
        summary: updated.email,
        payload: { changed: parsed.data },
      });
      res.json(safe);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  /** PATCH /api/s/:slug/users/:id/password — owner/superadmin resets the password of a subsite member. */
  async setPassword(req, res) {
    try {
      if (!isAllowed(req)) return res.status(403).json({ error: 'Non autorisé' });

      const target = await UserModel.findById(req.params.id);
      if (!target) return res.status(404).json({ error: 'Utilisateur introuvable' });
      if (target.home_subsite_id !== req.tenant.id) {
        return res.status(404).json({ error: 'Utilisateur introuvable' });
      }
      if (target.can_manage_admin && !req.user.can_manage_admin) {
        return res.status(403).json({ error: 'Non autorisé à modifier un superadmin' });
      }

      const parsed = PasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }
      await UserModel.updatePassword(target.id, parsed.data.new_password);
      dispatch({
        type: 'user.password_reset', req,
        targetId: target.id, subsiteId: req.tenant.id,
        summary: target.email,
      });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async remove(req, res) {
    try {
      if (!isAllowed(req)) return res.status(403).json({ error: 'Non autorisé' });

      const target = await UserModel.findById(req.params.id);
      if (!target) return res.status(404).json({ error: 'Utilisateur introuvable' });
      if (target.home_subsite_id !== req.tenant.id) {
        return res.status(404).json({ error: 'Utilisateur introuvable' });
      }
      if (target.can_manage_admin && !req.user.can_manage_admin) {
        return res.status(403).json({ error: 'Non autorisé à supprimer un superadmin' });
      }
      if (target.id === req.user.id) {
        return res.status(400).json({ error: 'Impossible de supprimer votre propre compte depuis cette interface' });
      }

      await UserModel.delete(req.params.id);
      dispatch({
        type: 'user.deleted', req,
        targetId: target.id, subsiteId: req.tenant.id,
        summary: target.email,
      });
      res.sendStatus(204);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },
};
