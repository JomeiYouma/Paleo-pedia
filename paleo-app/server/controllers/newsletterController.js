/**
 * newsletterController.js
 * Public newsletter sign-up, relayed to Sendy (self-hosted) through its
 * POST /subscribe API. A server proxy is used rather than a direct browser
 * → Sendy POST in order to:
 *   - keep the Sendy list ID away from the client;
 *   - avoid CORS blocking (Sendy sends no CORS header, so the browser could
 *     not read the response);
 *   - reuse the site's anti-bot honeypot.
 *
 * Configuration through environment variables:
 *   - SENDY_URL     : root of the Sendy installation (no trailing slash)
 *   - SENDY_LIST_ID : list ID (Sendy → "View all lists" → ID column)
 * If either is missing, the endpoint answers 503 (not configured) without crashing.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const NewsletterController = {

  async subscribe(req, res) {
    try {
      const body = req.body || {};

      // Honeypot: a human does not fill in this hidden field.
      if (typeof body.website === 'string' && body.website.trim() !== '') {
        return res.status(400).json({ error: 'Requête invalide.' });
      }

      const email = (body.email || '').trim();
      const name  = (body.name || '').trim();

      if (!email) return res.status(400).json({ error: "L'e-mail est requis." });
      if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'E-mail invalide.' });
      if (email.length > 255 || name.length > 255) return res.status(400).json({ error: 'Champs trop longs.' });

      const sendyUrl = (process.env.SENDY_URL || '').replace(/\/+$/, '');
      const listId   = process.env.SENDY_LIST_ID || '';
      const apiKey   = process.env.SENDY_API_KEY || '';
      if (!sendyUrl || !listId) {
        console.error('[newsletter] SENDY_URL or SENDY_LIST_ID missing: sign-up unavailable.');
        return res.status(503).json({ error: "L'inscription à la newsletter n'est pas encore configurée." });
      }

      // Sendy API: POST /subscribe. `boolean=true` asks for a plain-text
      // answer ("1" = success, otherwise an error message) rather than an
      // HTML redirect to the "thank you" page. In API mode Sendy also
      // requires the API key (SENDY_API_KEY) on this endpoint.
      const params = new URLSearchParams({ email, list: listId, boolean: 'true' });
      if (name)   params.set('name', name);
      if (apiKey) params.set('api_key', apiKey);
      params.set('referrer', req.get('referer') || '');

      let sendyText;
      try {
        const r = await fetch(`${sendyUrl}/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        });
        sendyText = (await r.text()).trim();
      } catch (e) {
        console.error('[newsletter] Sendy unreachable:', e.message);
        return res.status(502).json({ error: 'Service de newsletter momentanément indisponible.' });
      }

      // Sendy answers (boolean=true): "1"/"true" = success. "Already
      // subscribed." = already signed up → treated as an idempotent success.
      const ok      = sendyText === '1' || sendyText.toLowerCase() === 'true';
      const already = /already subscribed/i.test(sendyText);
      if (ok || already) {
        return res.status(200).json({ ok: true, already });
      }

      // Configuration errors (missing/invalid API key, wrong list ID): not
      // the visitor's fault → 503 "not configured" + a log for the admin,
      // rather than a technical message shown in the form.
      if (/api key|invalid list id/i.test(sendyText)) {
        console.error('[newsletter] Invalid Sendy config:', sendyText);
        return res.status(503).json({ error: "L'inscription à la newsletter n'est pas encore configurée." });
      }

      // Otherwise Sendy returns a message meant for the visitor ("Invalid email
      // address.", "Some fields are missing.", …), passed through as is.
      return res.status(400).json({ error: sendyText || 'Inscription impossible.' });
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  },
};
