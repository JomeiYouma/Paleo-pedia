# Paléo deployment — Infomaniak runbook

> **REDEPLOYMENT runbook** (updating a production that is already in place).
> For the **initial setup** (domains, DNS, SSL, SSH access, `.env` / database creation),
> see **[HEBERGEMENT-INFOMANIAK.md](HEBERGEMENT-INFOMANIAK.md)**.
>
> 🗄️ The old **o2switch / cPanel / Passenger** runbook was removed on 2026-07-08:
> production has run on **Infomaniak** since 2026-07-02. The o2switch postmortems
> (`public/images` symlink, Phusion ESM cache, cPanel Stop/Start) **no longer apply**.

## In short — production

- **Node/Express + React/Vite** app, **Node 24**, **port 3001** (`process.env.PORT || 3001`).
- Repo `github.com/JomeiYouma/Paleo-pedia`, branch **`main`**, app in the **`paleo-app/`** subfolder.
- Root on the server: **`/srv/customer/sites/v2.atelier21.org/`** (repository root).
- SSH console = the **Node.js** card: `57-113333.ssh.hosting-ik.com`, home `/srv/customer`
  (⚠️ **not** the PHP/Apache console of the old WordPress).
- Node site configuration (Manager): build `cd paleo-app && npm install && npm run build` · exec `cd paleo-app && npm run start`.
- `.env`: **`paleo-app/.env`** (gitignored → **survives `git pull`**). Database: **`e44qd.myd.infomaniak.com`** (MariaDB, **not** `localhost`).
- Persistent uploads: **`/srv/customer/paleo-uploads`** (outside the deployed tree, **no symlink**).

## 🔑 The golden rule: Build ≠ git pull

The Manager's **Build** button rebuilds the code **already present** — it does **NOT** fetch
new commits. To deploy new code: **`git pull` over SSH**, THEN Build / restart.

| What changed | Action (after `git pull`) |
|---|---|
| **Front end** only (`src/…`, locales, styles, i18n) | **Build THEN Stop → Start** (see ⚠️ below) |
| **Back end** only (`server/…`: `server.js`, routes, controllers, models, middleware) | **Stop → Start** (reloads the Node process) |
| **Front + back end** (the usual case for a fix) | **Build THEN Stop → Start** |
| **SQL schema** (new migration) | phpMyAdmin migration **BEFORE** the restart (see § Migrations) |
| **New `.env` variable** | edit `paleo-app/.env` then **Stop → Start** |

> ⚠️ **A Build without a restart = blank site.** `server.js` reads `dist/index.html` **once at
> startup** and keeps it in memory. The Build replaces the `dist/assets/*` files (hashed
> names): the still-running process serves the old `index.html`, which points to deleted
> JS/CSS → blank page for everyone. **Always follow a Build with Stop → Start.**
> (Incident of 2026-10-16.)

> The Build runs `npm install`, so a **new dependency** in `package.json` is
> installed by the Build. When in doubt, run a Build again.

## Standard redeployment sequence

1. **(if there is a migration)** Apply the `.sql` file(s) in phpMyAdmin — see § Migrations.
2. **SSH** (Node.js card):
   ```bash
   cd /srv/customer/sites/v2.atelier21.org
   git pull origin main
   ```
3. **Infomaniak Manager → Node.js site**:
   - **Build** if the front end changed (regenerates `dist/`), **always followed by Stop → Start**.
   - **Stop → Start** alone if only the back end changed (reloads the process).
4. **Post-deployment checks** (see the dedicated section).

## Is production up to date? (SSH only)

```bash
cd /srv/customer/sites/v2.atelier21.org
git status --short                       # expected: ' M paleo-app/package-lock.json' (rewritten by the Build, harmless)
git fetch origin
git --no-pager log --oneline HEAD..origin/main   # empty = code up to date
git --no-pager diff --stat HEAD origin/main -- paleo-app/src paleo-app/server paleo-app/package.json
cd paleo-app
git --no-pager log -1 --format='deployed commit: %h %ci'
ls -l --time-style=full-iso dist/index.html      # build: must be LATER than the commit (careful, time in UTC)
curl -sI https://paleo-energetique.org | head -1
```

