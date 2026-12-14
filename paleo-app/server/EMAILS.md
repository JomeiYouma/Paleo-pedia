# Email notifications — deployment and usage guide

This document describes the **event log** and **email notification** system added in v8
(its tables and seed now live in `schema_mysql.sql`, later types come from migrations v22,
v23, v30 and v35). It covers the architecture, SMTP configuration, production setup, and
the admin side.

---

## 1. Overview

Every significant business action (creating / updating / deleting a cartel, user, subsite, partner, category, workshop…) is logged in the database, in the `event_logs` table. For each event type, a **superadmin** can turn on an automatic email to the recipient of their choice, from `Admin → Journal d'événements → Configuration emails`.

In practice:

```
[business controller] ─→ dispatchEvent({ type, ... })
                         │
                         ├─→ INSERT into event_logs        (always)
                         └─→ if event_email_config[type].enabled:
                               sendMail(...)               (asynchronous, fire-and-forget)
```

If SMTP is not configured, **nothing breaks**: events are still logged, but no email is sent. A single warning is printed in the server console.

---

## 2. Components

| File | Role |
|---|---|
| `schema_mysql.sql` | Creates the 2 tables and seeds the event types (the original `migration_v8_event_logs.sql` has been merged into it). Later types: v22, v23, v30, v35 migrations, see § 5. |
| `models/EventLog.js` | Insert + filtered reads of the log |
| `models/EventEmailConfig.js` | Read/upsert of the per-type email configuration |
| `services/mailer.js` | nodemailer wrapper (no-op when SMTP is not configured) |
| `services/emailTemplates.js` | Dedicated email templates (see § 5.1) |
| `services/eventDispatcher.js` | Single entry point: `dispatchEvent({ type, req, ... })` |
| `services/clickDigest.js` | Daily shop click digest (see § 6.4) |
| `controllers/eventLogController.js` | Admin routes for browsing/configuration |
| `routes/index.js` | Exposes `/api/logs/*` (superadmin only) |
| `src/pages/AdminLogs.jsx` | UI: log + email configuration |

---

## 3. Environment variables

Set them in the server-side `.env`. **When they are missing, the app works but no email is sent.**

```bash
# SMTP host
MAIL_SMTP_HOST=mail.atelier21.org

# Port (587 = STARTTLS, 465 = direct SSL)
MAIL_SMTP_PORT=465

# true for port 465, false for 587 (usually)
MAIL_SMTP_SECURE=true

# Credentials of the SENDING mailbox
MAIL_SMTP_USER=hello@atelier21.org
MAIL_SMTP_PASS=mailbox_password

# "From" address shown in emails (may differ from USER)
MAIL_FROM="Paléo-Énergétique <hello@atelier21.org>"
```

### 3.1 cPanel mailbox (e.g. o2switch)

When the sending address `hello@atelier21.org` is a mailbox created in **cPanel → Email Accounts**:

```bash
MAIL_SMTP_HOST=mail.atelier21.org   # or the host's server name (see cPanel > Connect Devices)
MAIL_SMTP_PORT=465
MAIL_SMTP_SECURE=true
MAIL_SMTP_USER=hello@atelier21.org
MAIL_SMTP_PASS=...                  # password created in cPanel
MAIL_FROM="Paléo-Énergétique <hello@atelier21.org>"
```

To get the exact host: **cPanel → Email Accounts → "Connect Devices"** on the mailbox, which shows the exact SMTP/IMAP settings.

### 3.2 Gmail / Google Workspace

If the team uses Gmail (`hello@atelier21.org` behind Workspace), an **app password** is required (the normal password does not work with SMTP):

1. Go to https://myaccount.google.com/apppasswords (with the relevant account)
2. Create a "Mail" app password for "Paléo"
3. Copy the 16 generated characters

Then in `.env`:

```bash
MAIL_SMTP_HOST=smtp.gmail.com
MAIL_SMTP_PORT=587
MAIL_SMTP_SECURE=false
MAIL_SMTP_USER=hello@atelier21.org
MAIL_SMTP_PASS=xxxx_xxxx_xxxx_xxxx   # app password, without spaces
MAIL_FROM="Paléo-Énergétique <hello@atelier21.org>"
```

> **Workspace prerequisite**: 2FA must be enabled on the account to generate an app password.

---

## 4. Deployment

### 4.1 Turning emails on in production

The tables already exist in any database built from `schema_mysql.sql` + migrations. To start sending:

1. Add the `MAIL_*` variables to `paleo-app/.env` on the server (see § 3).
2. Restart the back end (Infomaniak Manager → **Stop → Start**, see [`../DEPLOY.md`](../DEPLOY.md)).

### 4.2 Post-deployment check

