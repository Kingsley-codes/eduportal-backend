import { Router } from "express";
import { auth as adminAuth } from "../controllers/admin.controller.js";
import { auth as teacherAuth } from "../controllers/teacher.controller.js";
import { auth as studentAuth } from "../controllers/student.controller.js";
import { auth as parentAuth, registerParent } from "../controllers/parent.controller.js";
import {
  adminAuthenticate,
  studentAuthenticate,
  teacherAuthenticate,
  parentAuthenticate,
} from "../middleware/authenticationMiddleware.js";
import { loginLimiter, registrationLimiter } from "../middleware/rateLimit.js";
import { getCsrfToken } from "../middleware/csrfProtection.js";

const authRouter: Router = Router();

// Routes are mounted under /api/auth.
authRouter.post("/admin/login", loginLimiter, adminAuth.login);
authRouter.post("/admin/logout", adminAuthenticate, adminAuth.logout);
authRouter.post("/admin/refresh", adminAuth.refresh);
authRouter.get("/admin/me", adminAuthenticate, adminAuth.whoami);
authRouter.get("/admin/csrf", adminAuthenticate, getCsrfToken);

authRouter.post("/student/login", loginLimiter, studentAuth.login);
authRouter.post("/student/logout", studentAuthenticate, studentAuth.logout);
authRouter.post("/student/refresh", studentAuth.refresh);
authRouter.get("/student/me", studentAuthenticate, studentAuth.whoami);

authRouter.post("/teacher/login", loginLimiter, teacherAuth.login);
authRouter.post("/teacher/logout", teacherAuthenticate, teacherAuth.logout);
authRouter.post("/teacher/refresh", teacherAuth.refresh);
authRouter.get("/teacher/me", teacherAuthenticate, teacherAuth.whoami);

authRouter.post("/parent/login", loginLimiter, parentAuth.login);
authRouter.post("/parent/signup", registrationLimiter, registerParent);
authRouter.post("/parent/logout", parentAuthenticate, parentAuth.logout);
authRouter.post("/parent/refresh", parentAuth.refresh);
authRouter.get("/parent/me", parentAuthenticate, parentAuth.whoami);

export default authRouter;
