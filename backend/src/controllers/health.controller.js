const createHealthHandler = (pool) => async (req, res) => {
  try {
    await pool.query("SELECT 1");
    return res.status(200).json({
      success: true,
      status: "ok",
      checks: { application: "ok", database: "ok" },
    });
  } catch {
    return res.status(503).json({
      success: false,
      status: "unavailable",
      checks: { application: "ok", database: "unavailable" },
    });
  }
};

module.exports = createHealthHandler;
