/**
 * eventLogController.js
 * Admin routes:
 *   GET    /api/logs                  → paginated, filterable list
 *   GET    /api/logs/types            → distinct types present (UI filter)
 *   GET    /api/logs/email-config     → email configuration per type
 *   PATCH  /api/logs/email-config/:type → change one type's configuration
 *
 * Every route is superadmin only (requireAdmin).
 */

import { EventLogModel }         from '../models/EventLog.js';
import { EventEmailConfigModel } from '../models/EventEmailConfig.js';
import { dispatchEvent }         from '../services/eventDispatcher.js';
import { getDigestConfig, setDigestConfig } from '../services/clickDigest.js';

// Local helper: fire-and-forget logging (never blocking).
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

export const EventLogController = {
  async list(req, res) {
    try {
      const { type, types, actorId, subsiteId, q, since, limit, offset } = req.query;
      // Accepts type=foo OR types=foo,bar
      let typeList;
      if (type) typeList = [type];
      else if (types) typeList = String(types).split(',').map(s => s.trim()).filter(Boolean);

      const result = await EventLogModel.list({
        types: typeList,
        actorId,
        subsiteId,
        q,
        since,
        limit: limit ? parseInt(limit, 10) : 100,
        offset: offset ? parseInt(offset, 10) : 0,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  async distinctTypes(req, res) {
    try {
      const types = await EventLogModel.distinctTypes();
      res.json({ types });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  async listEmailConfig(req, res) {
    try {
      const items = await EventEmailConfigModel.getAll();
      res.json({ items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  async updateEmailConfig(req, res) {
    try {
      const { type } = req.params;
      if (!type) return res.status(400).json({ error: 'Type requis.' });
      const updated = await EventEmailConfigModel.upsert(type, {
        enabled:        !!req.body.enabled,
        recipient:      req.body.recipient ?? '',
        mark_as_spam:   !!req.body.mark_as_spam,
        subject_prefix: req.body.subject_prefix ?? '[Paléo]',
      });
      dispatch({ type: 'event_email_config.updated', req, summary: type, payload: { enabled: !!req.body.enabled, recipient: req.body.recipient ?? '', mark_as_spam: !!req.body.mark_as_spam } });
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  /**
   * PATCH /api/logs/email-config
   * Body: { recipient: string }
   * Updates the recipient of EVERY type in a single UPDATE.
   * The other columns (enabled, mark_as_spam, subject_prefix) are kept.
   */
  async bulkUpdateRecipient(req, res) {
    try {
      const recipient = String(req.body?.recipient ?? '').trim();
      // No strict server-side email validation: empty is allowed
      // (= remove the recipient everywhere) and the mailer deals with it.
      const affected = await EventEmailConfigModel.bulkSetRecipient(recipient);
      dispatch({ type: 'event_email_config.updated', req, summary: 'destinataire global', payload: { recipient, affected } });
      const items = await EventEmailConfigModel.getAll();
      res.json({ affected, items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  /**
   * GET /api/logs/click-digest
   * Configuration of the daily shop click digest (settings, not an event type).
   */
  async getClickDigest(req, res) {
    try {
      const cfg = await getDigestConfig();
      res.json({ enabled: cfg.enabled, recipient: cfg.recipient, lastSent: cfg.lastSent });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  /**
   * PATCH /api/logs/click-digest  Body: { enabled?:boolean, recipient?:string }
   */
  async updateClickDigest(req, res) {
    try {
      const patch = {};
      if ('enabled' in req.body)   patch.enabled = !!req.body.enabled;
      if ('recipient' in req.body) patch.recipient = String(req.body.recipient ?? '').trim();
      const cfg = await setDigestConfig(patch);
      dispatch({ type: 'setting.updated', req, summary: 'récap quotidien clics boutique', payload: { enabled: cfg.enabled, recipient: cfg.recipient } });
      res.json({ enabled: cfg.enabled, recipient: cfg.recipient, lastSent: cfg.lastSent });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },
};
