import { Router } from "express";
import { publicSchool } from "../controllers/school.controller.js";

const router: Router = Router();

// Returns the school's public name, motto, contact email, and setup status.
router.get("/", publicSchool);

export default router;
