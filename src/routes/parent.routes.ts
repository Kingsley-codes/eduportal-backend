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
} from "../controllers/class-communication.controller.js";

const router: Router = Router();

// Lets a signed-in parent update their own name or phone number.
router.patch("/profile/parent", parentAuthenticate, updateProfile);
router.get("/children", parentAuthenticate, listOwnChildren);
router.get("/fees", parentAuthenticate, listOwnFeeAssessments);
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
