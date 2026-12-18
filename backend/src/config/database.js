const { Pool } = require("pg");
require("dotenv").config();

const ssl = process.env.DB_SSL === "true"
  ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false" }
  : undefined;

const discretePoolConfig = {
      host: process.env.DB_HOST,
      port: process.env.DB_PORT,
      database: process.env.DB_NAME,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
    };
const poolConfig = process.env.DB_CONNECTION_MODE === "discrete" || !process.env.DATABASE_URL
  ? discretePoolConfig
  : { connectionString: process.env.DATABASE_URL };

const pool = new Pool({
  ...poolConfig,
  ...(ssl ? { ssl } : {}),
  connectionTimeoutMillis: Number(process.env.DB_CONNECTION_TIMEOUT_MS || 10000),
  keepAlive: true,
});

pool.on("error", (error) => {
  console.error(`Unexpected PostgreSQL error (code=${error?.code || "UNKNOWN"})`);
});

module.exports = pool;
