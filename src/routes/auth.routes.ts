import { Router } from "express";
import {
  adminLogin,
  adminLogout,
  AdminRefreshToken,
  adminWhoami,
} from "../controllers/auth.controller.js";
import { adminAuthenticate } from "../middleware/authenticationMiddleware.js";
import { loginLimiter } from "../middleware/rateLimit.js";

const authRouter: Router = Router();

// POST /api/admin/auth/login
authRouter.post("/login", loginLimiter, adminLogin);

authRouter.post("/logout", adminAuthenticate, adminLogout);

authRouter.post("/refresh", AdminRefreshToken);

authRouter.get("/me", adminAuthenticate, adminWhoami);

export default authRouter;
