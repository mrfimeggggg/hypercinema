# HYPERCINEMA deployment guide (Railway, Render and other Node hosts)

## Requirements
- Node.js 18 or newer (Node 20 LTS recommended).
- A managed PostgreSQL database for persistent accounts, subscriptions, payments and admin data.
- The provider/API credentials your features require (UG MOV, MarzPay, adult access and admin login).

The server listens on `process.env.PORT` and binds through Node's normal all-interface listener. The `/health` and `/healthz` endpoints are available for platform health checks.

## Railway
1. Push this project to a private GitHub repository, or deploy the folder using Railway's project deployment flow.
2. Create a Railway project and deploy the repository. The included `Dockerfile` and `railway.json` configure the build and `/health` check.
3. Add a PostgreSQL service in the same Railway project. In the HYPERCINEMA service, set `DATABASE_URL` to the PostgreSQL service's connection URL/reference (Railway commonly exposes this as `${{Postgres.DATABASE_URL}}`; use the exact service variable name shown in your project).
4. Add the variables listed under **Required environment variables** below.
5. Generate a public domain in Railway and set `MARZPAY_CALLBACK_URL` to `https://YOUR-DOMAIN/api/payments/webhook` if MarzPay is enabled.

## Render
1. Connect the repository to Render and choose **Blueprint**; Render can read the included `render.yaml`.
2. Confirm the web service and PostgreSQL database resources before applying. The blueprint creates a managed database on the configured plan; database charges may apply.
3. Enter the prompted secret values (`ADMIN_EMAIL`, `ADMIN_PASSWORD`, API keys, and adult-access values) in Render.
4. Deploy. Render uses `/health` as the health-check path.

If creating the service manually, use `npm install` as the build command and `npm start` as the start command, then attach PostgreSQL and set `DATABASE_URL` to its connection string.

## Other hosting providers
Use any host that supports Node.js 18+ or Docker:
- Build: `npm install` (or build the included Dockerfile).
- Start: `npm start`.
- Health check: `GET /health`.
- Set `PORT` only if the provider does not inject it automatically; the server defaults to 3000 for local use.
- Attach managed PostgreSQL and set `DATABASE_URL`.

For hosts such as Fly.io, DigitalOcean App Platform, VPS deployments, or a container host, configure the same start command, environment variables and persistent PostgreSQL connection. Do not rely on local JSON files for production data.

## Required environment variables
- `NODE_ENV=production`
- `DATABASE_URL` — managed PostgreSQL connection string. Required for durable production storage.
- `ADMIN_EMAIL` and `ADMIN_PASSWORD` — super-admin login credentials. Use a unique strong password.
- `UGMOV_API_KEY` — required for the UG MOV catalogue/stream provider.
- `MARZPAY_API_KEY`, `MARZPAY_API_SECRET` — required if MarzPay payments are enabled.
- `MARZPAY_CALLBACK_URL` — public webhook URL if the provider requires it.
- `ADULT_ACCESS_PASSCODE` and `ADULT_ACCESS_SECRET` — required if the protected adult section is enabled. Use a long random secret for `ADULT_ACCESS_SECRET`.

Optional: `UGMOV_API_URL`, `TMDB_API_KEY`, `SESSION_SECRET`, `PGSSL`. `PORT` is normally supplied by the host.

## Important
- Never commit `.env`, API keys, database URLs or passwords to GitHub. Use `.env.example` only as a template.
- Do not set `ALLOW_EPHEMERAL_STORAGE=true` for a real production site. It disables the production database startup guard but local data may be lost on restart/redeploy and may not be shared across instances. It is only for a temporary demo.
- Each hosting platform needs its own database or a reachable managed PostgreSQL database. Deploying the same code to multiple platforms does not automatically synchronize users or payments; point them at one shared database only if you deliberately want shared data and have assessed concurrent-write and security implications.
- Payment credentials and callback URLs must match the live provider account and domain. A successful deployment does not prove provider payments or movie streams work; verify those integrations separately.

## Optional HYPERCINEMA app installation (PWA)

HYPERCINEMA now includes an optional browser-based app installation experience. Visitors can continue using the website normally or choose **Install app** when their browser supports installation. The install control appears only when installation is available; on iOS and other browsers without the install prompt API, it provides the relevant Add to Home Screen instructions.

- Deploy the site over HTTPS (Railway/Render custom domains should use HTTPS).
- The web app manifest is `/manifest.webmanifest` and the service worker is `/sw.js`.
- The service worker caches a small app shell only. API, payment, authentication, and streaming endpoints are deliberately not cached.
- Installation availability and exact menu wording depend on the user's browser and device. On iPhone/iPad, use Safari's Share menu and **Add to Home Screen**.
