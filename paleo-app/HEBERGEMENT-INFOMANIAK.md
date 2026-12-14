# Hosting & deployment — Infomaniak (v2)

> Reference for the current v2 production (Node/Express + React/Vite + MySQL app).
> Replaces the former o2switch hosting. Day-to-day redeployment: see [`DEPLOY.md`](DEPLOY.md).

## Overview

- v2 runs on an **Infomaniak Node.js site** ("atelier21 hébergements web" account).
- **A single Node process** serves several domains. Host-based routing happens
  on the client (`src/utils/subsiteHost.js`) and on the server for
  redirects (`server/server.js`).

## Domains — what serves what

| Domain | Role |
|---|---|
| `paleo-energetique.org` (+ `www`) | Main site (v2 hub) |
| `paleo-pedia.org` (+ `www`) | Paléo-Pédia showcase (at the root) |
| `paleo-h2o.org` | Dedicated host of the `paleo-h2o` subsite |
| `aero.paleo-energetique.org` | Dedicated host of the `paleo-aerospace` subsite |
| `cyclo.paleo-energetique.org` | **301** → `paleo-pedia.org` |
| `stockage.paleo-energetique.org` | **410 Gone** |
| `paleo-pedia.com` (+ `www`) | **301** → `paleo-pedia.org` |
| Spam URLs `…-k-<digits>` | **410 Gone** (legacy of the hacked WordPress) |

## Access (⚠️ two separate SSH consoles)

- **Node (container)** — *the app's console*: "Node.js" card, host
  `57-113333.ssh.hosting-ik.com`, prompt `client@ik-…`, home **`/srv/customer`**.
- **PHP/Apache** — the old WordPress: prompt `uid…@h2web…`, `/home/clients/…`.

The app is deployed in **`/srv/customer/sites/v2.atelier21.org/`** (repository root);
the app itself lives in the **`paleo-app/` subfolder**.

## Deployment (Git)

- Repo: `github.com/JomeiYouma/Paleo-pedia`, branch `main`, app in `paleo-app/`.
- Node site configuration: **Node 24** · build `cd paleo-app && npm install && npm run build`
  · exec `cd paleo-app && npm run start` · **port 3001** (= `process.env.PORT || 3001`).

### ⚠️ "Build" ≠ `git pull`
The **Build** button rebuilds the code **already present** — it does **NOT** fetch
new commits. To deploy new code:

```bash
cd /srv/customer/sites/v2.atelier21.org && git pull origin main
```

then, depending on what changed:
- **front end changed** (`src/…`) → **Build THEN Stop → Start**: `server.js` keeps
  `index.html` in memory from startup, so a Build alone gives a blank page
  (see DEPLOY.md).
- **back end changed** (`server/…`: `server.js`, **middleware, routes, controllers**…)
  → **Stop → Start** (the back end is not "built", the process has to be reloaded).
- **front + back end changed** (the usual case for a fix) → **Build THEN Stop → Start**:
  the Build regenerates `dist/` but does **not** reload the Node process, so the restart
  is still needed to load the new back end.

## Environment variables — `.env`

File **`paleo-app/.env`** (the app does `import 'dotenv/config'`, cwd = `paleo-app`).
**Survives redeployments** (git pull; the file is gitignored/untracked).

```
NODE_ENV=production            # already set by the start script
JWT_SECRET=<openssl rand -hex 64>   # required at boot
DB_HOST=e44qd.myd.infomaniak.com
DB_PORT=3306
DB_NAME=<Infomaniak database>
DB_USER=<user>
DB_PASSWORD=<password>
UPLOADS_DIR=/srv/customer/paleo-uploads
TRUST_PROXY=1
# ARVR_DIR=/srv/customer/ARVR_musee   (default, see § AR scenes)
# MAIL_* for emails; ALLOWED_ORIGIN for cross-origin calls
```

## Database

- Infomaniak MySQL host: **`e44qd.myd.infomaniak.com`** (port 3306, MariaDB) — **not** `localhost`.
- Create the database in Manager → Databases. Import through **phpMyAdmin**.

### Migrations
- No tracking table: the `server/migration_vNN_*.sql` files are applied **by hand**
  through phpMyAdmin (idempotent, using `INFORMATION_SCHEMA`).
- **Before a deployment that changes the schema**, apply the matching `.sql` **then**
  restart the back end. E.g. v33 (permissions overhaul): apply `migration_v33_permissions_v2.sql`
  (new columns + backfill) **before** starting the v33 code, otherwise `SELECT`s on the
  new columns fail. The v33 code only reads/writes the new columns; the old ones stay
  in the database (rollback safe) until a later migration drops them.

## Uploads

