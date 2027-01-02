import { Router } from "express";
import {
  adminAuthenticate,
  requireRole,
} from "../middleware/authenticationMiddleware.js";
import { validateStaffParams } from "../middleware/staffValidation.js";
import { loginLimiter } from "../middleware/rateLimit.js";
import {
  updateProfile,
  listStaff,
  inviteStaff,
  staffDetail,
  updateAccount,
  resendAccountInvitation,
  requestPasswordReset,
  teacherDirectory,
} from "../controllers/admin.controller.js";
import {
  familyAccountDetail,
  inviteFamilyAccount,
  listFamilyAccounts,
  reviewChild,
  overrideGuardianDecision,
  setAdminFamilyLink,
  setAdminStudentPlacement,
} from "../controllers/admin-family.controller.js";
import { recordId } from "../services/family.service.js";
import operations from "./operations.routes.js";

const router: Router = Router();
router.use(operations);

/* Middleware */
// Staff administration is restricted to Super Admins.
router.use("/staff", adminAuthenticate, requireRole(["superadmin"]));

// Checks the staff category and account ID before handling staff-specific requests.
router.use("/staff/:category/:id", validateStaffParams);

/* Routes */

// Lets a signed-in administrator update their own name or phone number.
router.patch("/profile/admin", adminAuthenticate, updateProfile);

// Lists teacher or administrator accounts with pagination, search, and status filters.
router.get("/staff", listStaff);

// Creates a pending staff account and queues an invitation email.
router.post("/staff", inviteStaff);

// Returns staff details, including a signed photo URL when a photo exists.
router.get("/staff/:category/:id", staffDetail);

// Updates staff profile fields, role, or status and revokes existing sessions.
router.patch("/staff/:category/:id", updateAccount());

// Queues a new invitation for a pending staff account and invalidates earlier links.
router.post("/staff/:category/:id/invite", resendAccountInvitation());

for (const category of ["student", "parent"] as const) {
  const path = `/${category}s`;
  router.use(
    path,
    adminAuthenticate,
    requireRole(["superadmin", "admissions"]),
  );
  router.use(`${path}/:id`, (req, _res, next) => {
    recordId(req.params.id);
    next();
  });
  router.get(path, listFamilyAccounts(category));
  router.post(path, inviteFamilyAccount(category));
  router.get(`${path}/:id`, familyAccountDetail(category));
  router.patch(`${path}/:id`, updateAccount(category));
  router.post(`${path}/:id/invite`, resendAccountInvitation(category));
}
router.patch("/students/:id/parents/:parentId", setAdminFamilyLink);
router.patch("/students/:id/placement", setAdminStudentPlacement);
router.patch("/parents/:id/children/:studentId/override", requireRole(["superadmin"]), overrideGuardianDecision);
router.patch("/parents/:id/children/:studentId", reviewChild);

// Lets a signed-in administrator queue a password reset email for an active account.
router.post(
  "/accounts/reset",
  adminAuthenticate,
  loginLimiter,
  requestPasswordReset,
);

// Lists active teachers' names for Super Admins and records administrators.
router.get(
  "/teachers/directory",
  adminAuthenticate,
  requireRole(["superadmin", "records"]),
  teacherDirectory,
);

export default router;
