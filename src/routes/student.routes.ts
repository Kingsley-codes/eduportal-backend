import { Router } from "express";
import { readClassNotices } from "../controllers/class-communication.controller.js";
import { readStudentScores } from "../controllers/student-scores.controller.js";
import {
  readStudentAssignments,
  submissionUpload,
  submitAssignment,
} from "../controllers/coursework-submissions.controller.js";
import multer from "multer";
import {
  registrationLimiter,
  applicationStatusLimiter,
} from "../middleware/rateLimit.js";
import { studentAuthenticate } from "../middleware/authenticationMiddleware.js";
import {
  readStudentSubjects,
  saveStudentSubjects,
} from "../controllers/student-subjects.controller.js";
import {
  listOwnFeeAssessments,
  registerStudent,
  registrationOptions,
  registrationStatus,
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
router.post(
  "/application/status",
  applicationStatusLimiter,
  registrationStatus,
);
router.get("/fees", studentAuthenticate, listOwnFeeAssessments);
router.get("/subjects", studentAuthenticate, readStudentSubjects);
router.patch("/subjects", studentAuthenticate, saveStudentSubjects);
router.get("/coursework", studentAuthenticate, readStudentAssignments);
router.get("/scores", studentAuthenticate, readStudentScores);
router.post(
  "/coursework/:bookId/components/:componentId/submission",
  studentAuthenticate,
  submissionUpload,
  submitAssignment,
);
router.get("/notices", studentAuthenticate, readClassNotices("student"));

// Lets a signed-in student update their own name or phone number.
router.patch("/profile/student", studentAuthenticate, updateProfile);

export default router;
