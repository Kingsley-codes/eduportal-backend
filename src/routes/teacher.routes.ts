import { notificationPreferences } from "../controllers/class-communication.controller.js";
import { readTimetable } from "../controllers/timetable.controller.js";
import { Router } from "express";
import { teacherAuthenticate } from "../middleware/authenticationMiddleware.js";
import { readCalendar } from "../controllers/calendar.controller.js";
import { readReportTemplate } from "../controllers/report-template.controller.js";
import {
  updateProfile,
  saveSetupPhoto,
  ownAssignments,
} from "../controllers/teacher.controller.js";
import { loginLimiter } from "../middleware/rateLimit.js";
import { photoUpload } from "../middleware/uploadMiddleware.js";
import {
  configureAssessment,
  publishScores,
  readCoursework,
  readScorePublication,
  saveCourseworkAssignment,
  assignmentUpload,
  saveCourseworkScores,
} from "../controllers/coursework.controller.js";
import {
  confirmScoreImport,
  importUpload,
  previewScoreImport,
} from "../controllers/score-import.controller.js";
import {
  openSubmissionPhoto,
  openTeacherAssignmentPhoto,
  readSubmissions,
} from "../controllers/coursework-submissions.controller.js";
import {
  previewTeacherReport,
  readPromotionOptions,
  readTeacherReports,
  saveTeacherPromotion,
  saveTeacherReport,
} from "../controllers/term-reports.controller.js";
import {
  classConversation,
  createClassNotice,
  createTeacherNote,
  listClassContacts,
  openScopedStudent,
  readClassNotices,
  readTeacherNotes,
  replyTeacherNote,
  savePushSubscription,
  changeClassMessage,
  changeTeacherNote,
  changeTeacherReply,
  listTeacherNoteContacts,
} from "../controllers/class-communication.controller.js";
import {
  approveClassLink,
  changeStudentSubjects,
  listClassLinks,
  openTeachingContext,
  readOfferings,
  saveOfferings,
  listSubjectChangeRequests,
  reviewSubjectChangeRequest,
} from "../controllers/teaching.controller.js";
import {
  readAttendance,
  saveAttendance,
  saveSubjectMeetings,
} from "../controllers/teacher-attendance.controller.js";

const router: Router = Router();

router.get("/notification-preferences", teacherAuthenticate, notificationPreferences("teacher"));
router.patch("/notification-preferences", teacherAuthenticate, notificationPreferences("teacher"));
router.post("/push-subscription", teacherAuthenticate, savePushSubscription("teacher"));
router.delete("/push-subscription", teacherAuthenticate, savePushSubscription("teacher", true));
router.get("/timetable", teacherAuthenticate, readTimetable);
router.get("/calendar", teacherAuthenticate, readCalendar);
router.get("/report-template", teacherAuthenticate, readReportTemplate);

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

const activities = "/assignments/:assignmentId";
const component = `${activities}/coursework/:bookId/components/:componentId`;
router.get(`${activities}/coursework`, readCoursework);
router.patch(`${activities}/assessment`, configureAssessment);
router.get(`${activities}/subject-change-requests`, listSubjectChangeRequests);
router.patch(`${activities}/subject-change-requests/:requestId`, reviewSubjectChangeRequest);
router.patch(`${component}/assignment`, assignmentUpload, saveCourseworkAssignment);
router.patch(`${component}/scores`, saveCourseworkScores);
router.patch(`${component}/publication`, publishScores);
router.get(`${component}/publication`, readScorePublication);
router.post(`${component}/imports/preview`, importUpload, previewScoreImport);
router.post(`${component}/imports/confirm`, confirmScoreImport);
router.get(`${component}/submissions`, readSubmissions);
router.get(`${component}/assignment/photos/:index`, openTeacherAssignmentPhoto);
router.get(
  `${component}/submissions/:enrollmentId/photos/:index`,
  openSubmissionPhoto,
);
router.get(`${activities}/reports`, readTeacherReports);
router.get(`${activities}/reports/:enrollmentId/preview`, previewTeacherReport);
router.patch(`${activities}/reports/:enrollmentId`, saveTeacherReport);
router.get(`${activities}/promotions`, readPromotionOptions);
router.patch(`${activities}/promotions/:enrollmentId`, saveTeacherPromotion);
router.get(`${activities}/notes`, readTeacherNotes);
router.get(`${activities}/notes/contacts`, listTeacherNoteContacts);
router.post(`${activities}/notes`, createTeacherNote);
router.post(`${activities}/notes/:noteId/replies`, replyTeacherNote);
router.patch(`${activities}/notes/:noteId`, changeTeacherNote());
router.delete(`${activities}/notes/:noteId`, changeTeacherNote(true));
router.patch(`${activities}/notes/:noteId/replies/:replyId`, changeTeacherReply());
router.delete(`${activities}/notes/:noteId/replies/:replyId`, changeTeacherReply(true));
router.get(`${activities}/students/:studentId`, openScopedStudent);
router.get(`${activities}/contacts`, listClassContacts);
router.get(
  `${activities}/messages/:studentId/:parentId`,
  classConversation("teacher"),
);
router.post(
  `${activities}/messages/:studentId/:parentId`,
  classConversation("teacher", true),
);
router.patch(`${activities}/messages/:studentId/:parentId/:messageId`, changeClassMessage("teacher"));
router.delete(`${activities}/messages/:studentId/:parentId/:messageId`, changeClassMessage("teacher", true));
router.get(`${activities}/notices`, readClassNotices("teacher"));
router.post(`${activities}/notices`, createClassNotice);

// Lets invited teachers use their invitation token to upload a private profile photo during setup.
router.post("/account/photo", loginLimiter, photoUpload, saveSetupPhoto);

export default router;
