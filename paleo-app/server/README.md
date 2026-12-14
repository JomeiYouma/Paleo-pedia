# paleo-app — server

REST API (Express 4, ES modules) and static file server for the Paléo application. In
production the same process also serves the Vite build (`../dist`) for every domain.

## Stack

- **Node.js** (ESM) + Express 4
- **MySQL / MariaDB** through `mysql2` (connection pool in `lib/db.js`); no ORM, plain SQL in `models/`
- **JWT** authentication (`lib/jwt.js`); permissions are carried in the token (see [`../docs/PERMISSIONS.md`](../docs/PERMISSIONS.md))
- multer for uploads, nodemailer for emails, OpenAI / DeepL for machine translation

## Running

The server is started from `paleo-app/` (it reads `paleo-app/.env` through `dotenv`):

```bash
cd paleo-app
npm run dev:backend    # node --watch server/server.js, port 3001 by default
npm start              # production mode (NODE_ENV=production), also serves dist/
```

Database bootstrap, environment variables and the overall layout are described in
[`../README.md`](../README.md).

## Layout

| Path | Content |
|---|---|
| `server.js` | Entry point: security headers, host-based dispatch (legacy 301/410 redirects, per-domain robots/sitemap, Open Graph injection), `/api` mount, `/api/images` static uploads, `/ARVR_musee` AR files, SPA fallback |
| `routes/index.js` | Every API route and the guards applied to it |
| `controllers/` | One controller per resource |
| `models/` | SQL access per table |
| `middleware/` | `auth.js` (authentication + capability guards), `tenant.js` (subsite perimeter), `loginGuard.js` / `uploadGuard.js` / `submissionGuard.js` (in-memory rate limits) |
| `lib/` | `db.js`, `jwt.js`, `socialMeta.js` (Open Graph), `subsiteVisibility.js` |
| `services/` | `mailer.js`, `eventDispatcher.js`, `emailTemplates.js`, `translationService.js`, `clickDigest.js` |
| `schema_mysql.sql`, `migration_vNN_*.sql` | Canonical schema (v2 → v15) and later idempotent migrations |
| `scripts/` | CLI helpers, see below |
| `uploads/` | Legacy upload folder, still served under `/api/images` as a fallback; new uploads go to `UPLOADS_DIR` |

## API overview

All routes are prefixed with `/api`. Guards: `authenticate` (valid JWT required),
`optionalAuth` (anonymous allowed, token read if present), `requireAdmin`
(`can_manage_admin`), and capability guards (`requireManageCartels`, `requireExport`,
`requireExportTranslated`, `requireTranslateFields`, `requireManageContentMain`).
The authoritative list is `routes/index.js`.

| Area | Routes |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/register` (disabled unless `ALLOW_PUBLIC_REGISTRATION=true`), `GET /auth/me`, `POST /auth/change-password` |
| Cartels | `GET/POST /cartels`, `GET/PATCH/DELETE /cartels/:id`, `PATCH /cartels/:id/status`, `GET /cartels/stats`, `/cartels/:id/notes` |
| Moderation | `GET /submissions`, `POST /submissions/:id/approve`, `POST /submissions/:id/reject` |
| Subsites | `GET/POST /subsites`, `GET/PATCH/DELETE /subsites/:slug`; scoped routes under `/s/:slug/*` (cartels, submit/withdraw to the main timeline, users, team members) |
| Taxonomy | `/categories`, `/workshops` (+ `/workshops/:id/cartels`) |
| Content | `/partners`, `/team-members`, `/press-articles`, `/missions`, `/prestations`, `/shop-items` (+ public `POST /shop-items/:id/checkout-click` beacon) |
| Public forms | `POST /contact-messages`, `POST /mission-applications`, `POST /newsletter/subscribe` |
| Admin | `/users`, `/settings`, `/logs` (event log, email config, click digest), `POST /import` (ZIP) |
| Tools | `POST /upload`, `POST /translate`, `/translate/bulk`, `/translate/fields`, `GET /export`, `GET /export/image-check` |

Cartel statuses: `draft` → `pending_review` → `published` → `archived`.

## Scripts

Run from `paleo-app/`; all of them read `.env`.

| Script | Purpose |
|---|---|
| `node server/scripts/run_migration.js <file.sql>` | Apply a SQL file to the configured database |
| `node server/scripts/seed_admin.js` | Create the first superadmin (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`; mandatory in production) |
| `node server/scripts/seed-content.js` | Import `../seed-content/` (team, press, prestations, shop) and copy its images to `UPLOADS_DIR` |
| `node server/scripts/test_smtp.js <to>` | Check SMTP settings and send a test email |
| `node server/scripts/preview_emails.js [--send <to>]` | Render the dedicated email templates |
| `node server/scripts/send_click_digest.js [--hours=24] [--to=email]` | Send the shop click digest by hand |
| `node server/scripts/verify_event_tables.js` | Check the event log tables and their seed |
| `node server/scripts/smoke_event_dispatcher.js` | Smoke-test the event dispatcher (insert, read back, clean up) |
| `node server/scripts/generate_sql.js` | Legacy: convert the v1 JSON exports into SQL inserts |

`../scripts/integration-test.mjs` exercises the multi-tenant API against a running local
server (`http://localhost:3001`) with a local superadmin account.
