import { query } from '../lib/db.js';

/**
 * EventEmailConfig
 * One row per event type. Controls whether an email is sent, to whom, with
 * which subject prefix, and whether the X-Spam header is added.
 * The initial seed lives in schema_mysql.sql (formerly the v8 migration).
 */
export const EventEmailConfigModel = {
  async getAll() {
    const { rows } = await query(
      'SELECT type, enabled, recipient, mark_as_spam, subject_prefix FROM event_email_config ORDER BY type'
    );
    return rows;
  },

  async get(type) {
    const { rows } = await query(
      'SELECT type, enabled, recipient, mark_as_spam, subject_prefix FROM event_email_config WHERE type = ?',
      [type]
    );
    return rows[0] || null;
  },

  /**
   * Updates one configuration (by type). Creates the row if it does not exist.
   * Allowed fields: enabled, recipient, mark_as_spam, subject_prefix.
   */
  async upsert(type, { enabled, recipient, mark_as_spam, subject_prefix }) {
    await query(
      `INSERT INTO event_email_config (type, enabled, recipient, mark_as_spam, subject_prefix)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         enabled        = VALUES(enabled),
         recipient      = VALUES(recipient),
         mark_as_spam   = VALUES(mark_as_spam),
         subject_prefix = VALUES(subject_prefix)`,
      [
        type,
        enabled ? 1 : 0,
        String(recipient || '').slice(0, 255),
        mark_as_spam ? 1 : 0,
        String(subject_prefix || '[Paléo]').slice(0, 64),
      ]
    );
    return this.get(type);
  },

  /**
   * Updates the recipient of EVERY type in a single query.
   * Leaves the other columns alone (enabled, mark_as_spam, subject_prefix are
   * kept). Used by the "apply to all" form.
   * @param {string} recipient
   * @returns {Promise<number>} number of updated rows
   */
  async bulkSetRecipient(recipient) {
    const value = String(recipient || '').slice(0, 255);
    // query() returns { rows: [okPacket] } for an UPDATE
    // (lib/db.js wraps a non-array result into [result]).
    const { rows } = await query(
      'UPDATE event_email_config SET recipient = ?',
      [value]
    );
    return rows[0]?.affectedRows ?? 0;
  },
};
