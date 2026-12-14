/**
 * translateController.js
 * POST /api/translate       — Translates a cartel FR↔EN with OpenAI or DeepL.
 * POST /api/translate/bulk  — Translates a selection of cartels into any
 *                             language (translated timeline). OpenAI only.
 * Admin routes (token required).
 */

import { translateCartel, translateCartelToLanguage, translateLabelsAndCategories, translateFields } from '../services/translationService.js';
import { CartelModel } from '../models/Cartel.js';
import { resolveCartelExportScope, cartelMatchesExportScope } from '../middleware/tenant.js';

export const TranslateController = {
  /**
   * POST /api/translate/fields
   * Generic endpoint translating a set of FR↔EN fields, used by the content
   * manager (team, press, prestations, shop).
   * Body: { fields: { key: text, ... }, target: 'en' | 'fr' }
   * Returns: { key: translated, ... }
   */
  async translateFields(req, res) {
    try {
      const { fields, target } = req.body || {};
      if (!fields || typeof fields !== 'object') {
        return res.status(400).json({ error: 'Champ `fields` requis (objet clé/valeur).' });
      }
      const normalizedTarget = target === 'fr' ? 'fr' : 'en';
      const out = await translateFields(fields, { target: normalizedTarget });
      res.json(out);
    } catch (err) {
      const status = err.message.includes('Clé API non configurée') ? 503 : 500;
      res.status(status).json({ error: err.message });
    }
  },

  async translate(req, res) {
    try {
      const { titre, description, location, target } = req.body;
      if (!titre && !description) {
        return res.status(400).json({ error: 'Champs titre ou description requis.' });
      }
      const normalizedTarget = target === 'fr' ? 'fr' : 'en';
      const translations = await translateCartel(
        { titre, description, location },
        { target: normalizedTarget }
      );
      res.json(translations);
    } catch (err) {
      // Do not crash the app when the key is missing: answer a clear 503
      const status = err.message.includes('Clé API non configurée') ? 503 : 500;
      res.status(status).json({ error: err.message });
    }
  },

  /**
   * POST /api/translate/bulk
   * Body: { ids: string[], sourceLang: 'fr'|'en', targetLanguage: string }
   * Returns: { translations: [{ id, titre, description, location }] }
   * Order follows the order of the received ids. Unknown ids are ignored.
   */
  async bulkTranslate(req, res) {
    try {
      const { ids, sourceLang, targetLanguage } = req.body || {};
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ error: 'Liste d\'IDs requise.' });
      }
      if (!targetLanguage || !String(targetLanguage).trim()) {
        return res.status(400).json({ error: 'Langue cible requise.' });
      }
      const normalizedSource = sourceLang === 'en' ? 'en' : 'fr';

      // Load the cartels once, STAYING within the account's perimeter
      // (v33 model): out-of-perimeter ids are silently dropped so another
      // subsite's cartels are not exposed.
      const scope = resolveCartelExportScope(req);
      const cartels = (await Promise.all(ids.map(id => CartelModel.findById(id))))
        .filter(Boolean)
        .filter(c => cartelMatchesExportScope(c, scope));

      // Translate with limited parallelism (5 at a time so the API is not saturated)
      const translations = [];
      const concurrency = 5;
      for (let i = 0; i < cartels.length; i += concurrency) {
        const slice = cartels.slice(i, i + concurrency);
        const results = await Promise.all(slice.map(async (c) => {
          // If the source language is EN, read the _en fields, otherwise the FR ones.
          // `annee` has no _en variant (single database field) — OpenAI handles
          // roman/arabic numerals + "siècle/century" → target language.
          const fields = normalizedSource === 'en'
            ? {
                titre:       c.titre_en       || c.titre       || '',
                annee:       c.annee          || '',
                description: c.description_en || c.description || '',
                location:    c.location_en    || c.location    || '',
              }
            : {
                titre:       c.titre       || '',
                annee:       c.annee       || '',
                description: c.description || '',
                location:    c.location    || '',
              };
          const out = await translateCartelToLanguage(fields, {
            sourceLang: normalizedSource,
            targetLanguageName: String(targetLanguage).trim(),
          });
          return { id: c.id, ...out };
        }));
        translations.push(...results);
      }

      // UI labels + unique categories translated in one extra call, so
      // generatePdf can show "Exhumé par", "Catégories", category names,
      // etc. in the target language.
      const sourceLabels = normalizedSource === 'en'
        ? { moreText: 'Read more', exhumeText: 'Exhumed by', catText: 'Categories', creditText: 'Image source', unknownText: 'Unknown' }
        : { moreText: 'Pour aller plus loin', exhumeText: 'Exhumé par', catText: 'Catégories', creditText: 'Source image', unknownText: 'Inconnu' };

      const catKey = normalizedSource === 'en' ? 'categories_en' : 'categories';
      const uniqueCats = [...new Set(
        cartels.flatMap(c => (Array.isArray(c[catKey]) ? c[catKey] : c.categories) || [])
               .filter(Boolean)
      )];

      let labels = sourceLabels;
      let categoryMap = {};
      try {
        const localized = await translateLabelsAndCategories({
          labels: sourceLabels,
          categories: uniqueCats,
          sourceLang: normalizedSource,
          targetLanguageName: String(targetLanguage).trim(),
        });
        labels = { ...sourceLabels, ...localized.labels };
        uniqueCats.forEach((src, i) => {
          if (localized.categories[i]) categoryMap[src] = localized.categories[i];
        });
      } catch (e) {
        // If label translation fails, the export still goes ahead with the
        // source labels.
        console.warn('[translate.bulk] label/category translation failed, using source:', e.message);
      }

      res.json({ translations, labels, categoryMap });
    } catch (err) {
      const status = err.message.includes('Clé API non configurée') ? 503 : 500;
      res.status(status).json({ error: err.message });
    }
  },
};
