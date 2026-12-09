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
authRouter.post("/admin/login", loginLimiter, adminLogin);

authRouter.post("/admin/logout", adminAuthenticate, adminLogout);

authRouter.post("/admin/refresh", AdminRefreshToken);

authRouter.get("/admin/me", adminAuthenticate, adminWhoami);

export default authRouter;
