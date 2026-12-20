require("dotenv").config();

const app = require("./app");
const needExpirationWorker = require("./services/needExpiration.worker");
const pool = require("./config/database");
const privateDocumentStorage = require("./services/privateDocumentStorage.service");

const PORT = Number(process.env.PORT || 5000);
let shuttingDown = false;
let server;

const shutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;

  const closed = server
    ? new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    : Promise.resolve();
  const forceClose = setTimeout(() => server?.closeAllConnections?.(), 15000);
  forceClose.unref?.();

  try {
    await needExpirationWorker.stop();
    await closed;
  } catch (error) {
    console.error(`Shutdown cleanup failed (code=${error?.code || "UNKNOWN"})`);
    process.exitCode = 1;
  } finally {
    clearTimeout(forceClose);
    await pool.end().catch((error) => {
      console.error(`Database pool shutdown failed (code=${error?.code || "UNKNOWN"})`);
      process.exitCode = 1;
    });
    console.log(`NGO Connect stopped after ${signal}`);
  }
};

const start = async () => {
  try {
    await privateDocumentStorage.assertConfigured();
    await pool.query("SELECT 1");
    server = app.listen(PORT, () => {
      console.log(`NGO Connect API listening on port ${PORT}`);
      needExpirationWorker.start();
    });
  } catch (error) {
    console.error(`NGO Connect startup failed (code=${error?.publicCode || error?.code || "UNKNOWN"})`);
    process.exitCode = 1;
    await pool.end();
  }
};

process.once("SIGINT", () => { void shutdown("SIGINT"); });
process.once("SIGTERM", () => { void shutdown("SIGTERM"); });

void start();
