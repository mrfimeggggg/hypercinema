# Security and launch-readiness notes

This package is a hardened **development/staging build**, not a claim that a licensed streaming and payment service is production-ready.

## Changes in this build

- New account passwords use Node.js `scrypt` with a per-user random salt. Existing legacy SHA-256 password records are upgraded after a successful login.
- Login sessions use random server-side tokens; authenticated profile and payment routes require the token. Payment status is scoped to the signed-in account.
- The browser API helper attaches the session bearer token automatically.
- Cross-origin wildcard response headers were removed.
- Generic unauthenticated media/download proxy endpoints are disabled. They previously allowed playback/download without a server-side subscription entitlement check.
- Unsigned payment webhooks are disabled. Provider-reported status alone does not activate a paid subscription. An administrator may manually reconcile a payment only after independently confirming it in the provider dashboard.
- UG MOV client now uses Node's built-in `fetch`, a request timeout, and refuses to run without a configured API key.

## Required before accepting customer payments or enabling playback

1. Obtain the current official MarzPay API and webhook documentation. Implement and test the exact signature verification, merchant reference, amount, currency, and idempotency checks. Do not enable the callback based on guessed field names.
2. Confirm the current UG MOV API contract and rights to stream/download each item. Add authenticated entitlement checks to the stream and download proxy, including trial-vs-paid download restrictions, before enabling those routes.
3. Move session storage to a persistent shared store for multi-instance production deployments. The current in-memory session map is lost on restart and is not shared across instances.
4. Replace the JSON-file development storage with a transactional database for concurrent production writes. PostgreSQL JSONB persistence is included, but it is not a normalized subscription/payment ledger and does not provide all required payment locking/idempotency guarantees.
5. Configure strong unique secrets and rotate any credentials previously pasted into chat: UG MOV key, MarzPay key/secret, JWT/session secrets, and administrator password. Do not reuse exposed values.
6. Confirm you have distribution rights for all video content and artwork.

## Configuration

Copy `.env.example` to `.env`, use fresh values for every secret, and configure the provider/database variables in the hosting dashboard. `.env` is ignored by Git and is not included in this archive.
