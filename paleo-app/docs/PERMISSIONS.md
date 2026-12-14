# Permission model (v33)

> Source of truth for the Paléo app authorisation model. Introduced by
> `migration_v33_permissions_v2.sql`. See also `server/middleware/auth.js`.

## Principle

An account = a `role` (a label, with **no effect** on authorisation) + boolean
**capabilities** + a `home_subsite_id` (the account's **perimeter**: `NULL` = main site,
otherwise a subsite).

Every capability is **scoped to the account's perimeter**. The **superadmin**
(`can_manage_admin`) and the **owner** (`can_manage_team`) **implicitly** hold every
capability within their perimeter — this is not a stored flag but the logic of the
guards (`auth.js`).

Permissions travel in the **JWT**: a change of rights takes effect at the
**next login**.

## Capabilities

| Column | UI label | Allows | Perimeter |
|---|---|---|---|
| `can_manage_cartels` | Gérer les cartels | create / edit / draft / archive / **publish** + auto-translate into the other language | cartels in the perimeter |
| `can_export_cartels` | Exporter (langues du site) | export a selection (PDF / images / archive) in the languages already entered | cartels in the perimeter |
| `can_export_translated` | Exporter (autre langue) | on-the-fly translated export into a target language (translated timeline). **Includes** `can_export_cartels` | cartels in the perimeter |
| `can_manage_content` | Gérer les contenus | non-cartel content: partners, "about" team; **at main-site level** also press, missions, prestations, shop | content in the perimeter |
| `can_manage_admin` | Administration générale | accounts, settings, subsites (CRUD), **submission moderation**, logs/emails, import | global |
| `can_manage_team` | Owner / admin de sous-site | manage the accounts and configuration of their subsite; grant capabilities to its members; implicitly holds the 4 capabilities on their subsite | their subsite |

### Structural fields
- `home_subsite_id` — the account's perimeter (`NULL` = main site). Combined with `can_manage_team` = owner of that subsite.
- `role` — `contributor`/`editor`/`admin`/`superadmin`: **purely cosmetic**, no guard reads it.

## Guard rules (server)

- **Capability** (`requireManageCartels`, `requireExport`, `requireExportTranslated`,
  `requireTranslateFields`): passes if `can_manage_admin` **or** `can_manage_team` **or**
  the explicit capability. The **exact perimeter** (which cartels / content) is then
  bounded in the controller using `home_subsite_id`.
- **Main-site content** (`requireManageContentMain`): superadmin **or** an account attached
  to the main site (`home_subsite_id` NULL) with `can_manage_content`. A subsite owner has
  **no** access (their perimeter is their subsite; they manage its content through the
  scoped `/s/:slug/*` routes).
- **Administration** (`requireAdmin`): strictly `can_manage_admin`.
- **Scoped export**: `/export`, `/export/image-check`, `/translate/bulk` only return the
  cartels in the account's perimeter (`resolveCartelExportScope` / `cartelMatchesExportScope`
  in `middleware/tenant.js`). Ids outside the perimeter are silently dropped.

## Anonymous visitors
Cartel creation stays open to anonymous visitors: their submission always goes to
`pending_review` (moderation). This is the "contributor level" — there is no point in a
logged-in account that cannot publish.

## Migration from the previous model
`migration_v33` adds the 4 new columns and **backfills** them from the old ones:
`can_manage_cartels = (can_create_cartel OR can_publish_cartel)`;
`can_export_cartels = can_export_translated = can_export_cartel`. Superadmins/owners
inherit capabilities through the guards (no backfill). The old columns
(`can_create_cartel`, `can_publish_cartel`, `can_create_subsite`, `can_export_cartel`)
stay in the database, ignored, until a future migration drops them (rollback safe).

A **compatibility shim** in `auth.js` derives the v33 capabilities from the old claims
when a token issued before the deployment is still valid → no broken sessions.
