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
  staffPhoto,
  updateStaff,
  resendInvitation,
  requestPasswordReset,
  teacherDirectory,
} from "../controllers/admin.controller.js";

const router: Router = Router();

// Lets a signed-in administrator update their own name or phone number.
router.patch("/profile/admin", adminAuthenticate, updateProfile);

// Staff administration is restricted to Super Admins.
router.use("/staff", adminAuthenticate, requireRole(["superadmin"]));

// Lists teacher or administrator accounts with pagination, search, and status filters.
router.get("/staff", listStaff);

// Creates a pending staff account and queues an invitation email.
router.post("/staff", inviteStaff);

// Checks the staff category and account ID before handling staff-specific requests.
router.use("/staff/:category/:id", validateStaffParams);

// Returns a staff account, its status history, and the latest email delivery status.
router.get("/staff/:category/:id", staffDetail);

// Serves the staff member's private profile photo as an image response.
router.get("/staff/:category/:id/photo", staffPhoto);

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
