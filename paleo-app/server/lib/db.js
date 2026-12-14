import mysql from 'mysql2/promise';
import 'dotenv/config';

// Two configuration modes are supported:
//   1. DATABASE_URL="mysql://user:pass@host:port/db"  (single variable)
//   2. DB_HOST + DB_PORT + DB_NAME + DB_USER + DB_PASSWORD (separate variables)
//      → useful when special characters in the password do not survive URL encoding
const poolConfig = process.env.DATABASE_URL
  ? {
      uri: process.env.DATABASE_URL,
    }
  : {
      host:     process.env.DB_HOST     || 'localhost',
      port:     parseInt(process.env.DB_PORT || '3306', 10),
      database: process.env.DB_NAME,
      user:     process.env.DB_USER,
      password: process.env.DB_PASSWORD,
    };

const pool = mysql.createPool({
  ...poolConfig,
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  timezone: 'Z',
});

/** Runs a parameterised query (use ? as placeholders) */
export async function query(text, params = []) {
  const start = Date.now();
  const [rows] = await pool.query(text, params);
  if (process.env.NODE_ENV === 'development') {
    console.log(`[SQL] ${text.slice(0, 60)}... (${Date.now() - start}ms)`);
  }
  return { rows: Array.isArray(rows) ? rows : [rows] };
}

/** Provides a client for transactions */
export async function getClient() {
  const conn = await pool.getConnection();
  return {
    query: async (text, params = []) => {
      const [rows] = await conn.query(text, params);
      return { rows: Array.isArray(rows) ? rows : [rows] };
    },
    release: () => conn.release(),
  };
}

export default pool;
