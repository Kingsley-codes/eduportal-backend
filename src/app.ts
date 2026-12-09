import express, { NextFunction } from "express";
import compression from "compression";
import "dotenv/config";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import cors from "cors";
import { createServer } from "http";
import { sanitize } from "./middleware/mongodbSantizer.js";
import { csrfProtection } from "./middleware/csrfProtection.js";
import authRouter from "./routes/auth.routes.js";

// Rate limiting configuration
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 70,
  skip: (req) => req.method === "GET",
  message: "Too many requests from this IP, please try again later",
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

const allowedOrigins = [
  process.env.FRONTEND_URL,
  "https://www.scopytrade.com",
  process.env.FRONTEND_LOCALHOST,
].filter(Boolean) as string[];

const app: express.Application = express();
const server = createServer(app);

// ─── Graceful Shutdown ───────────────────────────────────────────────────────
async function gracefulShutdown() {
  console.log("[App] Shutting down gracefully...");

  server.close(() => {
    console.log("[App] Server closed");
    process.exit(0);
  });
}

process.on("SIGTERM", gracefulShutdown);
process.on("SIGINT", gracefulShutdown);

// Middleware
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin))
        return callback(null, true);
      return callback(new Error("CORS origin denied"));
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token", "Idempotency-Key"],
  }),
);

app.set("trust proxy", 1);

app.use("/api", express.json({ limit: "100kb" }));
app.use("/api", compression());
app.use("/api", cookieParser());
app.use("/api", express.urlencoded({ extended: false, limit: "100kb" }));
app.use("/api", helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));
app.use("/api", limiter);
// Dashboard polling has its own budget and cannot exhaust the mutation budget.
app.use(
  "/api",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 1200,
    skip: (req) => req.method !== "GET",
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }),
);
app.use((req, res, next) => {
  req.body = sanitize(req.body);
  req.params = sanitize(req.params);
  sanitize(req.query);
  next();
});
app.use("/api", csrfProtection);

// Define API routes
app.use("/api/auth", authRouter);

export { server };
export default app;
