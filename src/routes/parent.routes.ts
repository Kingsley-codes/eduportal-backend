import { Router } from "express";
import { parentAuthenticate } from "../middleware/authenticationMiddleware.js";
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
} from "../controllers/class-communication.controller.js";
import { childAssignments, childAttendance, childProfile, childResults } from "../controllers/family-academics.controller.js";
import { initializePayment, parentFeeLedger, verifyOwnPayment } from "../controllers/payments.controller.js";
import { createParentTicket, listParentTickets, parentTicketMessage } from "../controllers/support.controller.js";

const router: Router = Router();

// Lets a signed-in parent update their own name or phone number.
router.patch("/profile/parent", parentAuthenticate, updateProfile);
router.get("/children", parentAuthenticate, listOwnChildren);
router.get("/fees", parentAuthenticate, listOwnFeeAssessments);
router.get("/fees/:assessmentId/ledger", parentAuthenticate, parentFeeLedger);
router.post("/fees/payments", parentAuthenticate, initializePayment);
router.get("/fees/payments/:reference/verify", parentAuthenticate, verifyOwnPayment);
router.get("/children/:studentId/profile", parentAuthenticate, childProfile(true));
router.get("/children/:studentId/attendance", parentAuthenticate, childAttendance(true));
router.get("/children/:studentId/assignments", parentAuthenticate, childAssignments(true));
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
router.get("/notices", parentAuthenticate, readClassNotices("parent"));
router.get("/support-tickets", parentAuthenticate, listParentTickets);
router.post("/support-tickets", parentAuthenticate, createParentTicket);
router.post("/support-tickets/:id/messages", parentAuthenticate, parentTicketMessage);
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
