/**
 * pressArticleController.js
 * CRUD for the press articles shown on the public /presse page.
 * Public reads (filtered to is_published=1 for non-admins; admins see
 * everything through optionalAuth).
 * Writes: superadmin (requireAdmin on the routes).
 */
import { PressArticleModel } from '../models/PressArticle.js';
import { dispatchEvent } from '../services/eventDispatcher.js';

// Local helper: fire-and-forget logging (never blocking).
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

export const PressArticleController = {

  async getAll(req, res) {
    try {
      const isAdmin = !!req.user?.can_manage_admin || !!req.user?.can_manage_content;
      const data = await PressArticleModel.findAll({ publishedOnly: !isAdmin });
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async create(req, res) {
    try {
      const created = await PressArticleModel.create(req.body || {});
      dispatch({ type: 'press_article.created', req, targetId: created.id, summary: created.title || created.name || '' });
      res.status(201).json(created);
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  },

  async update(req, res) {
    try {
      const existing = await PressArticleModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Article introuvable' });
      const updated = await PressArticleModel.update(req.params.id, req.body || {});
      dispatch({ type: 'press_article.updated', req, targetId: req.params.id, summary: updated?.title || existing.title || '' });
      res.json(updated);
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  },

  async remove(req, res) {
    try {
      const existing = await PressArticleModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Article introuvable' });
      await PressArticleModel.delete(req.params.id);
      dispatch({ type: 'press_article.deleted', req, targetId: req.params.id, summary: existing.title || '' });
      res.sendStatus(204);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },
};
