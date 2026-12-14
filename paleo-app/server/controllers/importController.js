/**
 * importController.js
 * POST /api/import — Imports a ZIP containing cartels.json + images.
 *
 * The ZIP must be laid out as:
 *   cartels.json          (array of cartels)
 *   images/photo.jpg      (optional, path matching image_path in the JSON)
 *   or just photo.jpg     (at the root, same name as image_path)
 *
 * Images are extracted and saved into UPLOADS_DIR.
 * Each cartel is inserted with status='draft'.
 */

import multer from 'multer';
import JSZip from 'jszip';
import path from 'path';
import fs from 'fs';
import { CartelModel } from '../models/Cartel.js';
import { UPLOADS_DIR } from './uploadController.js';
import { dispatchEvent } from '../services/eventDispatcher.js';

// Local helper: fire-and-forget logging (never blocking).
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

// In-memory multer to receive the ZIP
const zipUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024 }, // 200 Mo
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/zip' || file.originalname.endsWith('.zip')) cb(null, true);
    else cb(new Error('Seuls les fichiers .zip sont acceptés'));
  },
}).single('archive');

export const ImportController = {
  /** Middleware multer */
  middleware: zipUpload,

  async importZip(req, res) {
    if (!req.file) {
      return res.status(400).json({ error: 'Aucun fichier ZIP reçu.' });
    }

    let zip;
    try {
      zip = await JSZip.loadAsync(req.file.buffer);
    } catch {
      return res.status(400).json({ error: 'Fichier ZIP invalide ou corrompu.' });
    }

    // Read cartels.json
    const jsonFile = zip.file('cartels.json');
    if (!jsonFile) {
      return res.status(400).json({ error: 'Le ZIP doit contenir un fichier cartels.json à la racine.' });
    }

    let cartelsData;
    try {
      const raw = await jsonFile.async('string');
      cartelsData = JSON.parse(raw);
      if (!Array.isArray(cartelsData)) throw new Error('cartels.json doit être un Array');
    } catch (e) {
      return res.status(400).json({ error: 'cartels.json invalide : ' + e.message });
    }

    // Extract the images from the ZIP into UPLOADS_DIR
    const imageMap = {}; // originalName → savedFilename
    const imageFiles = Object.entries(zip.files).filter(([name, f]) =>
      !f.dir && /\.(jpg|jpeg|png|webp|gif|svg)$/i.test(name)
    );

    for (const [zipPath, zipEntry] of imageFiles) {
      const originalName = path.basename(zipPath);
      const ext  = path.extname(originalName).toLowerCase();
      const savedName = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`;
      const destPath  = path.join(UPLOADS_DIR, savedName);
      const buf = await zipEntry.async('nodebuffer');
      fs.writeFileSync(destPath, buf);
      imageMap[originalName] = savedName;
      // Also index by full path (e.g. "images/photo.jpg" → "photo.jpg")
      imageMap[zipPath] = savedName;
    }

    // Insert the cartels
    const results = { created: 0, errors: [] };
    const userId  = req.user?.id ?? null;

    for (const [idx, raw] of cartelsData.entries()) {
      try {
        // Resolve the image: look it up in imageMap by basename or full path
        let imagePath = raw.image_path || '';
        const imgBasename = path.basename(imagePath);
        if (imageMap[imagePath])  imagePath = `/api/images/${imageMap[imagePath]}`;
        else if (imageMap[imgBasename]) imagePath = `/api/images/${imageMap[imgBasename]}`;

        await CartelModel.create(
          {
            titre:          raw.titre          || raw.title || `Cartel importé ${idx + 1}`,
            titre_en:       raw.titre_en       || raw.title_en || '',
            annee:          raw.annee          || raw.year   || '',
            description:    raw.description    || '',
            description_en: raw.description_en || '',
            exhume_par:     raw.exhume_par     || raw.exhume || '',
            location:       raw.location       || '',
            location_en:    raw.location_en    || '',
            lat:            raw.lat            ?? null,
            lng:            raw.lng            ?? null,
            url_qr:         raw.url_qr         || '',
            image_path:     imagePath,
            status:         'draft',
            visible:        false,
            category_ids:   [], // Categories can be re-linked by hand
          },
          userId
        );
        results.created++;
      } catch (e) {
        results.errors.push({ index: idx, titre: raw.titre, error: e.message });
      }
    }

    // A single summary event per import (rather than one per cartel, which
    // would flood the log during a bulk import).
    dispatch({
      type: 'cartel.imported', req,
      summary: `${results.created} cartel(s) importé(s)`,
      payload: { created: results.created, errors: results.errors.length, total: cartelsData.length },
    });

    res.status(201).json({
      message: `Import terminé : ${results.created} cartel(s) créé(s).`,
      ...results,
    });
  },
};
