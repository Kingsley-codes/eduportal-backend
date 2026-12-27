import { Request, Response, RequestHandler, NextFunction } from "express";
import Student from "../models/student.model.js";
import Admin from "../models/admin.model.js";
import { verifyToken, type PrincipalType } from "../helpers/jwtHelper.js";
import Teacher from "../models/teacher.model.js";
import Parent from "../models/parent.model.js";
import type { Types } from "mongoose";

export type AccountStatus =
  "active" | "pending" | "rejected" | "suspended" | "expelled" | "graduated" | "transferred" | "resigned";

export interface AccountAccess {
  status: AccountStatus;
}

export function userAccessError(user: AccountAccess, allowSuspended = false) {
  if (["suspended", "graduated", "transferred"].includes(user.status)) {
    if (allowSuspended) return null;
    if (user.status === "graduated" || user.status === "transferred") {
      return {
        status: "fail",
        code: "ACCOUNT_READ_ONLY",
        message: "Your account is read-only because you are no longer enrolled at this school.",
      };
    }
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

interface AuthAccount extends AccountAccess {
  _id: Types.ObjectId;
  sessionVersion: number;
}

type FindAccount = (id: string) => PromiseLike<AuthAccount | null>;

// Reusable authentication middleware factory
function createAuthMiddleware(
  principal: PrincipalType,
  findAccount: FindAccount,
  allowSuspendedRead = false,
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
      const accessError = allowSuspendedRead &&
        ["suspended", "graduated", "transferred"].includes(currentUser.status) &&
        (req.method === "GET" || req.path.endsWith("/logout"))
        ? null
        : userAccessError(currentUser);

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
  (id) => studentForAuthentication(id),
  true,
);

export const studentActiveAuthenticate: RequestHandler = createAuthMiddleware(
  "student",
  (id) => studentForAuthentication(id),
);

/** Suspended, graduated, and transferred students retain GET access to their own records. */
export const studentReadOnlyAuthenticate: RequestHandler = createAuthMiddleware(
  "student",
  (id) => studentForAuthentication(id),
  true,
);

async function studentForAuthentication(id: string) {
  const student = await Student.findById(id).select("_id status suspendedUntil +sessionVersion");
  if (student?.status === "suspended" && student.suspendedUntil && student.suspendedUntil <= new Date()) {
    return Student.findOneAndUpdate(
      { _id: student._id, status: "suspended", suspendedUntil: { $lte: new Date() } },
      { $set: { status: "active", suspendedUntil: null }, $inc: { sessionVersion: 1, __v: 1 } },
      { returnDocument: "after" },
    ).select("_id status suspendedUntil +sessionVersion");
  }
  return student;
}

// Teacher authentication
export const teacherAuthenticate: RequestHandler = createAuthMiddleware(
  "teacher",
  (id) => Teacher.findById(id).select("_id status +sessionVersion"),
  true,
);

// Parent authentication
export const parentAuthenticate: RequestHandler = createAuthMiddleware(
  "parent",
  (id) => Parent.findById(id).select("_id status +sessionVersion"),
  true,
);

export const adminAuthenticate: RequestHandler = createAuthMiddleware(
  "admin",
  (id) => Admin.findById(id).select("_id status +sessionVersion"),
  true,
);

/** Strict authentication for GET endpoints that also perform a mutation. */
export const parentActiveAuthenticate: RequestHandler = createAuthMiddleware(
  "parent",
  (id) => Parent.findById(id).select("_id status +sessionVersion"),
);

export function requireRole(allowedRoles: string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.admin) {
        return res.status(401).json({
          status: "error",
          message: "Authentication required",
        });
      }

      const user = await Admin.findById(req.admin).select("role status");

      if (!user) {
        return res.status(401).json({
          status: "error",
          message: "User not found",
        });
      }

      const accessError = userAccessError(user, req.method === "GET");
      if (accessError) {
        return res.status(403).json(accessError);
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
