import express, { type ErrorRequestHandler } from "express";
import compression from "compression";
import "dotenv/config";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import cors from "cors";
import { createServer } from "http";
import { WebSocketServer } from "ws";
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
import { HttpError } from "./helpers/platform.js";
import { flutterwaveWebhook } from "./controllers/payments.controller.js";
import { verifyToken, type PrincipalType } from "./helpers/jwtHelper.js";
import Admin from "./models/admin.model.js";
import Teacher from "./models/teacher.model.js";
import Parent from "./models/parent.model.js";
import Student from "./models/student.model.js";
import { addRealtimeClient } from "./services/realtime.service.js";

const allowedOrigins = [
  process.env.FRONTEND_URL,
  "https://www.scopytrade.com",
  process.env.FRONTEND_LOCALHOST,
].filter(Boolean) as string[];

const app: express.Application = express();
const server = createServer(app);
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
async function socketAccount(principal: "admin" | "teacher" | "parent" | "student", id: string) {
  if (principal === "admin") return Admin.findById(id).select("_id status +sessionVersion");
  if (principal === "teacher") return Teacher.findById(id).select("_id status +sessionVersion");
  if (principal === "parent") return Parent.findById(id).select("_id status +sessionVersion");
  return Student.findById(id).select("_id status +sessionVersion");
}
server.on("upgrade", async (request, socket, head) => {
  try {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") throw new Error("Unknown socket path");
    const origin = request.headers.origin;
    if (origin && !allowedOrigins.includes(origin)) throw new Error("Origin denied");
    const cookies = Object.fromEntries((request.headers.cookie ?? "").split(";").map((part) => {
      const index = part.indexOf("=");
      return index < 0 ? ["", ""] : [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
    }));
    const principal = (["admin", "teacher", "parent", "student"] as const).find((name) => cookies[`${name}_token`]);
    if (!principal) throw new Error("Authentication required");
    const payload = verifyToken(cookies[`${principal}_token`]!, principal as PrincipalType);
    const account = await socketAccount(principal, payload.sub);
    if (!account || account.status !== "active" || account.sessionVersion !== payload.sv) throw new Error("Invalid session");
    sockets.handleUpgrade(request, socket, head, (client) => {
      addRealtimeClient(`${principal}:${account._id}`, client);
      if (principal === "admin") addRealtimeClient("admin:support", client);
      client.send(JSON.stringify({ type: "connected" }));
    });
  } catch {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    socket.destroy();
  }
});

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
app.post("/api/payments/flutterwave/webhook", flutterwaveWebhook);

app.get("/api", (_req, res) => {
  res.json({ message: "Hello from Express API!" });
});

const handleRequestError: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof HttpError) {
    res.status(error.statusCode).json({
      status: error.statusCode < 500 ? "fail" : "error",
      message: error.message,
    });
    return;
  }
  if (error?.type === "entity.too.large") {
    res
      .status(413)
      .json({ status: "error", message: "Request body is too large" });
    return;
  }
  if (error?.name === "MulterError") {
    res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
      status: "fail", message: error.code === "LIMIT_FILE_SIZE" ? "The photo must be 5 MB or smaller" : "Upload one photo with the application form",
    });
    return;
  }
  if (error?.code === 11000) {
    res.status(409).json({ status: "fail", message: "A conflicting record already exists. Reload and try again." });
    return;
  }
  console.error("Unhandled request error", {
    method: req.method,
    path: req.path,
    requestId: res.getHeader("X-Request-Id"),
    name: error?.name,
    code: error?.code,
  });
  res.status(500).json({ status: "error", message: "Internal Server Error" });
};
app.use(handleRequestError);

export { server };
export default app;
