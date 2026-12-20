import { Router } from "express";
import { teacherAuthenticate } from "../middleware/authenticationMiddleware.js";
import {
  updateProfile,
  saveSetupPhoto,
  ownAssignments,
} from "../controllers/teacher.controller.js";
import { loginLimiter } from "../middleware/rateLimit.js";
import { photoUpload } from "../middleware/uploadMiddleware.js";

const router: Router = Router();

// Lets a signed-in teacher update their own name or phone number.
router.patch("/profile/teacher", teacherAuthenticate, updateProfile);
router.get("/assignments", teacherAuthenticate, ownAssignments);

// Lets invited teachers use their invitation token to upload a private profile photo during setup.
router.post("/account/photo", loginLimiter, photoUpload, saveSetupPhoto);

export default router;