- `--no-pager` stops `git` from opening a pager (`(END)` at the bottom of the screen → `q` to exit).
- Every new SSH connection starts from `~`: always `cd` again.
- The diff tells you what to do: `src/` → Build + restart, `server/` → restart, new
  `migration_v*.sql` → migration (see § Migrations, check included).
- **Building over SSH**: the console is limited to ~512 MB and `npm run build` often crashes there
  (`JavaScript heap out of memory`). Never build straight into `dist/` (Vite empties it at
  startup → broken site if the build fails). Build elsewhere, then switch only if
  `✓ built in …` is printed:
  ```bash
  cd /srv/customer/sites/v2.atelier21.org/paleo-app
  rm -rf dist.new
  GOMAXPROCS=1 NODE_OPTIONS=--max-old-space-size=1024 npx vite build --outDir dist.new --emptyOutDir
  rm -rf dist.new/images && rm -rf dist.old && mv dist dist.old && mv dist.new dist
  ```
  then **Stop → Start** in the Manager (see ⚠️ above). The Manager's Build is still preferable.

**Limitation**: the Node process runs in the Node.js Builder, **not** in the SSH console's
container (`ps` cannot see it). The back-end restart therefore cannot be checked or done over SSH:
**Stop → Start has to be done in the Manager.** To check that the new back end is running,
try a feature from the latest back-end commit in the interface.

## SQL migrations (phpMyAdmin)

- **No tracking table**: each `server/migration_vNN_*.sql` is run **by hand** through
  phpMyAdmin. They are **idempotent** (`INFORMATION_SCHEMA` checks) → safe to replay.
- ⚠️ **Mandatory order**: for any deployment that changes the schema, apply the `.sql`
  **BEFORE** starting the new back end (otherwise queries on the new columns fail).
  Recent migrations **add** columns (rollback-safe: the old code ignores them).
- **How**: phpMyAdmin (production database) → **SQL** tab → paste the content of the `.sql`
  file → **Go** (or **Import** the file).
- **Without phpMyAdmin** (SSH only): from `paleo-app/`, the script reads `paleo-app/.env` and runs
  the file against the production database:
  ```bash
  cd /srv/customer/sites/v2.atelier21.org/paleo-app
  node server/scripts/run_migration.js server/migration_vNN_xxx.sql
  ```
- **Latest migration**: **v37** — `migration_v37_subsite_visibility.sql` adds the
  `subsites.visibility` column (`listed` / `unlisted` / `admin`). Previous ones:
  v36 (`cartels.archived_from` column, original status of an archived cartel),
  v35 (`event_email_config`: types `shop_item.checkout_click`, `cartel.subsite_withdrawn`,
  `partner.site_selection_updated`), v34 (`shop_items.versions` column, shop with variants).
- **Check over SSH what is applied** (v34 → v37; add a line for each new migration):
  ```bash
  cd /srv/customer/sites/v2.atelier21.org/paleo-app
  node --input-type=module <<'EOF'
  import 'dotenv/config';
  import mysql from 'mysql2/promise';
  const c = await mysql.createConnection(process.env.DATABASE_URL || {
    host: process.env.DB_HOST, port: +(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME, user: process.env.DB_USER, password: process.env.DB_PASSWORD });
  const col = async (t, k) => (await c.query(
    "SELECT COUNT(*) n FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?", [t, k]))[0][0].n > 0;
  const [[ev]] = await c.query("SELECT COUNT(*) n FROM event_email_config WHERE type IN ('shop_item.checkout_click','cartel.subsite_withdrawn','partner.site_selection_updated')");
  console.log('v34 shop_items.versions     :', await col('shop_items', 'versions') ? 'OK' : 'MISSING');
  console.log('v35 event_email_config types:', ev.n === 3 ? 'OK' : `MISSING (${ev.n}/3)`);
  console.log('v36 cartels.archived_from   :', await col('cartels', 'archived_from') ? 'OK' : 'MISSING');
  console.log('v37 subsites.visibility     :', await col('subsites', 'visibility') ? 'OK' : 'MISSING');
  await c.end();
  EOF
  ```
  Paste the block **in full**, down to the `EOF` line (otherwise the shell stays on a `>` prompt: Ctrl+C).

