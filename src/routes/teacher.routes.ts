import { Router } from "express";
import { teacherAuthenticate } from "../middleware/authenticationMiddleware.js";
import {
  updateProfile,
  saveSetupPhoto,
  ownAssignments,
} from "../controllers/teacher.controller.js";
import { loginLimiter } from "../middleware/rateLimit.js";
import { photoUpload } from "../middleware/uploadMiddleware.js";
import {
  approveClassLink,
  changeStudentSubjects,
  listClassLinks,
  openTeachingContext,
  readOfferings,
  saveOfferings,
} from "../controllers/teaching.controller.js";
import {
  readAttendance,
  saveAttendance,
  saveSubjectMeetings,
} from "../controllers/teacher-attendance.controller.js";

const router: Router = Router();

// Lets a signed-in teacher update their own name or phone number.
router.patch("/profile/teacher", teacherAuthenticate, updateProfile);
router.get("/assignments", teacherAuthenticate, ownAssignments);
router.use("/assignments/:assignmentId", teacherAuthenticate);
router.get("/assignments/:assignmentId", openTeachingContext);
router.get("/assignments/:assignmentId/offerings", readOfferings);
router.patch("/assignments/:assignmentId/offerings", saveOfferings);
router.post("/assignments/:assignmentId/subjects", changeStudentSubjects);
router.get("/assignments/:assignmentId/relationships", listClassLinks);
router.post("/assignments/:assignmentId/relationships", approveClassLink);
router.get("/assignments/:assignmentId/attendance", readAttendance);
router.patch("/assignments/:assignmentId/attendance", saveAttendance);
router.patch("/assignments/:assignmentId/meetings", saveSubjectMeetings);

// Lets invited teachers use their invitation token to upload a private profile photo during setup.
router.post("/account/photo", loginLimiter, photoUpload, saveSetupPhoto);

export default router;
