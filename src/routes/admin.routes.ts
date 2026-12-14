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
  updateStaff,
  resendInvitation,
  requestPasswordReset,
  teacherDirectory,
} from "../controllers/admin.controller.js";

const router: Router = Router();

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
router.patch("/staff/:category/:id", updateStaff);

// Queues a new invitation for a pending staff account and invalidates earlier links.
router.post("/staff/:category/:id/invite", resendInvitation);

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
