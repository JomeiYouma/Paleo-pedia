import { Router } from 'express';
import { AuthController }      from '../controllers/authController.js';
import { CartelController }    from '../controllers/cartelController.js';
import { CartelNoteController } from '../controllers/cartelNoteController.js';
import { CategoryController }  from '../controllers/CategoryController.js';
import { UserController }      from '../controllers/userController.js';
import { WorkshopController }  from '../controllers/workshopController.js';
import { SettingController }   from '../controllers/settingController.js';
import { UploadController, upload } from '../controllers/uploadController.js';
import { TranslateController } from '../controllers/translateController.js';
import { ImportController }    from '../controllers/importController.js';
import { ExportController }    from '../controllers/exportController.js';
import {
  authenticate, optionalAuth, requireAdmin,
  requireManageCartels, requireExport, requireExportTranslated,
  requireTranslateFields, requireManageContentMain,
} from '../middleware/auth.js';
import { submissionGuard } from '../middleware/submissionGuard.js';
import { loginRateLimit } from '../middleware/loginGuard.js';
import { uploadGuard } from '../middleware/uploadGuard.js';
import { resolveTenant, requireTenantAccess } from '../middleware/tenant.js';
import { SubsiteController }  from '../controllers/subsiteController.js';
import { PartnerController }  from '../controllers/partnerController.js';
import { TeamController }     from '../controllers/teamController.js';
import { TeamMemberController } from '../controllers/teamMemberController.js';
import { PressArticleController } from '../controllers/pressArticleController.js';
import { MissionController } from '../controllers/missionController.js';
import { MissionApplicationController } from '../controllers/missionApplicationController.js';
import { ContactMessageController } from '../controllers/contactMessageController.js';
import { NewsletterController } from '../controllers/newsletterController.js';
import { PrestationController } from '../controllers/prestationController.js';
import { ShopItemController } from '../controllers/shopItemController.js';
import { EventLogController } from '../controllers/eventLogController.js';

const router = Router();

// ── Auth ─────────────────────────────────────────────────────
router.post('/auth/register', AuthController.register);
router.post('/auth/login',    loginRateLimit, AuthController.login);
router.get ('/auth/me',       authenticate, AuthController.me);
router.post('/auth/change-password', authenticate, AuthController.changePassword);

// ── Cartels ──────────────────────────────────────────────────
// Public GET: no auth → only sees published+visible
// Admin GET : with a token → sees everything (handled in the controller)
router.get   ('/cartels', optionalAuth, CartelController.getAll);
// /cartels/stats MUST come before /cartels/:id, otherwise "stats" would match as an id
router.get   ('/cartels/stats',      authenticate, CartelController.getStats);
router.get   ('/cartels/:id',        optionalAuth, CartelController.getOne);

// POST: optional auth + anonymous submission guard
router.post  ('/cartels', optionalAuth, submissionGuard, CartelController.create);

router.patch ('/cartels/:id',        authenticate, CartelController.update);
router.patch ('/cartels/:id/status', authenticate, CartelController.setStatus);
router.delete('/cartels/:id',        authenticate, CartelController.delete);

// Internal admin notes (auth required, scope = admins of the cartel)
router.get   ('/cartels/:id/notes',           authenticate, CartelNoteController.list);
router.post  ('/cartels/:id/notes',           authenticate, CartelNoteController.create);
router.delete('/cartels/:id/notes/:noteId',   authenticate, CartelNoteController.remove);

// ── Categories ───────────────────────────────────────────────
router.get   ('/categories',         CategoryController.getAll);
router.get   ('/categories/:id',     CategoryController.getOne);
router.post  ('/categories',         authenticate, requireAdmin, CategoryController.create);
router.patch ('/categories/:id',     authenticate, requireAdmin, CategoryController.update);
router.delete('/categories/:id',     authenticate, requireAdmin, CategoryController.delete);

