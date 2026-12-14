/**
 * shopItemController.js
 * CRUD for the links to the external shop (books, games, other) shown on
 * the public shop page.
 * Public reads are filtered to is_published=1 for non-admins; admins see
 * everything through optionalAuth.
 */
import { ShopItemModel } from '../models/ShopItem.js';
import { dispatchEvent } from '../services/eventDispatcher.js';

// Local helper: fire-and-forget logging (never blocking).
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

export const ShopItemController = {

  async getAll(req, res) {
    try {
      const isAdmin = !!req.user?.can_manage_admin || !!req.user?.can_manage_content;
      const data = await ShopItemModel.findAll({ publishedOnly: !isAdmin });
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  async create(req, res) {
    try {
      const created = await ShopItemModel.create(req.body || {});
      dispatch({ type: 'shop_item.created', req, targetId: created.id, summary: created.title || created.name || '' });
      res.status(201).json(created);
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  },

  async update(req, res) {
    try {
      const existing = await ShopItemModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Item introuvable' });
      const updated = await ShopItemModel.update(req.params.id, req.body || {});
      dispatch({ type: 'shop_item.updated', req, targetId: req.params.id, summary: updated?.title || existing.title || '' });
      res.json(updated);
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  },

  async remove(req, res) {
    try {
      const existing = await ShopItemModel.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Item introuvable' });
      await ShopItemModel.delete(req.params.id);
      dispatch({ type: 'shop_item.deleted', req, targetId: req.params.id, summary: existing.title || '' });
      res.sendStatus(204);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },

  /**
   * POST /api/shop-items/:id/checkout-click  (public, no auth)
   * Logs a visitor click on a Stripe payment link. A conversion signal:
   * the platform has NO other trace (the visitor leaves for buy.stripe.com),
   * and a superadmin can hook an email onto this type.
   *
   * Fire-and-forget beacon: answers 204 immediately, without blocking the
   * navigation to Stripe. Only logged for an existing AND published item
   * (bounds log flooding on arbitrary IDs). A click ≠ a purchase: actual
   * conversion stays in the Stripe dashboard.
   */
  async recordCheckoutClick(req, res) {
    try {
      const item = await ShopItemModel.findById(req.params.id);
      // Unknown or unpublished item: silently ignored (204) rather than 404,
      // so the endpoint does not become an existence oracle.
      if (!item || !item.is_published) return res.sendStatus(204);

      const body = req.body || {};
      const variant = String(body.variant || '').trim().slice(0, 120);
      const option  = String(body.option  || '').trim().slice(0, 120);
      const price    = String(body.price   || '').trim().slice(0, 40);
      const url      = String(body.url     || '').trim().slice(0, 512);
      // Visitor IP (reliable through trust proxy): used by the daily digest
      // "this IP clicked x times". Personal data → see the GDPR note in EMAILS.md.
      const ip = req.ip || null;
      // Readable summary in the log: "Title — Papier / À domicile".
      const choice = [variant, option].filter(Boolean).join(' / ');
      const summary = choice ? `${item.title} — ${choice}` : (item.title || '');

      dispatch({
        type: 'shop_item.checkout_click',
        // no req.user (anonymous visitor) → actor null, on purpose
        targetId: item.id,
        summary,
        payload: { title: item.title, category: item.category, variant, option, price, url, ip },
      });
      res.sendStatus(204);
    } catch (e) {
      // A tracking problem must never get in the way of a purchase: swallow it.
      res.sendStatus(204);
    }
  },
};
