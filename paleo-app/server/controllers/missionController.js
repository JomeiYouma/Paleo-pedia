/**
 * missionController.js
 * CRUD for the missions shown on the public /participer page.
 * Public reads (filtered to is_published=1 for non-admins; admins see
 * everything through optionalAuth).
 * Writes: superadmin (requireAdmin on the routes).
 */
import { MissionModel } from '../models/Mission.js';
import { dispatchEvent } from '../services/eventDispatcher.js';

// Local helper: fire-and-forget logging (never blocking).
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

export const MissionController = {

  async getAll(req, res) {
    try {
      const isAdmin = !!req.user?.can_manage_admin || !!req.user?.can_manage_content;
      const data = await MissionModel.findAll({ publishedOnly: !isAdmin });
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async create(req, res) {
    try {
      const created = await MissionModel.create(req.body || {});
      dispatch({ type: 'mission.created', req, targetId: created.id, summary: created.title || created.name || '' });
      res.status(201).json(created);
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  },

  async update(req, res) {
    try {
      const existing = await MissionModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Mission introuvable' });
      const updated = await MissionModel.update(req.params.id, req.body || {});
      dispatch({ type: 'mission.updated', req, targetId: req.params.id, summary: updated?.title || updated?.name || existing.title || existing.name || '' });
      res.json(updated);
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  },

  async remove(req, res) {
    try {
      const existing = await MissionModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Mission introuvable' });
      await MissionModel.delete(req.params.id);
      dispatch({ type: 'mission.deleted', req, targetId: req.params.id, summary: existing.title || existing.name || '' });
      res.sendStatus(204);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },
};
