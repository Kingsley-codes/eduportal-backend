import { Router } from "express";
import { studentAuthenticate } from "../middleware/authenticationMiddleware.js";
import { updateProfile } from "../controllers/student.controller.js";

const router: Router = Router();

// Lets a signed-in student update their own name or phone number.
router.patch("/profile/student", studentAuthenticate, updateProfile);

export default router;
