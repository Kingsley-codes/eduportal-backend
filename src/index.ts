import "dotenv/config";
import app, { server } from "./app.js";
import mongoose from "mongoose";
import type { Request, Response } from "express";
import { deliverNextEmail } from "./services/email.service.js";

const PORT = process.env.PORT || 4000;
const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  throw new Error("MONGODB_URI is not defined");
}

// Connect to MongoDB Atlas
try {
  await mongoose.connect(MONGODB_URI);
  console.log("MongoDB Connected Successfully");
} catch (error) {
  console.error("Application initialization error:", error);
  process.exit(1);
}

// Define a simple route for testing
app.get("/api", (req: Request, res: Response) => {
  res.json({ message: "Hello from Express API!" });
});

app.use((err: any, req: any, res: any, _next: any) => {
  console.error("Unhandled request error", {
    method: req.method,
    path: req.originalUrl,
    name: err?.name,
  });
  const status = err?.type === "entity.too.large" ? 413 : 500;
  res.status(status).json({
    status: "error",
    message:
      status === 413 ? "Request body is too large" : "Internal Server Error",
  });
});

let shuttingDown = false;
let emailWorkerTimer: ReturnType<typeof setTimeout> | undefined;
let emailWorkerRun: Promise<void> | undefined;

function scheduleEmailWorker() {
  emailWorkerTimer = setTimeout(() => {
    emailWorkerRun = deliverNextEmail()
      .then(() => undefined)
      .catch(() => {
        console.error(
          "[Email worker] Queue processing failed; will try again in 5 seconds.",
        );
      })
      .finally(() => {
        if (!shuttingDown) scheduleEmailWorker();
      });
  }, 5000);
  emailWorkerTimer.unref();
}

async function gracefulShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("[App] Shutting down gracefully...");
  clearTimeout(emailWorkerTimer);
  try {
    await Promise.all([
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
      emailWorkerRun,
    ]);
    await mongoose.disconnect();
    console.log("[App] Server and email worker stopped");
  } catch {
    console.error("[App] Graceful shutdown failed");
    process.exitCode = 1;
  }
}

process.on("SIGTERM", gracefulShutdown);
process.on("SIGINT", gracefulShutdown);

// Use HTTP server (not app) to support WebSocket upgrades
server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  if (!shuttingDown) scheduleEmailWorker();
  // console.log(`WebSocket available at ws://localhost:${PORT}/ws/trades`);
});