// ── Workshops ────────────────────────────────────────────────
router.get   ('/workshops',                            WorkshopController.getAll);
router.get   ('/workshops/:id',                        WorkshopController.getOne);
router.post  ('/workshops',          authenticate,     WorkshopController.create);
router.patch ('/workshops/:id',      authenticate,     WorkshopController.update);
router.post  ('/workshops/:id/cartels', authenticate,  WorkshopController.addCartels);
router.delete('/workshops/:id/cartels/:cartelId', authenticate, WorkshopController.removeCartel);
router.delete('/workshops/:id',      authenticate,     WorkshopController.delete);

// ── Settings (admin) ─────────────────────────────────────────
router.get   ('/settings',            authenticate, requireAdmin, SettingController.getAll);
router.get   ('/settings/openai-key', authenticate, requireAdmin, SettingController.getOpenAIKey);
router.get   ('/settings/deepl-key',  authenticate, requireAdmin, SettingController.getDeepLKey);
router.patch ('/settings',            authenticate, requireAdmin, SettingController.updateMany);

// ── Users (admin) ────────────────────────────────────────────
router.get   ('/users',              authenticate, requireAdmin, UserController.getAll);
router.post  ('/users',              authenticate, requireAdmin, UserController.create);
router.get   ('/users/:id',          authenticate, requireAdmin, UserController.getOne);
router.patch ('/users/:id',          authenticate, requireAdmin, UserController.update);
router.patch ('/users/:id/password', authenticate, requireAdmin, UserController.setPassword);
router.delete('/users/:id',          authenticate, requireAdmin, UserController.delete);

// ── Image upload ─────────────────────────────────────────────
// optionalAuth: lets anonymous visitors upload (public cartel submission
// with an image, on the main site and on /site/:slug). Multer already bounds
// size and type (20 MB, images only); uploadGuard adds a per-IP rate limit
// for anonymous visitors.
router.post('/upload', optionalAuth, uploadGuard, upload.single('image'), UploadController.uploadImage);

// ── Translation ──────────────────────────────────────────────
// /translate        : auto-translation of a cartel → "manage cartels" capability.
// /translate/fields : field translation → cartel OR content editor.
// /translate/bulk   : translated timeline (any language) → "export (other language)" capability.
// All scoped to the account's perimeter in the controller.
router.post('/translate',        authenticate, requireManageCartels,    TranslateController.translate);
router.post('/translate/bulk',   authenticate, requireExportTranslated, TranslateController.bulkTranslate);
router.post('/translate/fields', authenticate, requireTranslateFields,  TranslateController.translateFields);

// ── Import ZIP (admin) ───────────────────────────────────────
router.post('/import', authenticate, requireAdmin, ImportController.middleware, ImportController.importZip);

// ── Archive export (export capability, scoped to the account's perimeter) ──
router.get('/export/image-check', authenticate, requireExport, ExportController.imageCheck);
router.get('/export',             authenticate, requireExport, ExportController.exportArchive);

// ── Subsites (public GET, admin write) ───────────────────────
// optionalAuth: an admin-only subsite (visibility = 'admin') is only returned
// to a superadmin or an attached account (see lib/subsiteVisibility.js).
router.get   ('/subsites',       optionalAuth, SubsiteController.getAll);
router.get   ('/subsites/:slug', optionalAuth, SubsiteController.getOne);
router.post  ('/subsites',       authenticate, requireAdmin, SubsiteController.create);
// PATCH: permission handled in the controller (superadmin OR owner of the current subsite).
router.patch ('/subsites/:slug', authenticate,                SubsiteController.update);
router.delete('/subsites/:slug', authenticate, requireAdmin, SubsiteController.remove);

// ── Subsite-scoped routes (/s/:slug/*) ───────────────────────
// Public reads and anonymous submissions for a given subsite.
// A tenant's admins can also edit there (protected by requireTenantAccess).
router.get   ('/s/:slug/cartels',              optionalAuth, resolveTenant, CartelController.getAll);
router.get   ('/s/:slug/cartels/:id',          optionalAuth, resolveTenant, CartelController.getOne);
router.post  ('/s/:slug/cartels',              optionalAuth, resolveTenant, submissionGuard, CartelController.create);
router.patch ('/s/:slug/cartels/:id',          authenticate, resolveTenant, requireTenantAccess, CartelController.update);
router.patch ('/s/:slug/cartels/:id/status',   authenticate, resolveTenant, requireTenantAccess, CartelController.setStatus);
router.delete('/s/:slug/cartels/:id',          authenticate, resolveTenant, requireTenantAccess, CartelController.delete);

