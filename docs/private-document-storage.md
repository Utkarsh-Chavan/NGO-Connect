# Private verification document storage

NGO verification files are uploaded and downloaded only through authenticated Express routes. Angular receives neither Supabase credentials nor Storage object URLs or signed URLs. PostgreSQL stores the adapter name, opaque object key, original filename, MIME type, byte count, and SHA-256 digest. The current schema already includes storage_provider and storage_key; no database migration is needed.

## Supabase bucket

Use the existing bucket ngo-verification-documents. It must be private, limited to 5 MiB (5,242,880 bytes), and restricted to application/pdf, image/jpeg, and image/png. Do not add client policies that grant anonymous or NGO user access. The backend startup verifies that the bucket exists and matches these settings. Provider or bucket configuration failure prevents startup rather than selecting local storage.

## Render environment

Configure exactly these storage variables in the Render web service environment:

| Variable | Expected value |
| --- | --- |
| PRIVATE_DOCUMENT_STORAGE_PROVIDER | supabase |
| SUPABASE_URL | Supabase project URL |
| SUPABASE_SECRET_KEY | Supabase server-side secret key, stored as sensitive |
| SUPABASE_DOCUMENT_BUCKET | ngo-verification-documents |

Never put the Supabase secret in Git, Angular environment files, build arguments, logs, or local .env files. The backend uses a fixed 10 second timeout for each provider request. The Supabase client disables session persistence, automatic token refresh, and URL session detection. Errors returned to API clients are sanitized.

For local development, the provider can be local and uses the existing filesystem adapter. PRIVATE_DOCUMENT_STORAGE_PATH can select a private writable directory outside the served frontend. Do not copy production secrets into local configuration.

## Access and downloads

- NGO GET /api/ngos/me/verification/documents/:documentId scopes the database lookup to the authenticated user's userId and returns 404 for documents outside that account.
- Admin GET /api/admin/ngos/:ngoId/verification/documents/:documentId retains Admin authentication and role checks plus the NGO/document relationship check.
- Both endpoints stream through Express with Cache-Control: private, no-store and X-Content-Type-Options: nosniff. They send an allowlisted persisted MIME type and attachment disposition.
- Supabase object keys are generated UUIDs with a validated extension. Upload uses upsert: false. The server validates file extension, declared MIME, size, and signature.

## Upload consistency and cleanup

Objects are uploaded before the database transaction inserts metadata. Every attempted key is recorded before the provider request, including requests that fail ambiguously. If upload or database persistence fails, the application attempts to remove all attempted objects and returns an error. It never reports success unless metadata persistence succeeds. Cleanup diagnostics contain only safe operation categories and counts. Cleanup failure can leave an unreferenced object; confirm that no metadata row refers to a key before any operational cleanup.

There are no existing production verification documents to migrate. Existing LOCAL_PRIVATE_FILESYSTEM records remain routed to the local adapter if their private directory is available. New production submissions use Supabase. Do not remove the local adapter without a separate inventory and migration procedure.

## Verification plan

Storage unit tests use mocked Supabase clients and local/in-memory adapters. In a nonproduction environment, upload a nonsensitive test document, restart the service, and download it through the authenticated NGO endpoint. Verify that another NGO receives 404, an Individual receives 403, anonymous access receives 401, and Admin access still works. Exercise provider timeout/outage, upload failure, database rollback, and cleanup failure.
