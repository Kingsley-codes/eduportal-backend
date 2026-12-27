import { Router } from "express";
import { readGradingScale, saveGradingScale } from "../controllers/coursework.controller.js";
import { listReviewReports, reviewTermReport } from "../controllers/term-reports.controller.js";
import {
  adminAuthenticate,
  requireRole,
} from "../middleware/authenticationMiddleware.js";
import {
  catalog,
  saveCatalog,
  deleteCatalog,
  assignmentOptions,
  listAssignments,
  setAssignment,
  endAssignment,
} from "../controllers/catalog.controller.js";
import {
  getSettings,
  saveSettings,
} from "../controllers/settings.controller.js";
import {
  saveSession,
  activateTerm,
  enrollmentRoster,
  placeStudent,
  setPromotion,
  previewRollover,
  executeRollover,
} from "../controllers/sessions.controller.js";
import {
  auditDetail,
  auditFilters,
  listAudit,
} from "../controllers/audit.controller.js";
import {
  changeFeeStatus,
  listFeeAssessments,
  listFees,
  searchFeeStudents,
  saveFee,
} from "../controllers/admin-fees.controller.js";
import { initiateOnlineRefund, listFinanceLedger, recordManualPayment, recordManualRefund, refreshRefundStatus, verifyAdminPayment } from "../controllers/payments.controller.js";
import { adminTicketMessage, changeTicketMessage, listSupportTickets, resolveSupportTicket } from "../controllers/support.controller.js";
import { createAdminNotification } from "../controllers/admin-notifications.controller.js";
import { listAdminAttendance } from "../controllers/admin-attendance.controller.js";

const router: Router = Router();
const superOnly = requireRole(["superadmin"]);
const records = requireRole(["superadmin", "records"]);
const placement = requireRole(["superadmin", "admissions", "records"]);
const finance = requireRole(["superadmin", "finance"]);
const supportStaff = requireRole(["superadmin", "finance", "records", "admissions"]);

router.get("/settings", adminAuthenticate, superOnly, getSettings);
router.patch("/settings", adminAuthenticate, superOnly, saveSettings);
router.get("/grading-scale", adminAuthenticate, records, readGradingScale);
router.patch("/grading-scale", adminAuthenticate, records, saveGradingScale);
router.get("/reports", adminAuthenticate, records, listReviewReports);
router.post("/notifications", adminAuthenticate, requireRole(["superadmin", "admissions", "records"]), createAdminNotification);
router.get("/attendance", adminAuthenticate, requireRole(["superadmin", "records", "admissions"]), listAdminAttendance);
router.patch("/reports/:id", adminAuthenticate, records, reviewTermReport);

router.get(
  "/academics",
  adminAuthenticate,
  requireRole(["superadmin", "admissions", "records", "finance"]),
  catalog,
);
for (const kind of ["levels", "classes", "departments", "subjects"] as const) {
  router.post(
    `/academics/${kind}`,
    adminAuthenticate,
    records,
    saveCatalog(kind),
  );
  router.patch(
    `/academics/${kind}/:id`,
    adminAuthenticate,
    records,
    saveCatalog(kind),
  );
  router.delete(
    `/academics/${kind}/:id`,
    adminAuthenticate,
    records,
    deleteCatalog(kind),
  );
}
router.get(
  "/academics/teachers",
  adminAuthenticate,
  records,
  assignmentOptions,
);
router.get(
  "/academics/assignments",
  adminAuthenticate,
  records,
  listAssignments,
);
router.post(
  "/academics/assignments",
  adminAuthenticate,
  records,
  setAssignment,
);
router.delete(
  "/academics/assignments/:id",
  adminAuthenticate,
  records,
  endAssignment,
);

router.post("/academics/sessions", adminAuthenticate, records, saveSession);
router.patch(
  "/academics/sessions/:id",
  adminAuthenticate,
  records,
  saveSession,
);
router.post(
  "/academics/terms/activate",
  adminAuthenticate,
  records,
  activateTerm,
);
router.get(
  "/academics/enrollments",
  adminAuthenticate,
  placement,
  enrollmentRoster,
);
router.post(
  "/academics/enrollments",
  adminAuthenticate,
  placement,
  placeStudent,
);
router.patch(
  "/academics/enrollments/:id/promotion",
  adminAuthenticate,
  records,
  setPromotion,
);
router.post(
  "/academics/rollover/preview",
  adminAuthenticate,
  records,
  previewRollover,
);
router.post("/academics/rollover", adminAuthenticate, records, executeRollover);

router.use("/audit", adminAuthenticate, superOnly);
router.get("/audit", listAudit);
router.get("/audit/filters", auditFilters);
router.get("/audit/:id", auditDetail);

router.get("/support-tickets", adminAuthenticate, supportStaff, listSupportTickets);
router.post("/support-tickets/:id/messages", adminAuthenticate, supportStaff, adminTicketMessage);
router.patch("/support-tickets/:id/messages/:messageId", adminAuthenticate, supportStaff, changeTicketMessage("admin"));
router.delete("/support-tickets/:id/messages/:messageId", adminAuthenticate, supportStaff, changeTicketMessage("admin", true));
router.post("/support-tickets/:id/resolve", adminAuthenticate, supportStaff, resolveSupportTicket);

router.use("/fees", adminAuthenticate, finance);
router.get("/fees/ledger", listFinanceLedger);
router.post("/fees/payments/verify", verifyAdminPayment);
router.post("/fees/payments/manual", recordManualPayment);
router.post("/fees/refunds/online", initiateOnlineRefund);
router.post("/fees/refunds/manual", recordManualRefund);
router.post("/fees/refunds/:id/refresh", refreshRefundStatus);
router.get("/fees", listFees);
router.get("/fees/students/search", searchFeeStudents);
router.get("/fees/assessments", listFeeAssessments);
router.post("/fees", saveFee);
router.patch("/fees/:id", saveFee);
router.post("/fees/:id/submit", changeFeeStatus("submit"));
router.post("/fees/:id/approve", superOnly, changeFeeStatus("approve"));
router.post("/fees/:id/reject", superOnly, changeFeeStatus("reject"));

export default router;
