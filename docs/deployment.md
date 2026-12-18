# NGO Connect deployment

## Deployment shape

The checked-in [`render.yaml`](../render.yaml) describes one Render Node web
service. It builds Angular and serves the production bundle from Express; API
requests stay on the same origin under `/api`, and Express serves `index.html`
for browser-side routes such as `/login` and `/verify-email`. This avoids a
hard-coded frontend host or production localhost API URL.

Use a separate managed PostgreSQL project for the deployment. The project does
not connect to, copy, or migrate the local `ngo_connect` database. The current
suggested no-cost database is Neon Free. The Blueprint uses the documented
`ngo_connect_runtime` login and separate host, port, database, username and
password settings. Set `DB_HOST` and `DB_PASSWORD` in Render's private
environment settings; do not use the owner role. `DB_SSL=true` and
`DB_SSL_REJECT_UNAUTHORIZED=true` enable verified TLS.

### Database setup

For a new empty hosted database, use `database/schema.sql` and `database/seed.sql`
once. Do not apply the final schema after migrations, and do not apply migrations
to the existing local database. Follow the roles and ownership steps in
[`database/MIGRATIONS.md`](../database/MIGRATIONS.md): create separate
`ngo_connect_owner` and `ngo_connect_runtime` roles, apply the schema as the
owner, and configure Render with the restricted runtime login. Do this in the
hosted provider's protected SQL console/credential manager. Do not grant
the backend login owner, superuser, database-creation, or role-creation rights.
The service runs `SELECT 1` before listening, and `/api/health` checks the
database on each request, returning HTTP 503 if it is unavailable.

### Password recovery

Before deploying the password recovery endpoints, apply
`database/migrations/007_password_reset_tokens.sql` once as
`ngo_connect_owner` to the existing production schema. Do not apply it if the
table already exists; inspect the database first. Fresh databases receive the
same table from `database/schema.sql`. No migration runs automatically at
startup. The migration grants the runtime role access to reset-token rows and
UPDATE on `users.password_hash` only.

Password reset messages use the existing Resend configuration
(`RESEND_API_KEY` and optional `RESEND_FROM_EMAIL`). Set `PASSWORD_RESET_URL`
only when the Angular frontend is hosted at a different origin; it must be an
HTTPS absolute URL ending in `/reset-password`. When Express serves Angular on
Render, the backend builds this URL from `RENDER_EXTERNAL_HOSTNAME`. Tokens are
sent in the URL fragment, expire after one hour, are single-use, and are stored
only as SHA-256 hashes. The forgot-password endpoint always responds generically
to avoid revealing registered email addresses.
Recovery rate limits are held in bounded per-process memory, suitable for the
current single-instance Render service. Use a shared store before scaling to
multiple backend instances.

If the hosted database is not empty, stop and inspect it before applying
anything. Review the migration state and run only confirmed missing migrations
001–007, in order, as described in `database/MIGRATIONS.md`. Never drop,
truncate, or overwrite an existing database for deployment.

The schema only seeds the Cause and Skills catalogs. It does not seed needs,
accounts, or demo engagements. Create any first Admin account using the
documented controlled local Admin provisioning procedure; public registration
does not create Admin accounts.

## Platform setup

1. In Render, create a Blueprint from this repository and select `master` (or
   the intended reviewed branch). Inspect the planned resources before applying
   the Blueprint; it creates only a web service, not a database.
2. Provision a separate PostgreSQL project and initialize it as above.
3. In the Render service's private environment settings, provide `DB_HOST`,
   `DB_PASSWORD`, and `RESEND_API_KEY`; use a Resend sending key and keep it
   private. The Blueprint sets `RESEND_FROM_EMAIL=onboarding@resend.dev` for
   initial testing. Resend's testing sender can only deliver to the account's
   verified email; verify a domain with Resend before sending to other users.
   `EMAIL_VERIFICATION_URL` is optional on Render: when unset, the backend
   builds the verification link from Render's service hostname and
   `/verify-email`.
   Add the exact frontend origin as `CORS_ORIGINS` when the separate Vercel
   frontend has a stable URL. The Blueprint fixes
   `DB_NAME=neondb`, `DB_USER=ngo_connect_runtime`, `DB_PORT=5432`, verified
   TLS, and generates `JWT_SECRET`. Do not replace the generated JWT secret
   with a shared or checked-in value. `CORS_ORIGINS` is a comma-separated list
   of exact origins; keep it empty until the separate frontend has a stable
   URL.
4. Deploy and wait for `/api/health` to pass. The service's own
   `https://<render-host>/api/health` is both the backend API base origin and
   the health URL. The frontend uses same-origin `/api`.
5. Create the first Admin securely, then test public browse endpoints, sign-in,
   a protected endpoint, and a nested URL refresh.

`CORS_ORIGINS` accepts a comma-separated exact-origin allowlist if the frontend
is later hosted separately. Local development automatically allows
`http://localhost:4200` and `http://127.0.0.1:4200`; in production, add only
the deployed frontend origin(s). Do not use `*` for credentialed origins.

## Features intentionally unavailable until configured

- **Email verification:** Resend delivery uses `RESEND_API_KEY` from the
  environment and the default testing sender above. Until a valid key and a
  verified recipient are configured, registration reports delivery failure
  safely and resend keeps its non-enumerating response. Password-reset email
  routes are not implemented in the current backend.
- **Private NGO documents:** the current adapter stores documents on a local
  private filesystem. The Render free web service has an ephemeral filesystem,
  so `PRIVATE_DOCUMENT_STORAGE_PATH` is deliberately unset and private uploads
  fail closed. Do not enable uploads on ephemeral storage. A persistent private
  storage adapter/service must be selected and tested before enabling this
  workflow publicly.
- **NGO approval and Admin:** the schema includes the workflows, but a fresh
  deployment starts without users or Admins. Admin-only and approved-NGO
  operations remain unavailable until accounts are securely provisioned.

## Free-tier limits to review

Render's free web services sleep after 15 minutes without traffic and take
about a minute to wake. Their filesystem is ephemeral. Render's free PostgreSQL
databases expire after 30 days, so the Blueprint intentionally does not create
one. Neon Free currently advertises 1 GB per project and 100 compute-hours per
month, and scales idle compute to zero. Check current provider quotas and
billing/usage settings before creating resources. A free-tier service is a
capstone/demo host, not a production reliability guarantee.

## Local pre-deploy checks

From `backend/`, run `npm test` and, only with a configured `TEST_DATABASE_URL`
that names exactly `ngo_connect_test`, `npm run test:integration`. From
`frontend/`, run `npm test -- --watch=false` and `npm run build`. The Render
service cannot pass its readiness check until the separate hosted database is
initialized and the private `DATABASE_URL` is configured.
