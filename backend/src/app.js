const express = require("express");
const cors = require("cors");
const path = require("node:path");
const fs = require("node:fs");

const errorHandler = require("./middleware/error.middleware");
const createHealthHandler = require("./controllers/health.controller");
const pool = require("./config/database");
const authRoutes = require("./routes/auth.routes");
const userRoutes = require("./routes/user.routes");
const ngoRoutes = require("./routes/ngo.routes");
const causeRoutes = require("./routes/cause.routes");
const skillRoutes = require("./routes/skill.routes");
const needRoutes = require("./routes/need.routes");
const volunteerApplicationRoutes = require("./routes/volunteerApplication.routes");
const contributionRoutes = require("./routes/contribution.routes");
const matchingRoutes = require("./routes/matching.routes");
const adminRoutes = require("./routes/admin.routes");
const engagementContactRoutes = require("./routes/engagementContact.routes");
const notificationRoutes = require("./routes/notification.routes");

const app = express();
app.set("trust proxy", 1);

const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);

if (process.env.NODE_ENV !== "production") {
  allowedOrigins.add("http://localhost:4200");
  allowedOrigins.add("http://127.0.0.1:4200");
}

if (process.env.RENDER_EXTERNAL_HOSTNAME) {
  allowedOrigins.add(`https://${process.env.RENDER_EXTERNAL_HOSTNAME}`);
}

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
}));
app.use(express.json());

app.get("/api/health", createHealthHandler(pool));

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/ngos", ngoRoutes);
app.use("/api/causes", causeRoutes);
app.use("/api/skills", skillRoutes);
app.use("/api/needs", needRoutes);
app.use("/api", volunteerApplicationRoutes);
app.use("/api", contributionRoutes);
app.use("/api/engagements", engagementContactRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/matching", matchingRoutes);
app.use("/api/admin", adminRoutes);

if (process.env.SERVE_FRONTEND === "true") {
  const frontendDirectory = path.resolve(
    process.env.FRONTEND_DIST_PATH || path.resolve(__dirname, "../../frontend/dist/ngo-connect/browser")
  );
  const frontendIndex = path.join(frontendDirectory, "index.html");

  if (!fs.existsSync(frontendIndex)) {
    throw new Error("SERVE_FRONTEND is enabled, but the Angular production index.html was not found");
  }

  app.use(express.static(frontendDirectory, { index: false, maxAge: "1y", immutable: true }));
  app.get(/^\/(?!api(?:\/|$)).*/, (req, res, next) => {
    res.sendFile(frontendIndex, (error) => {
      if (error) next(error);
    });
  });
}

app.use(errorHandler);

module.exports = app;