router.get   ('/s/:slug/cartels/:id/notes',         authenticate, resolveTenant, requireTenantAccess, CartelNoteController.list);
router.post  ('/s/:slug/cartels/:id/notes',         authenticate, resolveTenant, requireTenantAccess, CartelNoteController.create);
router.delete('/s/:slug/cartels/:id/notes/:noteId', authenticate, resolveTenant, requireTenantAccess, CartelNoteController.remove);

// Submission workflow to the main site (subsite owner)
router.post  ('/s/:slug/cartels/:id/submit-to-main',  authenticate, resolveTenant, requireTenantAccess, CartelController.submitToMain);
router.post  ('/s/:slug/cartels/:id/withdraw-from-main', authenticate, resolveTenant, requireTenantAccess, CartelController.withdrawFromMain);

// Review queue (superadmin)
router.get   ('/submissions',            authenticate, requireAdmin, CartelController.listSubmissions);
router.post  ('/submissions/:id/approve', authenticate, requireAdmin, CartelController.approveSubmission);
router.post  ('/submissions/:id/reject',  authenticate, requireAdmin, CartelController.rejectSubmission);

// Scoped team management (subsite owner OR superadmin)
router.get   ('/s/:slug/users',     authenticate, resolveTenant, requireTenantAccess, TeamController.list);
router.post  ('/s/:slug/users',     authenticate, resolveTenant, requireTenantAccess, TeamController.create);
router.patch ('/s/:slug/users/:id', authenticate, resolveTenant, requireTenantAccess, TeamController.update);
router.patch ('/s/:slug/users/:id/password', authenticate, resolveTenant, requireTenantAccess, TeamController.setPassword);
router.delete('/s/:slug/users/:id', authenticate, resolveTenant, requireTenantAccess, TeamController.remove);

// ── Partners (public GET, admin write) ───────────────────────
// optionalAuth on GET so the scope filter (public pool vs pool + exclusives
// of a tenant admin) is computed from req.user.
router.get   ('/partners',       optionalAuth, PartnerController.getAll);
router.get   ('/partners/site',  PartnerController.getSiteSelection);
router.put   ('/partners/site',  authenticate, requireManageContentMain, PartnerController.setSiteSelection);
// CREATE / UPDATE / DELETE: the superadmin goes through requireAdmin, tenant
// admins need can_manage_team (checked in the controller via canModifyPartner).
// So the routes are open to authenticated users and authz is delegated to the controller.
router.post  ('/partners',       authenticate, PartnerController.create);
router.patch ('/partners/:id',   authenticate, PartnerController.update);
router.delete('/partners/:id',   authenticate, PartnerController.remove);

// ── Team members (public "À propos" page) ────────────────────
// Public GET, write reserved to the superadmin.
// Public read with optionalAuth so the superadmin can target another
// subsite with ?subsiteId=... (anonymous visitors always get main).
router.get   ('/team-members',     optionalAuth, TeamMemberController.getAll);
router.post  ('/team-members',     authenticate, requireManageContentMain, TeamMemberController.create);
router.patch ('/team-members/:id', authenticate, requireManageContentMain, TeamMemberController.update);
router.delete('/team-members/:id', authenticate, requireManageContentMain, TeamMemberController.remove);

// Subsite-scoped variants (a subsite's own team).
// Write allowed to the subsite owner OR the superadmin (canWrite in the controller).
router.get   ('/s/:slug/team-members',     optionalAuth, resolveTenant, TeamMemberController.getAll);
router.post  ('/s/:slug/team-members',     authenticate, resolveTenant, requireTenantAccess, TeamMemberController.create);
router.patch ('/s/:slug/team-members/:id', authenticate, resolveTenant, requireTenantAccess, TeamMemberController.update);
router.delete('/s/:slug/team-members/:id', authenticate, resolveTenant, requireTenantAccess, TeamMemberController.remove);

