import { Router } from "express";
import {
  inspectAccountLink,
  completeAccount,
} from "../controllers/account.controller.js";
import { loginLimiter } from "../middleware/rateLimit.js";

const router: Router = Router();

// Checks an invitation or password reset link and returns the account setup details.
router.get("/account/link", loginLimiter, inspectAccountLink);

// Uses a one-time link to activate an invited account or reset its password.
router.post("/account/complete", loginLimiter, completeAccount);

export default router;
