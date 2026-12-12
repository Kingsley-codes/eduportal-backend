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
import { randomUUID } from "node:crypto";
import schoolRouter from "./routes/school.routes.js";
import accountRouter from "./routes/account.routes.js";
import adminRouter from "./routes/admin.routes.js";
import teacherRouter from "./routes/teacher.routes.js";
import parentRouter from "./routes/parent.routes.js";
import studentRouter from "./routes/student.routes.js";

const allowedOrigins = [
  process.env.FRONTEND_URL,
  "https://www.scopytrade.com",
  process.env.FRONTEND_LOCALHOST,
].filter(Boolean) as string[];

const app: express.Application = express();
const server = createServer(app);

// Middleware
app.use((req, res, next) => {
  res.setHeader("X-Request-Id", randomUUID());
  res.setHeader("Cache-Control", "no-store");
  const origin = req.get("origin");
  if (
    !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
    origin &&
    !allowedOrigins.includes(origin)
  ) {
    res.status(403).json({ status: "fail", message: "Origin not allowed" });
    return;
  }
  next();
});

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin))
        return callback(null, true);
      return callback(new Error("CORS origin denied"));
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "X-CSRF-Token",
      "Idempotency-Key",
      "X-Account-Token",
    ],
  }),
);

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use("/api", express.json({ limit: "100kb" }));
app.use("/api", compression());
app.use("/api", cookieParser());
app.use("/api", express.urlencoded({ extended: false, limit: "100kb" }));
app.use("/api", helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));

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
app.use("/api/admin", adminRouter);
app.use("/api/account", accountRouter);
app.use("/api/teacher", teacherRouter);
app.use("/api/parent", parentRouter);
app.use("/api/student", studentRouter);
app.use("/api/school", schoolRouter);

export { server };
export default app;