- Persistent folder **outside the deployed tree**: **`/srv/customer/paleo-uploads`**
  (survives `git pull`). `UPLOADS_DIR` points to it; the server serves
  `/api/images` from there. **No symlink needed.**
- Transfer: **SFTP** (FileZilla) with the Node account (`…@57-113333.ssh.hosting-ik.com`,
  port 22, **password** — private keys not supported yet) → upload to
  `/srv/customer`, then `unzip`.

## AR scenes of the signs (`/ARVR_musee`)

- The "cube" QR codes on the printed signs point to `/ARVR_musee/<name>/` (`<model-viewer>`
  scenes: `.glb` + `.usdz`) and `/ARVR_musee/audio/<name>/` (audio pages).
  The "globe" QR codes (`/en/holy-<name>-life/`) are redirected to the cartels (`LEGACY_PATH_301`).
- Files recovered from the old WordPress (PHP console: `~/sites/paleo-energetique.org/ARVR_musee`,
  backup `~/ARVR_musee-backup-2026-11-19.tgz`), copied on the Node console into
  **`/srv/customer/ARVR_musee`** (≈ 180 MB, **outside Git**, survives `git pull`).
  Another path can be set with `ARVR_DIR` in `.env`.
- The **pages** are rendered by the React app (`src/pages/ArvrMusee.jsx`, site art direction,
  button to the linked record); scene/audio → record mapping and audio texts live in
  `src/utils/arvrMusee.js`. The folder's old `index.html` / `index.php` are no longer
  served (301 to the app page).
- `server.js` only serves the folder's `.glb`, `.usdz` (forced to
  `model/vnd.usdz+zip` for iPhone Quick Look) and `.mp3` **files**, read on every request:
  copying new files does not need a restart.
- `<model-viewer>` is loaded from jsDelivr at a **pinned version** (4.4.0): the npm package
  requires `three ^0.183` (the app is on 0.184), which would make the Build's `npm install` fail.

## DNS — 🔑 KEY LESSON

- Registrar: **Namecheap**.
- ✅ **Working setup**: **Namecheap BasicDNS** + **A** records (`@`, `www`,
  and the subdomains) → **`185.125.27.88`** (Infomaniak hosting IP).
- ❌ **DO NOT** point the nameservers to Infomaniak (`ns1/2/3.infomaniak.com`):
  Infomaniak does **not** automatically host the zone of an external domain →
  **SERVFAIL / domain down**.
- Pitfalls met:
  - After a nameserver change, a **SERVFAIL** = often **stale DNSSEC**
    (disable DNSSEC at Namecheap) or a **missing zone** on the target nameservers.
  - **Local DNS cache** is unreliable → check with **whatsmydns.net** +
    `nslookup … 1.1.1.1` + `ipconfig /flushdns` (not the local resolver).

## SSL

- **Let's Encrypt** from the dashboard, **once the domain resolves** (otherwise the
  challenge fails). **HSTS** prevents bypassing a certificate error →
  the real certificate has to be installed (no "proceed anyway").

## Old WordPress (decommissioned)

- The old `paleo-energetique.org` WordPress (multisite, **compromised: spam farm +
  backdoor**, PHP 7.4) is **retired**: all its domains have moved to v2.
- **Phase 0 backups kept**: `wp-files-backup.zip`, `e44qd_paleoener` database export, uploads.
- ⚠️ **Do not touch** the other sites/databases of the account (`solarsoundsystem.org`,
  `juiceenergybar.com`, `radio3s.org`, `station-e.org`, `atelier21.org`, `solidarite-energetique.org`…).

## Redirects / SEO (`server/server.js`)

- `LEGACY_HOST_301`: `cyclo` → pedia, `paleo-pedia.com` (+www) → pedia.
- `LEGACY_HOST_410`: `stockage` + spam URLs `…-k-<digits>`.
- `aero` is **not** a redirect: it is a **dedicated host** serving the
  `paleo-aerospace` subsite (see `HOST_TO_SUBSITE_SLUG` in `subsiteHost.js`).
- **Per-domain robots/sitemap**: `server.js` serves `robots-pedia.txt` /
  `sitemap-pedia.xml` when the host is the Pédia, otherwise the main versions.
- **SEO TODO**: Search Console (submit both sitemaps), check for manual actions
  (the domain hosted spam), return 410 on spam (done).

## Admin from the Pédia

- The `/app` routes (management/admin) are **also mounted on the Pédia host**
  (`paleo-pedia.org/app/...`) — see `pediaHostRouter` in `App.jsx`. PediaLayout
  shows a "Se connecter" button + an "Admin" link.
- ⚠️ The session (token) is in **localStorage = per origin**: logging in on
  `paleo-pedia.org` is **independent** from `paleo-energetique.org` (same database/API,
  separate sessions).
