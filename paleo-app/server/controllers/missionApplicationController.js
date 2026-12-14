/**
 * missionApplicationController.js
 * Public submission of the mission application form (bottom of
 * /participer). Simple validation + anti-bot honeypot, then dispatchEvent
 * to log + notify by email.
 */
import { MissionApplicationModel } from '../models/MissionApplication.js';
import { MissionModel }            from '../models/Mission.js';
import { dispatchEvent }           from '../services/eventDispatcher.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const MissionApplicationController = {

  async create(req, res) {
    try {
      const body = req.body || {};

      // Honeypot: a human does not fill in this hidden field.
      if (typeof body.website === 'string' && body.website.trim() !== '') {
        return res.status(400).json({ error: 'Requête invalide.' });
      }

      const name      = (body.name || '').trim();
      const email     = (body.email || '').trim();
      const missionId = body.mission_id || null;
      const knowledge = (body.knowledge || '').trim() || null;

      if (!name)  return res.status(400).json({ error: 'Le nom est requis.' });
      if (!email) return res.status(400).json({ error: "L'e-mail est requis." });
      if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'E-mail invalide.' });
      if (name.length > 255 || email.length > 255) return res.status(400).json({ error: 'Champs trop longs.' });
      if (knowledge && knowledge.length > 5000)    return res.status(400).json({ error: 'Message trop long (5000 caractères max).' });

      // When a mission is given, fetch its name for the log summary.
      let missionName = null;
      if (missionId) {
        const mission = await MissionModel.findById(missionId);
        if (mission) missionName = mission.name;
      }

      const ip = req.ip || null;
      const created = await MissionApplicationModel.create({
        name, email, missionId, knowledge, submitterIp: ip,
      });

      // Fire-and-forget: log + optional email
      dispatchEvent({
        type: 'mission_application.created',
        actorEmail: email,
        targetId: created.id,
        summary: missionName ? `${name} → ${missionName}` : name,
        payload: {
          name,
          email,
          mission_id: missionId,
          mission_name: missionName,
          knowledge,
        },
      }).catch(() => { /* swallow */ });

      // Do not send back the full row (PII), just an acknowledgement.
      res.status(201).json({ ok: true, id: created.id });
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  },

  async list(req, res) {
    try {
      const data = await MissionApplicationModel.findAll({ limit: req.query.limit });
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },
};
