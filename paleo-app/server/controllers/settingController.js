import { SettingModel } from '../models/Setting.js';
import { dispatchEvent } from '../services/eventDispatcher.js';

// Local helper: fire-and-forget logging (never blocking).
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

// Secret settings: their CHANGE is logged, never their value.
const SECRET_KEYS = ['openai_key', 'deepl_key'];

export const SettingController = {

  async getAll(req, res) {
    try {
      const settings = await SettingModel.getAll();
      // Mask full API keys (only presence flags are returned)
      const safe = { ...settings };
      if (safe.openai_key) safe.openai_key_set = true;
      if (safe.deepl_key)  safe.deepl_key_set  = true;
      delete safe.openai_key;
      delete safe.deepl_key;
      res.json(safe);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  /** GET /api/settings/openai-key — admin only, returns the full key */
  async getOpenAIKey(req, res) {
    try {
      const key = await SettingModel.get('openai_key');
      res.json({ openai_key: key || '' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  /** GET /api/settings/deepl-key — admin only, returns the full key */
  async getDeepLKey(req, res) {
    try {
      const key = await SettingModel.get('deepl_key');
      res.json({ deepl_key: key || '' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },

  async updateMany(req, res) {
    try {
      const allowed = [
        'allow_anonymous_submit',
        'max_submissions_per_ip_total',
        'max_submissions_per_ip_window',
        'submission_window_minutes',
        'openai_key',
        'deepl_key',
        'site_primary_partner_ids',
        'site_partner_ids',
        // Review policy when a subsite edits a cartel already approved on the
        // main site: 'off' (legacy) | 'strict' (removal + re-queue).
        // 'soft' (stays online + flag) is planned but not shipped yet.
        'subsite_edit_revalidation',
      ];
      const pairs = {};
      for (const key of allowed) {
        if (key in req.body) pairs[key] = req.body[key];
      }
      if (!Object.keys(pairs).length) {
        return res.status(400).json({ error: 'Aucun paramètre valide fourni' });
      }
      await SettingModel.setMany(pairs);

      // Logging: list the changed keys, masking the value of secret settings
      // (API keys) — only the fact that they changed is recorded.
      const changedKeys = Object.keys(pairs);
      const safeChanged = {};
      for (const k of changedKeys) safeChanged[k] = SECRET_KEYS.includes(k) ? '(modifiée)' : pairs[k];
      dispatch({ type: 'setting.updated', req, summary: changedKeys.join(', '), payload: { changed: safeChanged } });

      const updated = await SettingModel.getAll();
      delete updated.openai_key;
      delete updated.deepl_key;
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },
};
