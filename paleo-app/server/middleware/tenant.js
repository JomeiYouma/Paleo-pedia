import { SubsiteModel } from '../models/Subsite.js';
import { canSeeSubsite } from '../lib/subsiteVisibility.js';

/**
 * resolveTenant — apply to every /s/:slug/* route
 *
 * Reads req.params.slug, loads the subsite and sets req.tenant.
 * Invalid slug → 404. Anything downstream may assume req.tenant exists and
 * is a legitimate subsite.
 *
 * An admin-only subsite (visibility = 'admin') also answers 404 to anyone
 * without access: every /s/:slug/* route goes through authenticate or
 * optionalAuth BEFORE this middleware, so req.user is set.
 */
export async function resolveTenant(req, res, next) {
  const slug = req.params.slug;
  if (!slug) {
    return res.status(400).json({ error: 'Slug de sous-site manquant' });
  }
  try {
    const tenant = await SubsiteModel.findBySlug(slug);
    if (!tenant || !canSeeSubsite(req.user, tenant)) {
      return res.status(404).json({ error: 'Sous-site introuvable' });
    }
    req.tenant = tenant;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/**
 * requireTenantAccess — chain after authenticate + resolveTenant.
 *
 * Only allows:
 *   - the global superadmin (can_manage_admin === true)
 *   - or a user attached to this tenant (home_subsite_id === tenant.id)
 *
 * Typical use: subsite admin routes, e.g. PATCH /s/:slug/cartels/:id
 */
export function requireTenantAccess(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
  if (!req.tenant) return res.status(500).json({ error: 'Tenant non résolu' });

  const isSuperadmin = !!req.user.can_manage_admin;
  const belongsToTenant = req.user.home_subsite_id === req.tenant.id;

  if (!isSuperadmin && !belongsToTenant) {
    return res.status(403).json({ error: 'Accès au sous-site refusé' });
  }
  next();
}

/**
 * Builds the scope used by the Cartel/Partner models to filter by subsite.
 * Centralised here to avoid divergence.
 *
 * Returns:
 *   { type: 'subsite', id }  — explicit subsite (/s/:slug/* route)
 *   { type: 'main' }         — main site (subsite_id IS NULL)
 *   { type: 'home' }         — automatic scope on the user's home_subsite_id
 *   { type: 'global' }       — no filter (superadmin only)
 */
/**
 * Cartel export / read perimeter of an authenticated account (v33 model).
 * Returns a value compatible with CartelModel.findAll({ subsiteFilter }):
 *   - superadmin              → 'none'         (every cartel)
 *   - subsite account         → { id: home }   (their subsite only)
 *   - main-site account       → 'main'         (cartels without a subsite)
 * Guarantees an exporter never reads outside their perimeter.
 */
export function resolveCartelExportScope(req) {
  if (req.user?.can_manage_admin) return 'none';
  if (req.user?.home_subsite_id) return { id: req.user.home_subsite_id };
  return 'main';
}

/** True if a loaded cartel falls within the export perimeter resolved above. */
export function cartelMatchesExportScope(cartel, scope) {
  if (!cartel) return false;
  if (scope === 'none') return true;
  if (scope === 'main') return cartel.subsite_id === null;
  if (scope && typeof scope === 'object') return cartel.subsite_id === scope.id;
  return false;
}

export function buildSubsiteScope(req, { allowGlobal = false } = {}) {
  if (req.tenant) {
    return { type: 'subsite', id: req.tenant.id };
  }
  if (req.user?.can_manage_admin && allowGlobal) {
    return { type: 'global' };
  }
  if (req.user?.home_subsite_id) {
    return { type: 'subsite', id: req.user.home_subsite_id };
  }
  return { type: 'main' };
}
