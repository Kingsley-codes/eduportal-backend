import { Router } from "express";
import {
  adminAuthenticate,
  requireRole,
} from "../middleware/authenticationMiddleware.js";
import {
  catalog,
  saveCatalog,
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
  admissionDetail,
  approveAdmission,
  correctAdmission,
  listAdmissions,
  rejectAdmission,
} from "../controllers/admin-admissions.controller.js";
import { auditDetail, listAudit } from "../controllers/audit.controller.js";
import {
  changeFeeStatus,
  listFeeAssessments,
  listFees,
  saveFee,
} from "../controllers/admin-fees.controller.js";

const router: Router = Router();
const superOnly = requireRole(["superadmin"]);
const records = requireRole(["superadmin", "records"]);
const admissions = requireRole(["superadmin", "admissions"]);
const placement = requireRole(["superadmin", "admissions", "records"]);
const finance = requireRole(["superadmin", "finance"]);

router.get("/settings", adminAuthenticate, superOnly, getSettings);
router.patch("/settings", adminAuthenticate, superOnly, saveSettings);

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

router.use("/admissions", adminAuthenticate, admissions);
router.get("/admissions", listAdmissions);
router.get("/admissions/:id", admissionDetail);
router.patch("/admissions/:id", correctAdmission);
router.post("/admissions/:id/approve", approveAdmission);
router.post("/admissions/:id/reject", rejectAdmission);

router.use("/audit", adminAuthenticate, superOnly);
router.get("/audit", listAudit);
router.get("/audit/:id", auditDetail);

router.use("/fees", adminAuthenticate, finance);
router.get("/fees", listFees);
router.get("/fees/assessments", listFeeAssessments);
router.post("/fees", saveFee);
router.patch("/fees/:id", saveFee);
router.post("/fees/:id/submit", changeFeeStatus("submit"));
router.post("/fees/:id/approve", superOnly, changeFeeStatus("approve"));
router.post("/fees/:id/reject", superOnly, changeFeeStatus("reject"));

export default router;