## Post-deployment checks

```bash
curl -I https://paleo-energetique.org
curl -s https://paleo-energetique.org/api/cartels | head -c 200
```

In the browser (**private window**, Ctrl+F5 to avoid a cached `index.html`):

- [ ] Home, `/boutique`, `/conditions-generales-vente`, `/mentions-legales` render.
- [ ] **Timeline**: random cartel on arrival; the **"Explorer la Frise"** button → new draw.
- [ ] An **image** loads: `/api/images/<an existing file>`.
- [ ] (superadmin) `/app/admin/logs`: recent events show up.
- [ ] (if shop migration) create a **test item** in Admin → Boutique — validates the `versions` column.

## Rollback

- **Code**:
  ```bash
  cd /srv/customer/sites/v2.atelier21.org
  git log --oneline -5
  git reset --hard <stable_sha>     # or: git revert <sha>
  ```
  then **Build + Stop → Start**.
- **Database**: take a **backup BEFORE every migration** — phpMyAdmin → *Export* the database
  (or `mysqldump -h e44qd.myd.infomaniak.com -u <user> -p <database> > backup_YYYYMMDD.sql`).

## Pitfalls that still apply (host-independent)

### MariaDB ≠ MySQL — no `CAST(? AS JSON)`
Infomaniak = **MariaDB**. The JSON type is an alias of LONGTEXT there; `CAST(... AS JSON)`
(a MySQL 8 extension) **fails**. Never use it: pass the JSON string straight into the
column. (Bug fixed in v8 in `EventLog.js`; the shop `versions` column is LONGTEXT for the
same reason, serialised/parsed in the app.)

### image_path — legacy `images/...` format
Two formats in the database: ✅ `/api/images/<ts>-<hash>.ext` (works everywhere) and ❌ `images/<name>.ext`
(relative, broken outside the home page). It comes from legacy imports. Normalise after a bulk import:
```sql
START TRANSACTION;
UPDATE cartels
SET image_path = CONCAT('/api/images/', SUBSTRING_INDEX(image_path, '/', -1))
WHERE image_path LIKE 'images/%';
SELECT COUNT(*) FROM cartels WHERE image_path LIKE 'images/%';  -- must return 0
COMMIT;
```

### Multi-host routing
- The host → subsite mapping lives in `src/utils/subsiteHost.js` (`HOST_TO_SUBSITE_SLUG`). The slug
  on the right must exist **verbatim** in the `subsites` table (otherwise a "sous-site introuvable" 404).
  After adding a dedicated domain, a **Build** is required (the map ships in the JS bundle).
- Dedicated hosts (BrowserRouter) need the **server-side SPA fallback** (`app.get('*')` in
  `server.js`) — do not remove it, or a refresh on `/frise` returns a 404.
- `localStorage` / session = **per origin**: being logged in on `paleo-pedia.org` is independent
  from `paleo-energetique.org` (same database/API, separate sessions).

Full details on domains, DNS and redirects: **[HEBERGEMENT-INFOMANIAK.md](HEBERGEMENT-INFOMANIAK.md)**.

## Quick diagnosis

**The app does not start** → run it by hand to see the error in plain text:
```bash
cd /srv/customer/sites/v2.atelier21.org/paleo-app
node server/server.js     # Ctrl+C once the diagnosis is done
```
Common causes: `JWT_SECRET` missing from `.env` (**the server refuses to boot in production**) · database unreachable
(check `DB_HOST=e44qd.myd.infomaniak.com`, not `localhost`) · missing dependency (run a Build again).

**An image does not load** → check the file in `/srv/customer/paleo-uploads/`, the
`UPLOADS_DIR` variable in `.env`, then `curl -I https://…/api/images/<file>`.

**The new code does not take effect** → remember the golden rule: the **Build** does not `git pull`,
and it does not reload the **back end** (you need **Stop → Start**).
