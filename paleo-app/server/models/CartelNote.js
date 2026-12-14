/**
 * CartelNote.js — Internal admin notes attached to a cartel.
 *
 * Append-only in practice: deletion is allowed (between trusted admins) but
 * there is no editing. `author_email` is a snapshot kept even when the user
 * is deleted (FK SET NULL on author_id).
 */
import { query } from '../lib/db.js';
import { randomUUID } from 'crypto';

export const CartelNoteModel = {

  async findByCartel(cartelId) {
    const { rows } = await query(
      `SELECT id, cartel_id, author_id, author_email, body, created_at
         FROM cartel_notes
        WHERE cartel_id = ?
        ORDER BY created_at DESC`,
      [cartelId]
    );
    return rows;
  },

  async findById(id) {
    const { rows } = await query(
      `SELECT id, cartel_id, author_id, author_email, body, created_at
         FROM cartel_notes WHERE id = ?`,
      [id]
    );
    return rows[0] || null;
  },

  async create({ cartelId, authorId, authorEmail, body }) {
    const id = randomUUID();
    await query(
      `INSERT INTO cartel_notes (id, cartel_id, author_id, author_email, body)
       VALUES (?, ?, ?, ?, ?)`,
      [id, cartelId, authorId ?? null, authorEmail ?? '', body]
    );
    return this.findById(id);
  },

  async delete(id) {
    await query('DELETE FROM cartel_notes WHERE id = ?', [id]);
  },
};
