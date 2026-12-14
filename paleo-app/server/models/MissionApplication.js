/**
 * MissionApplication.js — MySQL model for the applications sent from the
 * public form at the bottom of /participer.
 *
 * An application is just a read-only message from the app's point of view
 * (no editing). The admin reads it through the event log or a future admin
 * page.
 */
import pool from '../lib/db.js';

export const MissionApplicationModel = {

  async create({ name, email, missionId = null, knowledge = null, submitterIp = null }) {
    const id = crypto.randomUUID();
    const cleanName  = (name  || '').trim();
    const cleanEmail = (email || '').trim();
    if (!cleanName)  { const e = new Error('name est requis');  e.status = 400; throw e; }
    if (!cleanEmail) { const e = new Error('email est requis'); e.status = 400; throw e; }

    await pool.query(
      `INSERT INTO mission_applications
        (id, name, email, mission_id, knowledge, submitter_ip)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, cleanName, cleanEmail, missionId, knowledge, submitterIp]
    );
    return this.findById(id);
  },

  async findById(id) {
    const [[row]] = await pool.query('SELECT * FROM mission_applications WHERE id = ?', [id]);
    return row ?? null;
  },

  async findAll({ limit = 200 } = {}) {
    const safeLimit = Math.min(500, Math.max(1, parseInt(limit, 10) || 200));
    const [rows] = await pool.query(
      `SELECT a.*, m.name AS mission_name, m.theme AS mission_theme
         FROM mission_applications a
         LEFT JOIN missions m ON m.id = a.mission_id
        ORDER BY a.created_at DESC
        LIMIT ?`,
      [safeLimit]
    );
    return rows;
  },
};
