import { Router } from "express";
import { parentAuthenticate } from "../middleware/authenticationMiddleware.js";
import { updateProfile } from "../controllers/parent.controller.js";

const router: Router = Router();

// Lets a signed-in parent update their own name or phone number.
router.patch("/profile/parent", parentAuthenticate, updateProfile);

export default router;
