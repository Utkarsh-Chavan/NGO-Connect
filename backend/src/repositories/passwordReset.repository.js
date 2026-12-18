const insertToken = async (client, { userId, tokenHash, ttlSeconds }) => {
  const result = await client.query(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, clock_timestamp() + ($3::integer * INTERVAL '1 second'))
     RETURNING token_id, expires_at`,
    [userId, tokenHash, ttlSeconds]
  );
  return result.rows[0];
};

const findTokenOwner = async (client, tokenHash) => {
  const result = await client.query(
    `SELECT token_id, user_id FROM password_reset_tokens WHERE token_hash = $1`,
    [tokenHash]
  );
  return result.rows[0] || null;
};

const findTokenForUpdate = async (client, tokenHash) => {
  const result = await client.query(
    `SELECT token_id, user_id, expires_at, consumed_at, invalidated_at
       FROM password_reset_tokens WHERE token_hash = $1 FOR UPDATE`,
    [tokenHash]
  );
  return result.rows[0] || null;
};

const consumeToken = async (client, tokenId) => {
  const result = await client.query(
    `UPDATE password_reset_tokens SET consumed_at = clock_timestamp()
      WHERE token_id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL
        AND expires_at > clock_timestamp() RETURNING token_id, user_id`,
    [tokenId]
  );
  return result.rows[0] || null;
};

const invalidateOutstandingTokens = async (client, userId, exceptTokenId = null) => {
  await client.query(
    `UPDATE password_reset_tokens SET invalidated_at = clock_timestamp()
      WHERE user_id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL
        AND ($2::uuid IS NULL OR token_id <> $2::uuid)`,
    [userId, exceptTokenId]
  );
};

module.exports = { insertToken, findTokenOwner, findTokenForUpdate, consumeToken, invalidateOutstandingTokens };
