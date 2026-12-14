# Paléo-Énergétique — web platform

Web platform of the participatory research programme **Paléo-Énergétique**, run by the
non-profit **[Atelier 21](https://www.atelier21.org)**. The programme digs up **forgotten
energy inventions** from the history of technology to inspire today's solutions, and
presents them as **cartels** (invention records) laid out on an interactive **timeline**.

Live: **[paleo-energetique.org](https://paleo-energetique.org)** ·
**[paleo-pedia.org](https://paleo-pedia.org)**

This repository holds **v2** of the platform: a single web application
(React + Node/Express + MySQL) that serves **several sites** from one codebase and one
database. Built for Atelier 21 during an internship; client project.

## Features

- **Main site** ([paleo-energetique.org](https://paleo-energetique.org)) — the hub:
  timeline, map, category tree, editorial pages, shop.
- **Paléo-Pédia showcase** ([paleo-pedia.org](https://paleo-pedia.org)) — presentation of the ecosystem.
- **Thematic subsites** — each with its own timeline, colour and team; served under
  `/site/:slug` or on a **dedicated domain** (e.g. `paleo-h2o.org`, `aero.paleo-energetique.org`).
- **Interactive timeline** — cartels on a time axis (zoom, opens on a random cartel),
  map, category/cartel tree.
- **Administration area** — cartel creation and moderation (two moderation queues),
  accounts and **scoped permissions**, editorial content, categories/workshops, partners,
  shop, event log + email notifications.
- **Shop** — product showcase linking to **Stripe payment links**
  (item → variants → Mondial Relay shipping options), with indexable product pages.
- **Bilingual FR/EN** interface, with assisted machine translation of cartels.

The server dispatches on the request **host name**: multi-domain routing,
301/410 redirects, per-domain `robots`/`sitemap` and per-context **Open Graph** previews.

## Repository layout

```
.
├── paleo-app/                          # The application (React front + Node/Express back)
│   ├── src/                            # React front end (pages, components, i18n…)
│   ├── server/                         # Express API, MySQL models, SQL migrations
│   ├── README.md                       # ▶ getting started, stack, env vars, code layout
│   ├── HEBERGEMENT-INFOMANIAK.md       # production setup (domains, DNS, SSL, database)
│   └── DEPLOY.md                       # redeployment runbook
├── seed-content/                       # initial content (team, press, shop…)
├── Manuel-administration-plateforme.md # superadmin manual (FR, for end users)
├── Manuel-administration-recettes.md   # superadmin how-to recipes (FR, for end users)
├── Manuel-utilisation-sous-site.md     # subsite owner manual (FR, for end users)
└── Subsite-user-guide.md               # subsite owner manual (EN, for end users)
```

## Getting started

The application lives in **`paleo-app/`**. See **[paleo-app/README.md](paleo-app/README.md)**
for details (full stack, environment variables, database setup, code layout).

```bash
cd paleo-app
npm install
# create a local .env file (template: paleo-app/.env.production.example)
npm run dev        # front end (Vite) + back end (Express) in parallel
npm run build      # production build into paleo-app/dist
```

Requirements: **Node.js ≥ 18** and a reachable **MySQL/MariaDB** database.

## Stack

**Front end** React 19 + Vite · React Router 6 · i18next (FR/EN) · Three.js / react-three-fiber ·
Leaflet · D3 + Recharts · jsPDF / JSZip / qrcode.
**Back end** Node.js + Express 4 · MySQL/MariaDB (`mysql2`) · JWT · bcryptjs · multer · nodemailer ·
OpenAI / DeepL (translations). A **single process** serves both the API and the static build in production.

## Documentation

| Document | Audience / topic |
|---|---|
| [paleo-app/README.md](paleo-app/README.md) | Getting started, stack, environment variables, code layout |
| [paleo-app/docs/PERMISSIONS.md](paleo-app/docs/PERMISSIONS.md) | **Permission** model (capabilities scoped to the account's perimeter) |
| [paleo-app/HEBERGEMENT-INFOMANIAK.md](paleo-app/HEBERGEMENT-INFOMANIAK.md) | Production **setup** (Infomaniak: domains, DNS, SSL, database) |
| [paleo-app/DEPLOY.md](paleo-app/DEPLOY.md) | Redeployment **runbook** (git pull → build → restart) |
| [paleo-app/server/README.md](paleo-app/server/README.md) · [paleo-app/server/EMAILS.md](paleo-app/server/EMAILS.md) | Server docs and email system |
| [Manuel-administration-plateforme.md](Manuel-administration-plateforme.md) | Full **superadmin** manual (FR, end users) |
| [Manuel-utilisation-sous-site.md](Manuel-utilisation-sous-site.md) · [Subsite-user-guide.md](Subsite-user-guide.md) | **Subsite owner** manual (FR / EN, end users) |

## Deployment

Production runs on **Infomaniak** (Node.js site, Node 24) from the **`main`** branch. Pushing
to `main` does not deploy by itself: someone runs `git pull origin main` over SSH, then,
depending on what changed, **Build** (front end) and/or **Stop → Start** (back end) from the
Infomaniak Manager. SQL migrations are applied by hand in **phpMyAdmin**, **before** the
restart. Full procedure: **[paleo-app/DEPLOY.md](paleo-app/DEPLOY.md)**.

## Credits

**Paléo-Énergétique** programme — **Atelier 21** (Cédric Carles).
Development: Youma.
