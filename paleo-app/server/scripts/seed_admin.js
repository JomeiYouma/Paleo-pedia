import 'dotenv/config';
import { UserModel } from '../models/User.js';

// Creates the initial superadmin account.
//
// Hardening: no more hard-coded "admin" password. SEED_ADMIN_EMAIL /
// SEED_ADMIN_PASSWORD are read from the environment.
//   - In production: SEED_ADMIN_PASSWORD is MANDATORY (8+ characters).
//     The script refuses to create an account with a default password.
//   - In development: falls back to admin@paleo.local / "admin" (with a
//     loud warning), so local setup is not slowed down.
async function seedAdmin() {
  const isProd = process.env.NODE_ENV === 'production';
  const email = process.env.SEED_ADMIN_EMAIL || 'admin@paleo.local';
  const password = process.env.SEED_ADMIN_PASSWORD || (isProd ? null : 'admin');

  if (!password) {
    console.error('❌ SEED_ADMIN_PASSWORD is not set.');
    console.error('   In production, the admin account cannot be created with a default password.');
    console.error('   Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (8+ characters) in .env, then run again.');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('❌ SEED_ADMIN_PASSWORD is too short (8 characters minimum).');
    process.exit(1);
  }

  try {
    const existing = await UserModel.findByEmail(email);
    if (existing) {
      console.log(`Admin user already exists (${email})`);
    } else {
      await UserModel.create({
        email,
        password,
        role: 'superadmin',
        // Superadmin: general administration implicitly grants every
        // capability (see the guard logic), no need to set them here.
        can_manage_admin: true,
      });
      console.log(`✅ Admin user created (${email})`);
      if (!process.env.SEED_ADMIN_PASSWORD) {
        console.warn('⚠️  Default "admin" password used (development). NEVER use it in production.');
      }
    }
    process.exit(0);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}

seedAdmin();
