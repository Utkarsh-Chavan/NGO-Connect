-- NGO Connect migration 007: secure single-use password reset tokens.
-- Apply once as ngo_connect_owner after reviewing database/MIGRATIONS.md.
BEGIN;

CREATE TABLE public.password_reset_tokens (
    token_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    token_hash BYTEA NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    invalidated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_password_reset_tokens_user
        FOREIGN KEY (user_id) REFERENCES public.users(user_id) ON DELETE CASCADE,
    CONSTRAINT chk_password_reset_token_hash_length
        CHECK (octet_length(token_hash) = 32),
    CONSTRAINT chk_password_reset_token_expiry
        CHECK (expires_at > created_at)
);

CREATE INDEX idx_password_reset_tokens_user_created
    ON public.password_reset_tokens(user_id, created_at DESC);

REVOKE ALL PRIVILEGES ON TABLE public.password_reset_tokens FROM PUBLIC;
GRANT UPDATE (password_hash) ON TABLE public.users TO ngo_connect_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public.password_reset_tokens TO ngo_connect_runtime;

COMMIT;
