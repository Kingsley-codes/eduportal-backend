import { Request, Response, RequestHandler, NextFunction } from "express";
import Student from "../models/student.model.js";
import Admin from "../models/admin.model.js";
import { verifyToken } from "../helpers/jwtHelper.js";
import Teacher from "../models/teacher.model.js";
import Parent from "../models/parent.model.js";
import type { Types } from "mongoose";

export type PrincipalType = "student" | "teacher" | "parent" | "admin";

export type AccountStatus = "active" | "pending" | "suspended" | "expelled";

export interface AccountAccess {
  status: AccountStatus;
}

export function userAccessError(user: AccountAccess) {
  if (user.status === "suspended") {
    return {
      status: "fail",
      code: "ACCOUNT_SUSPENDED",
      message: "Your account has been suspended. Please contact support.",
    };
  }

  if (user.status === "pending") {
    return {
      status: "fail",
      code: "ACCOUNT_PENDING",
      message: "Your account is awaiting activation.",
    };
  }

  if (user.status === "expelled") {
    return {
      status: "fail",
      code: "ACCOUNT_EXPELLED",
      message: "Your account has been expelled. Please contact support.",
    };
  }

  if (user.status !== "active") {
    return {
      status: "fail",
      code: "ACCOUNT_UNAVAILABLE",
      message: "Your account is currently unavailable. Please contact support.",
    };
  }

  return null;
}

type SchoolPrincipal = Extract<PrincipalType, "student" | "teacher" | "parent">;

interface AuthAccount {
  _id: Types.ObjectId;
  status: string;
  isVerified: boolean;
  sessionVersion: number;
}

type FindAccount = (id: string) => PromiseLike<AuthAccount | null>;

// Reusable authentication middleware factory
function createAuthMiddleware(
  principal: SchoolPrincipal,
  findAccount: FindAccount,
): RequestHandler {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const token: unknown = req.cookies?.[`${principal}_token`];

    // 1. Check if token exists
    if (typeof token !== "string" || !token) {
      res.status(401).json({
        status: "fail",
        code: "TOKEN_MISSING",
        message: "Not authorized. Please sign in.",
      });
      return;
    }

    // 2. Verify access token
    let decoded: ReturnType<typeof verifyToken>;

    try {
      decoded = verifyToken(token, principal);
    } catch {
      res.status(401).json({
        status: "fail",
        code: "INVALID_TOKEN",
        message: "Invalid or expired session.",
      });
      return;
    }

    try {
      // 3. Find the authenticated account
      const currentUser = await findAccount(decoded.sub);

      if (!currentUser) {
        res.status(401).json({
          status: "fail",
          code: "ACCOUNT_NOT_FOUND",
          message: "Invalid session. Please sign in again.",
        });
        return;
      }

      // 4. Validate session version
      if (decoded.sv !== currentUser.sessionVersion) {
        res.status(401).json({
          status: "fail",
          code: "SESSION_INVALIDATED",
          message: "Your session has expired. Please sign in again.",
        });
        return;
      }

      // 5. Check account status
      const accessError = userAccessError(currentUser);

      if (accessError) {
        res.status(403).json(accessError);
        return;
      }

      // 6. Attach authenticated user ID
      req[principal] = currentUser._id;

      // 7. Proceed to the next middleware
      next();
    } catch (err: unknown) {
      next(err);
    }
  };
}

// Student authentication
export const studentAuthenticate: RequestHandler = createAuthMiddleware(
  "student",
  (id) => Student.findById(id).select("_id status isVerified +sessionVersion"),
);

// Teacher authentication
export const teacherAuthenticate: RequestHandler = createAuthMiddleware(
  "teacher",
  (id) => Teacher.findById(id).select("_id status isVerified +sessionVersion"),
);

// Parent authentication
export const parentAuthenticate: RequestHandler = createAuthMiddleware(
  "parent",
  (id) => Parent.findById(id).select("_id status isVerified +sessionVersion"),
);

export const adminAuthenticate = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    let token = req.cookies.admin_token;

    if (!token) {
      return res.status(401).json({
        status: "fail",
        message: "Not authorized, no token",
      });
    }

    const decoded = verifyToken(token, "admin");

    const currentUser = await Admin.findById(decoded.sub).select(
      "+sessionVersion",
    );
    if (!currentUser) throw new Error("Invalid session");

    req.admin = currentUser._id;
    return next();
  } catch (err: any) {
    console.error("Protect error:", err);
    return res.status(401).json({
      status: "fail",
      message: "Invalid or expired session",
    });
  }
};

export function requireRole(allowedRoles: string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return res.status(401).json({
          status: "error",
          message: "Authentication required",
        });
      }

      const user = await Student.findById(req.user);

      if (!user) {
        return res.status(401).json({
          status: "error",
          message: "User not found",
        });
      }

      if (!allowedRoles.includes(user.role)) {
        return res.status(403).json({
          status: "error",
          message: "Insufficient permissions",
        });
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}
