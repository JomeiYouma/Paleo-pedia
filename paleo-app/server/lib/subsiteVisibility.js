/**
 * subsiteVisibility.js — Visibility rules of a subsite (migration v37).
 *
 *   - 'listed'   : public, listed on paleo-pedia and in the main site's menu.
 *   - 'unlisted' : public (reachable by link) but listed nowhere. The
 *                  "listed or not" filtering happens in the front end; the API
 *                  returns these subsites because their existence is not secret.
 *   - 'admin'    : only visible to a superadmin or an account attached to the
 *                  subsite. Everyone else gets a 404 from the API.
 */

export const SUBSITE_VISIBILITIES = ['listed', 'unlisted', 'admin'];

/** True if `user` (or null for an anonymous visitor) may access the subsite. */
export const canSeeSubsite = (user, subsite) => {
  if (!subsite || subsite.visibility !== 'admin') return true;
  if (user?.can_manage_admin) return true;
  return !!user?.home_subsite_id && user.home_subsite_id === subsite.id;
};

/**
 * A cartel accepted on the main timeline stays visible even when its
 * subsite is admin-only. The link to that subsite (slug/name) is then
 * removed for visitors without access: the front end falls back to the
 * main site's detail page instead of a "not found" page.
 */
export const maskHiddenSubsite = (user, cartel) => {
  if (!cartel?.subsite_id) return cartel;
  if (canSeeSubsite(user, { id: cartel.subsite_id, visibility: cartel.subsite_visibility })) return cartel;
  return { ...cartel, subsite_slug: null, subsite_name: null };
};
