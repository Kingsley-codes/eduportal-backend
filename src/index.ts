import "dotenv/config";
import { server } from "./app.js";
import mongoose from "mongoose";
import { deliverNextEmail } from "./services/email.service.js";
import { backfillTransactions } from "./controllers/payments.controller.js";
import { Transaction } from "./models/transaction.model.js";
import { PushSubscription } from "./models/push-subscription.model.js";
import { SupportTicket } from "./models/support-ticket.model.js";
import { cleanupNextPhoto } from "./services/media.service.js";
import {
  AcademicRevision,
  AcademicSession,
  ClassArm,
  ClassLevel,
  Department,
  Enrollment,
  SessionRollover,
  Subject,
  TeacherAssignment,
} from "./models/academics.model.js";
import { ensureLedgerIndexes, FeeAssessment, FeeStructure } from "./models/fees.model.js";
import { CourseworkScore, CourseworkSubmission, GradingScale, Scorebook, TermReport } from "./models/coursework.model.js";
import { ClassMessage, ClassNotice, TeacherNote } from "./models/class-communication.model.js";
import {
  AttendanceRegister,
  ClassOfferings,
  SubjectMeetings,
  SubjectSelection,
} from "./models/teaching.model.js";
import { migrateStudents } from "./services/student-migration.js";
import AuditLog, { backfillAuditReferences } from "./models/audit.log.model.js";
import { closeResolvedSupportTickets } from "./services/support-ticket-lifecycle.service.js";

const PORT = process.env.PORT || 4000;
const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  throw new Error("MONGODB_URI is not defined");
}

// Connect to MongoDB Atlas
try {
  await mongoose.connect(MONGODB_URI);
  await Promise.all(
    [
      AcademicRevision,
      AuditLog,
      AcademicSession,
      ClassArm,
      ClassLevel,
      Department,
      Enrollment,
      SessionRollover,
      Subject,
      TeacherAssignment,
      FeeAssessment,
      FeeStructure,
      Transaction,
      PushSubscription,
      SupportTicket,
      AttendanceRegister,
      ClassOfferings,
      SubjectMeetings,
      SubjectSelection,
      CourseworkScore,
      CourseworkSubmission,
      GradingScale,
      Scorebook,
      TermReport,
      ClassMessage,
      ClassNotice,
      TeacherNote,
    ].map((model) => model.init()),
  );
  await ensureLedgerIndexes();
  await migrateStudents();
  await backfillTransactions();
  await backfillAuditReferences();
  console.log("MongoDB Connected Successfully");
} catch (error) {
  console.error("Application initialization error:", error);
  process.exit(1);
}

let shuttingDown = false;
let emailWorkerTimer: ReturnType<typeof setTimeout> | undefined;
let emailWorkerRun: Promise<void> | undefined;
const emailPollIntervalMs = 5000;

function scheduleEmailWorker() {
  emailWorkerTimer = setTimeout(() => {
    emailWorkerRun = Promise.allSettled([
      deliverNextEmail(),
      cleanupNextPhoto(),
      closeResolvedSupportTickets(),
    ])
      .then(([email, media, tickets]) => {
        if (email.status === "rejected")
          console.error(
            "[Email worker] Queue processing failed. Retrying in 5 seconds.",
          );
        if (media.status === "rejected")
          console.error(
            "[Media cleanup] Queue processing failed. Retrying in 5 seconds.",
          );
        if (tickets.status === "rejected")
          console.error("[Support ticket lifecycle] Scheduled close failed. Retrying in 5 seconds.");
      })
      .finally(() => {
        if (!shuttingDown) scheduleEmailWorker();
      });
  }, emailPollIntervalMs);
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
  if (!shuttingDown) {
    console.log("[Email worker] Started. Polling every 5 seconds.");
    scheduleEmailWorker();
  }
  // console.log(`WebSocket available at ws://localhost:${PORT}/ws/trades`);
});
