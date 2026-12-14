import { verifyToken } from '../lib/jwt.js';

/**
 * v33 permission model (see migration_v33). req.user is derived from the
 * JWT payload. Capabilities are scoped to the account's perimeter
 * (home_subsite_id); the superadmin (can_manage_admin) and the owner
 * (can_manage_team) IMPLICITLY hold the 4 capabilities within their
 * perimeter — this is the logic of the guards below, not a stored flag.
 *
 * Accepted trade-off: permissions are read from the token (no database
 * round trip per request) → a change of rights takes effect at the next
 * login (token lifetime: JWT_EXPIRES_IN).
 */

/**
 * Normalises a decoded JWT payload into the req.user shape (v33 model).
 *
 * Compatibility shim: a token issued BEFORE the v33 deployment does not
 * carry the new claims. They are then derived from the old ones
 * (can_create_cartel, can_publish_cartel, can_export_cartel) so running
 * sessions do not break. The `??` only kicks in when the v33 claim is absent (null/undefined).
 */
function normalizePermissions(decoded) {
  return {
    id:                    decoded.id,
    email:                 decoded.email ?? null,
    role:                  decoded.role,
    can_manage_cartels:    decoded.can_manage_cartels    ?? !!(decoded.can_create_cartel || decoded.can_publish_cartel),
    can_export_cartels:    decoded.can_export_cartels    ?? !!decoded.can_export_cartel,
    can_export_translated: decoded.can_export_translated ?? !!decoded.can_export_cartel,
    can_manage_content:    decoded.can_manage_content    ?? false,
    can_manage_admin:      !!decoded.can_manage_admin,
    can_manage_team:       !!decoded.can_manage_team,
    home_subsite_id:       decoded.home_subsite_id ?? null,
  };
}

/** Verifies the JWT and sets req.user (401 when the token is missing/invalid). */
export async function authenticate(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token manquant' });
  }
  try {
    req.user = normalizePermissions(verifyToken(auth.slice(7)));
    next();
  } catch {
    return res.status(401).json({ error: 'Token invalide ou expiré' });
  }
}

/**
 * Optional auth: tries to decode the token when present. Never fails —
 * req.user stays null when the token is missing or invalid. For public
 * routes whose behaviour is richer for logged-in accounts.
 */
export function optionalAuth(req, res, next) {
  const auth = req.headers.authorization;
  req.user = null;
  if (auth?.startsWith('Bearer ')) {
    try {
      req.user = normalizePermissions(verifyToken(auth.slice(7)));
    } catch {
      req.user = null;
    }
  }
  next();
}

/** Generic guard: requires one specific permission flag. */
export function require(permission) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
    if (!req.user[permission]) {
      return res.status(403).json({ error: `Permission refusée : ${permission}` });
    }
    next();
  };
}

/** General administration (superadmin) — accounts, settings, subsites, moderation, logs. */
export const requireAdmin = require('can_manage_admin');

/**
 * Capability guard: lets through the superadmin (everything), the owner (every
 * capability within their perimeter) OR an account holding the requested
 * capability. The exact PERIMETER (which cartels / content) is then applied in
 * the controller using home_subsite_id — this guard only opens the capability door.
 */
function allowCapability(predicate, label) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
    if (req.user.can_manage_admin || req.user.can_manage_team || predicate(req.user)) return next();
    return res.status(403).json({ error: `Permission refusée : ${label}` });
  };
}

/** Manage cartels (create/edit/publish/archive) + auto-translate into the other language. */
export const requireManageCartels = allowCapability(u => u.can_manage_cartels, 'can_manage_cartels');

/** Export a selection (database languages). Included in can_export_translated. */
export const requireExport = allowCapability(u => u.can_export_cartels || u.can_export_translated, 'can_export_cartels');

/** Export a selection translated into a target language (translated timeline). */
export const requireExportTranslated = allowCapability(u => u.can_export_translated, 'can_export_translated');

/** Single-field translation (writing aid for cartels OR content). */
export const requireTranslateFields = allowCapability(u => u.can_manage_cartels || u.can_manage_content, 'traduction de contenu');

/**
 * Manage MAIN-LEVEL content (press, missions, prestations, shop, site
 * partners, main-site "about" team).
 * Allowed to the superadmin OR an account ATTACHED TO THE MAIN SITE
 * (home_subsite_id null) holding can_manage_content. A subsite owner has no
 * access: their perimeter is their own subsite (see the scoped controllers).
 */
export const requireManageContentMain = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
  if (req.user.can_manage_admin) return next();
  if (req.user.home_subsite_id == null && req.user.can_manage_content) return next();
  return res.status(403).json({ error: 'Permission refusée : gestion des contenus (site principal)' });
};
