import { notificationPreferences } from "../controllers/class-communication.controller.js";
import { readTimetable } from "../controllers/timetable.controller.js";
import { Router } from "express";
import { parentActiveAuthenticate, parentAuthenticate } from "../middleware/authenticationMiddleware.js";
import {
  listOwnChildren,
  listOwnFeeAssessments,
  previewChild,
  requestChildren,
  updateProfile,
} from "../controllers/parent.controller.js";
import { childLookupLimiter } from "../middleware/rateLimit.js";
import {
  classConversation,
  listParentContacts,
  readClassNotices,
  savePushSubscription,
  changeClassMessage,
  changeClassNotice,
} from "../controllers/class-communication.controller.js";
import { childAssignments, childAttendance, childProfile, childResults, childScores, childSubjects } from "../controllers/family-academics.controller.js";
import { initializePayment, parentFeeLedger, verifyOwnPayment } from "../controllers/payments.controller.js";
import { changeTicketMessage, createParentTicket, listParentTickets, parentTicketMessage, resolveParentTicket } from "../controllers/support.controller.js";
import { readCalendar } from "../controllers/calendar.controller.js";
import { readReportTemplate } from "../controllers/report-template.controller.js";

const router: Router = Router();

router.get("/timetable", parentAuthenticate, readTimetable);
router.get("/calendar", parentAuthenticate, readCalendar);
router.get("/report-template", parentAuthenticate, readReportTemplate);

// Lets a signed-in parent update their own name or phone number.
router.patch("/profile/parent", parentAuthenticate, updateProfile);
router.get("/children", parentAuthenticate, listOwnChildren);
router.get("/fees", parentAuthenticate, listOwnFeeAssessments);
router.get("/fees/:assessmentId/ledger", parentAuthenticate, parentFeeLedger);
router.post("/fees/payments", parentAuthenticate, initializePayment);
router.get("/fees/payments/:reference/verify", parentActiveAuthenticate, verifyOwnPayment);
router.get("/children/:studentId/profile", parentAuthenticate, childProfile(true));
router.get("/children/:studentId/attendance", parentAuthenticate, childAttendance(true));
router.get("/children/:studentId/assignments", parentAuthenticate, childAssignments(true));
router.get("/children/:studentId/scores", parentAuthenticate, childScores(true));
router.get("/children/:studentId/subjects", parentAuthenticate, childSubjects(true));
router.get("/children/:studentId/results", parentAuthenticate, childResults(true));
router.get("/contacts", parentAuthenticate, listParentContacts);
router.get(
  "/messages/:studentId",
  parentAuthenticate,
  classConversation("parent"),
);
router.post(
  "/messages/:studentId",
  parentAuthenticate,
  classConversation("parent", true),
);
router.patch("/messages/:studentId/:messageId", parentAuthenticate, changeClassMessage("parent"));
router.delete("/messages/:studentId/:messageId", parentAuthenticate, changeClassMessage("parent", true));
router.get("/notices", parentAuthenticate, readClassNotices("parent"));
router.post("/notices/:id/read", parentAuthenticate, changeClassNotice("parent"));
router.delete("/notices/:id", parentAuthenticate, changeClassNotice("parent", true));
router.get("/support-tickets", parentAuthenticate, listParentTickets);
router.post("/support-tickets", parentAuthenticate, createParentTicket);
router.post("/support-tickets/:id/resolve", parentAuthenticate, resolveParentTicket);
router.post("/support-tickets/:id/messages", parentAuthenticate, parentTicketMessage);
router.patch("/support-tickets/:id/messages/:messageId", parentAuthenticate, changeTicketMessage("parent"));
router.delete("/support-tickets/:id/messages/:messageId", parentAuthenticate, changeTicketMessage("parent", true));
router.get("/notification-preferences", parentAuthenticate, notificationPreferences("parent"));
router.patch("/notification-preferences", parentAuthenticate, notificationPreferences("parent"));
router.post("/push-subscription", parentAuthenticate, savePushSubscription("parent"));
router.delete("/push-subscription", parentAuthenticate, savePushSubscription("parent", true));
router.post(
  "/children/lookup",
  parentAuthenticate,
  childLookupLimiter,
  previewChild,
);
router.post(
  "/children",
  parentAuthenticate,
  childLookupLimiter,
  requestChildren,
);

export default router;
