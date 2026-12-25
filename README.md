# HYPERCINEMA — Node.js

Beyond the screen. UG MOV catalogue, Live TV (HLS), and MarzPay mobile money subscriptions.

**Node 18+ · no npm install required**

## Run

```bash
node server.js
```

Open http://localhost:3000

## Features fixed / added

1. **Live TV playback** — HLS streams are proxied through `/api/stream-proxy` so playlists and segments load reliably in the browser (CORS + rewritten URLs). Channels open with autoplay when you have access.
2. **Mobile menu** — Three-line (hamburger) button opens a slide-out menu with all nav links on phones.
3. **MarzPay payments** — On Plans, choose a plan, enter MTN/Airtel number, approve the prompt. Webhook + status polling update the user subscription automatically.

## UG MOV API endpoints used

The integration follows the provider endpoint list supplied for HYPERCINEMA:

- `GET /dashboard` — movie and series catalogue feed
- `GET /search?q=<title>` — movie/series search
- `GET /movie/<id>` and `GET /series/<id>` — metadata
- `GET /stream/<id>` — browser playback (MP4/HLS as returned by provider)
- `GET /api/channels` — Live TV channel list
- `GET /stream/<channel-id>` — Live TV playback

The server appends `apikey` to provider requests and keeps the key out of browser code. HLS child playlists, segments and encryption-key URLs are routed through the stream proxy and inherit the API key when needed.

## Environment (`.env`)

- `UGMOV_API_KEY` / `UGMOV_API_URL` — catalogue & streams
- `MARZPAY_API_KEY` / `MARZPAY_API_SECRET` — collections
- `MARZPAY_CALLBACK_URL` — optional public webhook URL (defaults to `https://your-host/api/payments/webhook`)

## Payments flow

1. User signs in / registers (1-day trial).
2. Plans → **Pay now** → phone number → MarzPay `collect-money`.
3. Customer approves Mobile Money prompt.
4. Webhook (`/api/payments/webhook`) or client poll (`/api/payments/status`) marks payment completed and extends `planEnds` for that user.

## Security note

Never commit real API secrets to public repos. Rotate any API key shared in chat or public logs.


## 18+ adult section protection

The adult catalogue, adult title details, and adult stream/download proxy routes are protected on the server. A visitor must confirm they are 18 or older and submit the administrator passcode. Successful verification creates an 8-hour signed `HttpOnly`, `SameSite=Strict` cookie; the passcode is never embedded in browser JavaScript. Five failed attempts trigger a 15-minute lockout per server instance.

Configure these environment variables on Render (Environment tab) before enabling the adult section:

- `ADULT_ACCESS_PASSCODE` — the administrator-issued passcode.
- `ADULT_ACCESS_SECRET` — a unique random secret of at least 32 bytes, used to sign access cookies.

Do not put the passcode in frontend files, source control, screenshots, or public documentation. If either variable is missing, adult unlock fails closed and the restricted catalogue stays unavailable. The age confirmation is an additional gate and is not a substitute for legal age verification where required.


## Administrator console

Open `/admin` on the same HYPERCINEMA domain. Configure `ADMIN_EMAIL` and `ADMIN_PASSWORD` in Render environment variables. Admin login uses email and password only; authenticator OTP has been removed. Use a long, unique password and never put credentials in frontend files or commit real credentials.

The first admin console release includes protected login, dashboard totals from existing JSON data, admin-managed movie CRUD, user search/block/VIP actions, payment status review, configurable site/advertising settings, and activity logs. Some reporting/monetization actions are marked as requiring event tracking or provider integration. Admin-managed movie records are not yet automatically merged into the public UG MOV/TMDB catalogue.

**Persistence warning:** this project currently uses local JSON files. Render's local filesystem is not a reliable shared production database across deploys/instances. Migrate users, payments, movies, settings and logs to a managed PostgreSQL database before production use or multi-instance scaling. Payment approval/rejection in the panel changes the local record; actual refunds must be handled with the payment provider.


## PostgreSQL on Render

1. Create a PostgreSQL database in the Render dashboard.
2. Copy its **Internal Database URL** into the web service environment variable `DATABASE_URL` (use the external URL only when the web service is not on Render's private network).
3. Deploy this project. On startup it creates the `hc_json_store` table and imports existing local JSON collections on first initialization. Thereafter users, payments, admin-managed movies, site settings and admin activity are stored in PostgreSQL.
4. The admin header reports whether PostgreSQL is connected. If `NODE_ENV=production` and `DATABASE_URL` is missing, the server intentionally refuses to start rather than silently using ephemeral local files.

This version keeps the existing application data shape in JSONB collections to avoid breaking current routes. Existing JSON data is imported only when a collection does not yet exist in PostgreSQL. PostgreSQL is the source of truth after initialization. Back up the database before replacing/resetting it.

**Operational scope:** admin movie CRUD, account block/unblock/VIP flags, payment status updates, pricing/site settings and activity logs persist in PostgreSQL. Blocking is enforced at email/password login. Movie publishing into the public third-party UG MOV catalogue, actual payment-provider refunds/settlement, SMS/WhatsApp delivery, live ad serving/click analytics and watch/search analytics still require their respective provider or customer-site integrations. Payment approval here updates the recorded payment state; it does not independently verify or transfer money.


## Super admin and administrator promotion

The account configured by `ADMIN_EMAIL` and `ADMIN_PASSWORD` is the permanent super admin. After signing in, it sees **Manage admins**, where it can promote trusted administrators using their email, name and a password of at least 12 characters, and revoke/reactivate their access. Promoted administrators can use the regular admin dashboard but cannot manage other admins. Promoted-admin passwords are stored as salted scrypt hashes in the PostgreSQL-backed `admins` collection. The super admin credentials remain in Render environment variables. Keep the super admin account private.


## Deploy to Railway, Render or other hosts

See [DEPLOYMENT-GUIDE.md](DEPLOYMENT-GUIDE.md). This project includes a Dockerfile, Railway configuration, Render Blueprint, Procfile and `/health` endpoint. All production hosts should provide a managed PostgreSQL database through `DATABASE_URL`; the app reads the platform-provided `PORT`.

## 2026-12-25 corrected staging build

See `SECURITY-HARDENING.md` for the changes and mandatory launch blockers. In particular, streaming/download proxy routes and unsigned payment callbacks are intentionally fail-closed until authenticated subscription entitlement checks and the official provider verification contract are implemented. Do not advertise payment or offline-download features as live in this build.

Run `npm run check` before deployment. Use fresh secrets and rotate all credentials previously shared in chat.