// ── Press articles (public /presse page) ──────────────────────
// optionalAuth so admins can see unpublished articles.
router.get   ('/press-articles',     optionalAuth,                            PressArticleController.getAll);
router.post  ('/press-articles',     authenticate, requireManageContentMain,  PressArticleController.create);
router.patch ('/press-articles/:id', authenticate, requireManageContentMain,  PressArticleController.update);
router.delete('/press-articles/:id', authenticate, requireManageContentMain,  PressArticleController.remove);

// ── Missions (public /participer page — calls for participation) ──
// optionalAuth so admins can see unpublished missions.
router.get   ('/missions',     optionalAuth,                            MissionController.getAll);
router.post  ('/missions',     authenticate, requireManageContentMain,  MissionController.create);
router.patch ('/missions/:id', authenticate, requireManageContentMain,  MissionController.update);
router.delete('/missions/:id', authenticate, requireManageContentMain,  MissionController.remove);

// ── Mission applications (public form at the bottom of /participer) ──
// Public POST (honeypot in the controller), admin-only reads.
router.post('/mission-applications', MissionApplicationController.create);
router.get ('/mission-applications', authenticate, requireAdmin, MissionApplicationController.list);

// ── /contact form messages ─────────────────────────────────────
// Public POST (with honeypot), admin-only reads.
router.post('/contact-messages', ContactMessageController.create);
router.get ('/contact-messages', authenticate, requireAdmin, ContactMessageController.list);

// ── Newsletter sign-up (Sendy relay, public form) ─────────────
// Public POST with a honeypot; relays to Sendy's /subscribe API
// (configured with SENDY_URL + SENDY_LIST_ID). Nothing is stored locally.
router.post('/newsletter/subscribe', NewsletterController.subscribe);

// ── Prestations (public /prestations page) ────────────────────
router.get   ('/prestations',     optionalAuth,                            PrestationController.getAll);
router.post  ('/prestations',     authenticate, requireManageContentMain,  PrestationController.create);
router.patch ('/prestations/:id', authenticate, requireManageContentMain,  PrestationController.update);
router.delete('/prestations/:id', authenticate, requireManageContentMain,  PrestationController.remove);

// ── Shop items (public shop page, external payment links) ─────────
router.get   ('/shop-items',     optionalAuth,                            ShopItemController.getAll);
router.post  ('/shop-items',     authenticate, requireManageContentMain,  ShopItemController.create);
router.patch ('/shop-items/:id', authenticate, requireManageContentMain,  ShopItemController.update);
router.delete('/shop-items/:id', authenticate, requireManageContentMain,  ShopItemController.remove);
// Click on a Stripe payment link: public beacon (no auth), logged through
// the event dispatcher (type shop_item.checkout_click, optional email).
router.post  ('/shop-items/:id/checkout-click',                           ShopItemController.recordCheckoutClick);

// ── Event logs + config emails (superadmin only) ─────────────
router.get   ('/logs',                       authenticate, requireAdmin, EventLogController.list);
router.get   ('/logs/types',                 authenticate, requireAdmin, EventLogController.distinctTypes);
router.get   ('/logs/email-config',          authenticate, requireAdmin, EventLogController.listEmailConfig);
router.patch ('/logs/email-config',           authenticate, requireAdmin, EventLogController.bulkUpdateRecipient);
router.patch ('/logs/email-config/:type',    authenticate, requireAdmin, EventLogController.updateEmailConfig);
// Daily shop click digest (config in settings, superadmin only).
router.get   ('/logs/click-digest',          authenticate, requireAdmin, EventLogController.getClickDigest);
router.patch ('/logs/click-digest',          authenticate, requireAdmin, EventLogController.updateClickDigest);

export default router;