```bash
# 1. Check that the tables exist and the seed is in place
node server/scripts/verify_event_tables.js
# Expected: 59 seeded types

# 2. Dispatcher smoke test (insert + read back + cleanup)
node server/scripts/smoke_event_dispatcher.js
# Expected: "1 result(s)" then the same row count as before
```

Once the app is running and a superadmin logs in, `cartel.published` (or any other event) is logged on every action. Check it in **Admin → Journal d'événements → Journal**.

### 4.3 Testing email delivery

1. Once `MAIL_*` is set, go to **Admin → Journal d'événements → Configuration emails**
2. For a low-stakes type (e.g. `cartel.draft_created`), tick `Email`, put your own address as `Destinataire`, and click `Enregistrer`
3. Create a draft cartel in the app
4. Check your inbox. The subject is `[Paléo] Cartel / draft created — <title>`

If nothing arrives: see [§ 7 Troubleshooting](#7-troubleshooting).

---

## 5. Event types

> **59 types in total**: 28 originally seeded (v8) + `mission_application.created` (v22) + `contact_message.created` (v23) + **26 added in v30** ("log every action" audit: auth/security, settings, import, content CRUD, notes) + **3 added in v35** (`shop_item.checkout_click` + backfill of 2 types that were emitted but never seeded). Canonical list = the `event_email_config` seed in `schema_mysql.sql` plus those migrations.

| Scope | Type | Emitted by |
|---|---|---|
| **cartel** | `cartel.created` | generic creation |
| | `cartel.draft_created` | creation as a draft |
| | `cartel.published` | direct publication (main site) |
| | `cartel.subsite_published` | direct publication (subsite) |
| | `cartel.updated` | update (other than a major status change) |
| | `cartel.deleted` | deletion |
| | `cartel.submission_pending` | **anonymous submission** through the public form |
| | `cartel.submission_approved` | (reserved: not emitted automatically, wire it if needed) |
| | `cartel.submission_rejected` | (same) |
| | `cartel.subsite_submitted` | a subsite asks for publication on the main site |
| | `cartel.subsite_approved` | a superadmin approves the subsite submission |
| | `cartel.subsite_rejected` | a superadmin rejects the subsite submission |
| | `cartel.subsite_withdrawn` _(seeded in v35)_ | a subsite withdraws its submission to the main site |
| **subsite** | `subsite.created` / `.updated` / `.deleted` | subsite CRUD (superadmin) |
| **user** | `user.created` | global account creation |
| | `user.updated` | update (permissions, role…) |
| | `user.deleted` | deletion |
| | `user.assigned_subsite` | a member is added to a subsite (team) |
| **partner** | `partner.created` / `.updated` / `.deleted` | partner CRUD |
| | `partner.site_selection_updated` _(seeded in v35)_ | change of the sites where a partner is shown |
| **category** | `category.created` / `.updated` / `.deleted` | category CRUD |
| **workshop** | `workshop.created` / `.updated` / `.deleted` | workshop CRUD (`.updated` also covers adding/removing cartels) |
| **mission_application** | `mission_application.created` | application submitted through the public `/participer` form (added in v22) |
| **contact_message** | `contact_message.created` | message sent through the public `/contact` form (added in v23) |
| **auth** _(v30)_ | `auth.login` | successful login |
| | `auth.login_failed` | failed login (unknown email or wrong password; `payload.reason`) |
| | `auth.locked_out` | brute-force lockout (IP threshold reached, `loginGuard`) — emitted once per window |
| | `auth.register` | sign-up (only when `ALLOW_PUBLIC_REGISTRATION="true"`) |
| **user** _(v30, already emitted since the hardening)_ | `user.password_changed` | a user changes their own password |
| | `user.password_reset` | an admin resets an account's password |
| **setting** _(v30)_ | `setting.updated` | settings change (`payload.changed`; API key values masked) |
| **cartel** _(v30)_ | `cartel.imported` | bulk ZIP import (one summary event per import) |
| **event_email_config** _(v30)_ | `event_email_config.updated` | change of the email notification configuration |
| **mission** _(v30)_ | `mission.created` / `.updated` / `.deleted` | mission CRUD (`/participer`) |
| **press_article** _(v30)_ | `press_article.created` / `.updated` / `.deleted` | press article CRUD (`/presse`) |
| **prestation** _(v30)_ | `prestation.created` / `.updated` / `.deleted` | prestation CRUD (`/prestations`) |
| **shop_item** _(v30)_ | `shop_item.created` / `.updated` / `.deleted` | shop CRUD (`/ouvrages`) |
| **shop_item** _(v35)_ | `shop_item.checkout_click` | **(anonymous) visitor click** on a Stripe payment link from the product page — public beacon, `payload` = { title, category, variant, option, price, url } |
| **team_member** _(v30)_ | `team_member.created` / `.updated` / `.deleted` | team member CRUD ("À propos" page, scoped per subsite) |
| **cartel_note** _(v30)_ | `cartel_note.created` / `.deleted` | internal admin notes on a cartel |

> **About the two moderation queues**: `cartel.submission_pending` (anonymous visitor through the public form) and `cartel.subsite_submitted` (subsite → main site) are **distinct**. Do not mix them up.

### 5.1 Dedicated emails vs generic format

The generic format (`Événement : … / Cible : <uuid> / Détails : <json>`) is meant for **auditing**: exhaustive, but unreadable in an inbox. The types a team actually reads every day therefore have a **dedicated email**, defined in `services/emailTemplates.js`:

| Type | Subject | Reply-To |
|---|---|---|
| `contact_message.created` | `[Paléo · Contact] Marie Dupont : « … »` | the message author |
| `mission_application.created` | `[Paléo · Candidature] Jean Martin → Mission X` | the applicant |
| `cartel.submission_pending` | `[Paléo · Cartel à modérer] « Titre »` | — |

Every other type keeps the generic format: `renderEventEmail()` returns `null` and the dispatcher falls back to it. A template that throws is caught the same way — a notification is never lost because of a formatting problem.

**The prefix** follows a simple rule: if `subject_prefix` was customised in the admin, that value always wins; if it is the default `[Paléo]`, the code adds the template's category (`[Paléo · Contact]`). The shop digest follows the same convention (`[Paléo · Boutique]`), so inbox sorting rules work uniformly.

**Adding or changing a dedicated email**: one entry in `emailTemplates.js`, nothing else to wire. To see the result without triggering real events:

```bash
node server/scripts/preview_emails.js               # prints the 3 samples
node server/scripts/preview_emails.js --send <mail> # actually sends them
```

**Link to the app**: the cartel moderation email names the page in plain words. If `PUBLIC_BASE_URL` is set in `.env` (e.g. `https://paleo-energetique.org`), it also adds a direct link to `/app/manage/pending`. Optional.

---

## 6. Admin usage

### 6.1 Browsing the log

`Admin → Journal d'événements → Journal`

- Filter by **type** (select listing the types present in the database)
- Filter by **summary** (text search: cartel title, email…)
- Filter by **"since" date**
- 100 rows per page

Each row shows: date, type, actor (email when logged in, "anonyme" otherwise), summary, target ID (truncated).

### 6.2 Configuring emails per type

`Admin → Journal d'événements → Configuration emails`

Each type has 4 options:

| Field | Effect |
|---|---|
| **Email** (checkbox) | Turns sending on/off for this type |
| **Destinataire** | Target email address (empty = nothing sent even if "Email" is ticked) |
| **Sujet préfixe** | Prefix added to the email subject. Default: `[Paléo]` |
| **Spam** | Adds the `X-Spam-Flag: YES` header — handy for an inbox sorting rule |

Click **Enregistrer** on the row to apply.

### 6.3 Why the "Spam" flag?

Some types can be noisy (e.g. `cartel.updated` on a very active site). Instead of turning the notification off entirely, it can be flagged as spam: the email still arrives but with an `X-Spam-Flag: YES` header that lets a rule move it automatically to a dedicated folder (Gmail rule, Outlook filter, etc.). Traceability is kept and the inbox stays clean.

### 6.4 Daily shop click digest

At the very bottom of the **Configuration emails** tab, a dedicated card "Récapitulatif quotidien des clics boutique".

- **Why**: `shop_item.checkout_click` is a public beacon that can be noisy (or even spammed). Instead of one email per click, **a single email per day** can be turned on, grouped **by IP address** ("this IP clicked X times on this product"). The email **is only sent if there was at least one click** in the window.
- **Settings**: an *Activer* checkbox + a *Destinataire*. Once turned on, the first digest goes out **the next day** (no surprise catch-up of the last 24 h).
- **When**: an **in-process** scheduler (started at boot, see `services/clickDigest.js` + `startClickDigestScheduler` in `server.js`) checks every 30 min whether today's digest is due. Sending time = **08:00** server time by default, configurable with `CLICK_DIGEST_HOUR` (0–23). A duplicate guard in the database (`settings.shop_click_digest_last_sent`) → survives restarts, **never sends twice** on the same day. **No external cron needed.**
- **Manual send / optional cron**: `node server/scripts/send_click_digest.js [--hours=24] [--to=email]` (ignores the hour and the duplicate guard, keeps "nothing if no click"). Useful to test without waiting for 08:00, or to plug in a real Infomaniak cron if the in-process scheduler is not wanted.
- **Configuration stored** in the `settings` table (keys `shop_click_digest_enabled` / `_recipient` / `_last_sent`), **not** in `event_email_config` — it is an aggregate, not an event type. Superadmin API: `GET`/`PATCH /api/logs/click-digest`.
- **GDPR**: the digest contains **IP addresses** (personal data) — stored in the `payload` of the `shop_item.checkout_click` event (like the contact form IP). Take this into account in the privacy policy / log retention period.

---

## 7. Troubleshooting

### 7.1 No email arrives

**Start here** — the script tells "silent SMTP" from "type configuration" in ten seconds:

```bash
node server/scripts/test_smtp.js your-address@example.org
```

It prints the configuration read from `.env`, tests the connection and authentication **without sending anything**, then sends a test email through the real `mailer.js`. What works there will work in the app.

Then, in order:

1. **Is SMTP configured?** If `test_smtp.js` says "Incomplete config", `.env` is not loaded or the variable is missing.
2. **The startup warning**: if the server logs show `[mailer] SMTP not configured`, `MAIL_SMTP_HOST`, `MAIL_SMTP_USER` or `MAIL_SMTP_PASS` is missing. The same message also appears, as an `error`, on **every attempted send** — with the lost subject and recipient.
3. **Is the type enabled?** On the configuration page, check that `Email` is ticked AND `Destinataire` is not empty.
4. **Check the server logs**: when sending fails, `[mailer] Send failed: <message>` is printed. Common causes:
   - Authentication refused (`Invalid login`) → wrong password, or Gmail without an app password
   - Connection refused → wrong host/port, or a firewall at the host
   - Self-signed cert → set `MAIL_SMTP_SECURE=true` for port 465

### 7.2 Events are not logged

1. Check that the tables exist: `node server/scripts/verify_event_tables.js`
2. If a table is missing → apply `schema_mysql.sql` / the missing migration with `run_migration.js`
3. If business actions produce no logs: restart the app (the `eventDispatcher` imports are only loaded at boot)

### 7.3 `/app/admin/logs` returns 403

It is superadmin only (`can_manage_admin`). Check the logged-in user's permissions in the `users` table.

### 7.4 Too many emails

Either turn the type off in the configuration, or tick `Spam` so they go to a filtered folder instead of the main inbox.

---

## 8. Extending the system

### 8.1 Adding a new event type

1. Emit the event from the relevant controller:
   ```js
   import { dispatchEvent } from '../services/eventDispatcher.js';
   dispatchEvent({
     type: 'my_scope.my_action',
     req,
     targetId: entity.id,
     summary: entity.name,
     payload: { /* serialisable JSON details */ },
   }).catch(() => {});  // fire-and-forget
   ```
2. Seed the email configuration in a new migration (otherwise the type is invisible in the UI until someone triggers it):
   ```sql
   INSERT IGNORE INTO event_email_config (type) VALUES ('my_scope.my_action');
   ```
3. No UI change needed: the configuration page lists every type present in `event_email_config`, and the log lists every type present in `event_logs`.

### 8.2 Recommended payload shape

```js
{
  // Always useful for auditing
  status: 'published', previousStatus: 'draft',

  // For user.updated, capture the diff
  changed: { role: 'editor', can_manage_cartels: true },

  // Avoid: passwords, hashes, unnecessary personal data
}
```

---

## 9. Security

- `/api/logs/*` routes are strictly superadmin (`requireAdmin`)
- The dispatcher is **fire-and-forget**: if the database or SMTP fails, the business action still succeeds (no possible data corruption on the business side)
- No sensitive data is stored in `payload` (no hashes, no passwords — only permission diffs, slugs, statuses)
- Emails contain the `actor_email`, the `summary` and the serialised `payload`. **Watch out** when enabling types that carry personal data in the summary (e.g. `cartel.submission_pending` may contain the title of a submitted cartel)
- **`shop_item.checkout_click` is a public beacon** (no auth, like the contact form): anyone can trigger it, and there is no rate limit. It only logs for an **existing, published** item (which bounds flooding on arbitrary IDs) and carries **no personal data**. But if you **turn the email on** for it, a bot hammering the endpoint can spam the inbox: leave it off (browse the log instead) or turn it on with **Spam** ticked + a dedicated address/folder. A click ≠ a purchase: actual conversion stays in the Stripe dashboard.

---

## 10. Production checklist

- [ ] `MAIL_SMTP_*` + `MAIL_FROM` set in the production `.env`
- [ ] Back end restarted (Infomaniak Manager → Stop → Start)
- [ ] `node server/scripts/verify_event_tables.js` (59 seeded types)
- [ ] `node server/scripts/smoke_event_dispatcher.js` (insert + cleanup OK)
- [ ] Log in as superadmin → `Admin → Journal d'événements → Configuration emails` → enable a test type → check delivery
