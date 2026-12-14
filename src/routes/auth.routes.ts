import { Router } from "express";
import {
  adminLogin,
  adminLogout,
  AdminRefreshToken,
  adminWhoami,
  studentLogin,
  studentLogout,
  studentRefreshToken,
  studentWhoami,
  teacherLogin,
  teacherLogout,
  teacherRefreshToken,
  teacherWhoami,
  parentLogin,
  parentLogout,
  parentRefreshToken,
  parentWhoami,
} from "../controllers/auth.controller.js";
import {
  adminAuthenticate,
  studentAuthenticate,
  teacherAuthenticate,
  parentAuthenticate,
} from "../middleware/authenticationMiddleware.js";
import { loginLimiter } from "../middleware/rateLimit.js";
import { getCsrfToken } from "../middleware/csrfProtection.js";

const authRouter: Router = Router();

// Routes are mounted under /api/auth.
authRouter.post("/admin/login", loginLimiter, adminLogin);
authRouter.post("/admin/logout", adminAuthenticate, adminLogout);
authRouter.post("/admin/refresh", AdminRefreshToken);
authRouter.get("/admin/me", adminAuthenticate, adminWhoami);
authRouter.get("/admin/csrf", adminAuthenticate, getCsrfToken);

authRouter.post("/student/login", loginLimiter, studentLogin);
authRouter.post("/student/logout", studentAuthenticate, studentLogout);
authRouter.post("/student/refresh", studentRefreshToken);
authRouter.get("/student/me", studentAuthenticate, studentWhoami);

authRouter.post("/teacher/login", loginLimiter, teacherLogin);
authRouter.post("/teacher/logout", teacherAuthenticate, teacherLogout);
authRouter.post("/teacher/refresh", teacherRefreshToken);
authRouter.get("/teacher/me", teacherAuthenticate, teacherWhoami);

authRouter.post("/parent/login", loginLimiter, parentLogin);
authRouter.post("/parent/logout", parentAuthenticate, parentLogout);
authRouter.post("/parent/refresh", parentRefreshToken);
authRouter.get("/parent/me", parentAuthenticate, parentWhoami);

export default authRouter;
