# Paléo — application (timeline, subsites, administration)

A single web application that serves **several sites** from one codebase and one
database:

- the Paléo-Énergétique **main site** (institutional hub + the timeline);
- the **Paléo-Pédia** showcase (the ecosystem shown as a "solar system");
- thematic **subsites** (each with its own timeline, colour and team), served
  under `/site/:slug` or on a **dedicated domain** (e.g. `paleo-h2o.org`).

The server dispatches on the request **host name** (multi-domain routing,
301/410 redirects, per-domain `robots`/`sitemap`, per-context Open Graph previews).

## Stack

- **Front end**: React 19 + Vite, React Router 6, i18next (FR/EN), Three.js / react-three-fiber
  (Pédia 3D view), Leaflet (map), D3 + Recharts (timeline / stats), jsPDF + JSZip + qrcode
  (exports).
- **Back end**: Node.js + Express 4, MySQL/MariaDB (`mysql2`), JWT (`jsonwebtoken`),
  bcryptjs, multer (uploads), nodemailer (emails), OpenAI / DeepL (machine translation).
- **A single process** serves the API **and** the static build (`dist/`) in production.

## Running locally

Requirements: Node.js ≥ 18 and a reachable MySQL/MariaDB database.

```bash
cd paleo-app
npm install
# create a local .env file (see .env.production.example for the template)
npm run dev            # front end (Vite) + back end (node --watch) in parallel
```

- `npm run dev` — front end + back end together (via `concurrently`). Vite proxies `/api`
  to the back end on `http://localhost:3001`.
- `npm run dev:frontend` / `npm run dev:backend` — separately.
- `npm run build` — Vite build into `dist/` (uploaded images are served from `UPLOADS_DIR`, outside the app).
- `npm start` — starts the server with `NODE_ENV=production` (serves the API + `dist/`).
- `npm run lint` — ESLint.

### Database

`server/schema_mysql.sql` is the canonical schema (migrations v2 → v15 merged in). To bootstrap
a fresh database, import it, then apply every `server/migration_vNN_*.sql` from v16 upwards in
order (they are idempotent):

```bash
node server/scripts/run_migration.js server/schema_mysql.sql
node server/scripts/run_migration.js server/migration_v16_prestation_partners_image.sql
# … up to the latest migration_vNN_*.sql
node server/scripts/seed_admin.js      # creates the first superadmin (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD)
```

## Environment variables (main ones)

Set on the server (never committed):

| Variable | Purpose |
|---|---|
| `NODE_ENV` | `production` in prod (enables HTTPS redirect, HSTS, etc.). |
| `DATABASE_URL` **or** `DB_HOST/PORT/NAME/USER/PASSWORD` | MySQL connection. |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Sessions (default `7d`). `JWT_SECRET` is mandatory in production. |
| `PORT` | HTTP port (default `3001`). |
| `UPLOADS_DIR` | Image storage folder (outside the app). |
| `ALLOWED_ORIGIN` | CORS. |
| `TRUST_PROXY` | Default `1` — required behind the proxy (per-IP quotas + per-domain routing). |
| `MAIL_SMTP_HOST`, `MAIL_SMTP_PORT`, `MAIL_SMTP_SECURE`, `MAIL_SMTP_USER`, `MAIL_SMTP_PASS`, `MAIL_FROM` | Outgoing email (disabled when not configured). See [server/EMAILS.md](server/EMAILS.md). |
| `SENDY_URL`, `SENDY_LIST_ID`, `SENDY_API_KEY` | Newsletter sign-up relay (Sendy). |
| `ARVR_DIR` | Folder holding the AR scenes served under `/ARVR_musee`. |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Used by `server/scripts/seed_admin.js` only. |

> Application API keys (OpenAI, DeepL) and functional settings are **stored in the database**
> and edited from *Admin → Settings*, not in `.env`.

## Layout

```
paleo-app/
├── src/                  # React front end
│   ├── pages/            # public pages + admin screens (/app/admin/*)
│   ├── components/       # SharedHeader, DataManager, timeline, editors…
│   ├── context/          # AppContext (auth, permissions, i18n)
│   ├── services/         # apiClient
│   └── locales/          # fr.json / en.json
├── server/
│   ├── server.js         # entry point: domain dispatch, static files, API
│   ├── routes/index.js   # every API route
│   ├── controllers/      # per-resource logic (cartels, shop, team…)
│   ├── models/           # MySQL access
│   ├── middleware/       # auth.js (v33 permissions), tenant.js (perimeter), rate-limit guards
│   ├── lib/              # db, socialMeta (Open Graph), …
│   ├── services/         # mailer, event dispatcher, translation, click digest
│   ├── scripts/          # one-off CLI scripts (migrations, seeding, SMTP test…)
│   ├── *.sql             # schema + migrations (migration_vNN_*.sql)
│   ├── README.md         # server docs
│   └── EMAILS.md         # notifications and event log
├── scripts/              # integration-test.mjs (end-to-end API checks against a running server)
├── docs/PERMISSIONS.md   # authorisation model (v33) — source of truth
└── dist/                 # Vite build (generated)
```

## Permissions (v33)

Authorisation relies on **capabilities scoped to the account's perimeter**
(main site or one subsite), not on a "role". See **[docs/PERMISSIONS.md](docs/PERMISSIONS.md)**
(source of truth) and `server/middleware/auth.js`.

## Documentation

- **[docs/PERMISSIONS.md](docs/PERMISSIONS.md)** — v33 permission model.
- **[HEBERGEMENT-INFOMANIAK.md](HEBERGEMENT-INFOMANIAK.md)** — production **setup** (Infomaniak: domains, DNS, SSL, database).
- **[DEPLOY.md](DEPLOY.md)** — Infomaniak **redeployment runbook** (git pull → build → restart, migrations, pitfalls).
- **[server/README.md](server/README.md)**, **[server/EMAILS.md](server/EMAILS.md)** — server and email docs.
- At the repository root: the administrator manual (`Manuel-administration-plateforme.md`)
  and the subsite manuals (`Manuel-utilisation-sous-site.md` / `Subsite-user-guide.md`),
  written for end users.
