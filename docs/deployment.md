# NGO Connect deployment

## Deployment shape

The checked-in [`render.yaml`](../render.yaml) describes one Render Node web
service. It builds Angular and serves the production bundle from Express; API
requests stay on the same origin under `/api`, and Express serves `index.html`
for browser-side routes such as `/login` and `/verify-email`. This avoids a
hard-coded frontend host or production localhost API URL.

Use a separate managed PostgreSQL project for the deployment. The project does
not connect to, copy, or migrate the local `ngo_connect` database. The current
suggested no-cost database is Neon Free; create a new project and use its pooled
or direct PostgreSQL connection URL in Render's private `DATABASE_URL` setting.
The URL is a secret: never put it in Git, a deployment file, or a chat message.
`DB_SSL=true` enables verified TLS for the database connection.

### Database setup

For a new empty hosted database, use `database/schema.sql` and `database/seed.sql`
once. Do not apply the final schema after migrations, and do not apply migrations
to the existing local database. Follow the roles and ownership steps in
[`database/MIGRATIONS.md`](../database/MIGRATIONS.md): create separate
`ngo_connect_owner` and `ngo_connect_runtime` roles, apply the schema as the
owner, and set Render's `DATABASE_URL` to the restricted runtime login. Do this
in the hosted provider's protected SQL console/credential manager. Do not grant
the backend login owner, superuser, database-creation, or role-creation rights.
The service runs `SELECT 1` before listening, so a bad or unavailable database
prevents startup instead of producing a misleading successful deploy.

If the hosted database is not empty, stop and inspect it before applying
anything. Review the migration state and run only confirmed missing migrations
001–006, in order, as described in `database/MIGRATIONS.md`. Never drop,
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
3. In the Render service's private environment settings, add the hosted
   runtime-role connection URL as `DATABASE_URL`. Render generates
   `JWT_SECRET`; do not replace it with a shared or checked-in value.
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

- **Email verification:** no production provider adapter exists. The server
  stays in `NODE_ENV=production`; local terminal-link delivery cannot run in
  production. Registration and resend do not falsely claim that email was sent
  and will fail safely until a real provider adapter and its private settings
  are added. Do not set production `NODE_ENV=development` as a workaround.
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
