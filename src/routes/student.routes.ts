import { Router } from "express";
import multer from "multer";
import {
  applicationStatus,
  registerStudent,
  registrationOptions,
} from "../controllers/student-admissions.controller.js";
import {
  registrationLimiter,
  applicationStatusLimiter,
} from "../middleware/rateLimit.js";
import { studentAuthenticate } from "../middleware/authenticationMiddleware.js";
import {
  listOwnFeeAssessments,
  updateProfile,
} from "../controllers/student.controller.js";

const router: Router = Router();

const applicationUpload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fields: 1, fileSize: 5 * 1024 * 1024, fieldSize: 25000 },
}).single("photo");
router.get("/registration-options", registrationOptions);
router.post(
  "/register",
  registrationLimiter,
  applicationUpload,
  registerStudent,
);
router.post("/application/status", applicationStatusLimiter, applicationStatus);
router.get("/fees", studentAuthenticate, listOwnFeeAssessments);

// Lets a signed-in student update their own name or phone number.
router.patch("/profile/student", studentAuthenticate, updateProfile);

export default router;
