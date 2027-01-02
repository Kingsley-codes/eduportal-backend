import { notificationPreferences } from "../controllers/class-communication.controller.js";
import { readTimetable } from "../controllers/timetable.controller.js";
import { Router } from "express";
import { changeClassNotice, readClassNotices, savePushSubscription } from "../controllers/class-communication.controller.js";
import { readStudentScores } from "../controllers/student-scores.controller.js";
import {
  readStudentAssignments,
  openAssignmentPhoto,
  submissionUpload,
  submitAssignment,
} from "../controllers/coursework-submissions.controller.js";
import multer from "multer";
import {
  registrationLimiter,
  applicationStatusLimiter,
} from "../middleware/rateLimit.js";
import { studentActiveAuthenticate, studentAuthenticate, studentReadOnlyAuthenticate } from "../middleware/authenticationMiddleware.js";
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
import { requestStudentSubjectChange } from "../controllers/student-subjects.controller.js";
import { childAssignments, childAttendance, childProfile, childResults } from "../controllers/family-academics.controller.js";
import { initializeStudentPayment, verifyStudentPayment } from "../controllers/payments.controller.js";
import { readCalendar } from "../controllers/calendar.controller.js";
import { readReportTemplate } from "../controllers/report-template.controller.js";

const router: Router = Router();

router.get("/timetable", studentAuthenticate, readTimetable);
router.get("/calendar", studentReadOnlyAuthenticate, readCalendar);
router.get("/report-template", studentReadOnlyAuthenticate, readReportTemplate);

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
router.get("/fees", studentReadOnlyAuthenticate, listOwnFeeAssessments);
router.post("/fees/payments", studentAuthenticate, initializeStudentPayment);
router.get("/fees/payments/:reference/verify", studentActiveAuthenticate, verifyStudentPayment);
router.get("/profile", studentReadOnlyAuthenticate, (req, res, next) => {
  req.params.studentId = String(req.student);
  return childProfile()(req, res, next);
});
router.get("/attendance", studentReadOnlyAuthenticate, (req, res, next) => {
  req.params.studentId = String(req.student);
  return childAttendance()(req, res, next);
});
router.get("/results", studentReadOnlyAuthenticate, (req, res, next) => {
  req.params.studentId = String(req.student);
  return childResults()(req, res, next);
});
router.get("/assignments", studentReadOnlyAuthenticate, (req, res, next) => {
  req.params.studentId = String(req.student);
  return childAssignments()(req, res, next);
});
router.get("/subjects", studentReadOnlyAuthenticate, readStudentSubjects);
router.patch("/subjects", studentAuthenticate, saveStudentSubjects);
router.post("/subjects/change-requests", studentAuthenticate, requestStudentSubjectChange);
router.get("/coursework", studentReadOnlyAuthenticate, readStudentAssignments);
router.get("/coursework/:bookId/components/:componentId/photos/:index", studentReadOnlyAuthenticate, openAssignmentPhoto);
router.get("/scores", studentReadOnlyAuthenticate, readStudentScores);
router.post(
  "/coursework/:bookId/components/:componentId/submission",
  studentAuthenticate,
  submissionUpload,
  submitAssignment,
);
router.get("/notices", studentReadOnlyAuthenticate, readClassNotices("student"));
router.post("/notices/:id/read", studentReadOnlyAuthenticate, changeClassNotice("student"));
router.delete("/notices/:id", studentReadOnlyAuthenticate, changeClassNotice("student", true));
router.get("/notification-preferences", studentAuthenticate, notificationPreferences("student"));
router.patch("/notification-preferences", studentAuthenticate, notificationPreferences("student"));
router.post("/push-subscription", studentAuthenticate, savePushSubscription("student"));
router.delete("/push-subscription", studentAuthenticate, savePushSubscription("student", true));

// Lets a signed-in student update their own name or phone number.
router.patch("/profile/student", studentAuthenticate, updateProfile);

export default router;
