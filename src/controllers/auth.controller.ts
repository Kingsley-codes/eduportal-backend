import { Request, Response, NextFunction } from "express";
import bcrypt from "bcrypt";
import Admin from "../models/admin.model.js";
import AuditLog from "../models/audit.log.model.js";
import { LoginRequestBody } from "../types/index.js";
import {
  signAccessToken,
  signRefreshToken,
  verifyToken,
} from "../helpers/jwtHelper.js";
import {
  csrfCookieOptions,
  isSecureRequest,
  setCsrfToken,
} from "../middleware/csrfProtection.js";
import { userAccessError } from "../middleware/authenticationMiddleware.js";

const refreshCookiePath = "/api/auth/refresh";

export const adminLogin = async (
  req: Request<{}, {}, LoginRequestBody>,
  res: Response,
) => {
  try {
    const { email, password, rememberMe } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        status: "fail",
        message: "Email and password required",
      });
    }

    const admin = await Admin.findOne({ email }).select(
      "+password +sessionVersion",
    );

    if (!admin || !admin.password) {
      return res.status(401).json({
        status: "fail",
        message: "Invalid credentials",
      });
    }

    const isPasswordValid = await bcrypt.compare(password, admin.password);
    if (!isPasswordValid) {
      return res.status(401).json({
        status: "fail",
        message: "Invalid credentials",
      });
    }

    const accessError = userAccessError(admin);
    if (accessError) {
      return res.status(403).json(accessError);
    }

    const token = signAccessToken(
      admin._id.toString(),
      "admin",
      admin.sessionVersion,
    );
    const refreshToken = rememberMe
      ? signRefreshToken(admin._id.toString(), "admin", admin.sessionVersion)
      : undefined;

    await AuditLog.create({
      action: "Admin login attempt",
      admin: admin._id,
      ipAddress: req.ip ?? null,
      userAgent: req.headers["user-agent"] ?? null,
    });

    const isSecure = isSecureRequest(req);

    res.cookie("admin_token", token, {
      httpOnly: true,
      secure: isSecure,
      sameSite: isSecure ? "none" : "lax",
      maxAge: 24 * 60 * 60 * 1000,
    });
    setCsrfToken(req, res);

    if (refreshToken) {
      res.cookie("refresh_token", refreshToken, {
        httpOnly: true,
        secure: isSecure,
        sameSite: isSecure ? "none" : "lax",
        path: refreshCookiePath,
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      });
    } else {
      res.clearCookie("refresh_token", {
        httpOnly: true,
        secure: isSecure,
        sameSite: isSecure ? "none" : "lax",
        path: refreshCookiePath,
      });
    }

    return res.status(200).json({
      status: "success",
      message: "Logged in successfully",
    });
  } catch (err: any) {
    console.error("Admin login error:", err);

    return res.status(500).json({
      status: "error",
      message: "Login failed due to server error",
    });
  }
};

export const adminLogout = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (!req.admin) {
    return res.status(401).json({
      status: "fail",
      message: "Authentication required",
    });
  }

  try {
    // Account-wide revocation invalidates both access and refresh tokens.
    await Admin.updateOne({ _id: req.admin }, { $inc: { sessionVersion: 1 } });
  } catch (error) {
    return next(error);
  }

  const isSecure = isSecureRequest(req);

  res.clearCookie("admin_token", {
    httpOnly: true,
    secure: isSecure,
    sameSite: isSecure ? "none" : "lax",
  });

  res.clearCookie("refresh_token", {
    httpOnly: true,
    secure: isSecure,
    sameSite: isSecure ? "none" : "lax",
    path: refreshCookiePath,
  });

  res.clearCookie("csrf_token", csrfCookieOptions(req));

  return res.status(200).json({
    status: "success",
    message: "Logged out successfully",
  });
};

export const adminWhoami = async (req: Request, res: Response) => {
  try {
    const admin = await Admin.findById(req.admin).select("-password");

    if (!admin) {
      return res.status(404).json({
        status: "fail",
        message: "Admin not found",
      });
    }

    return res.status(200).json({
      status: "success",
      data: admin,
    });
  } catch (err: any) {
    console.error("Error fetching admin info:", err);
    return res.status(500).json({
      status: "error",
      message: "Failed to fetch admin info",
    });
  }
};

export const AdminRefreshToken = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const refreshToken: unknown = req.cookies?.refresh_token;
  if (typeof refreshToken !== "string" || !refreshToken) {
    return res.status(401).json({
      status: "fail",
      code: "TOKEN_MISSING",
      message: "Refresh token missing",
    });
  }

  const isSecure = isSecureRequest(req);
  const clearRefreshCookie = () =>
    res.clearCookie("refresh_token", {
      httpOnly: true,
      secure: isSecure,
      sameSite: isSecure ? "none" : "lax",
      path: refreshCookiePath,
    });

  let decoded: ReturnType<typeof verifyToken>;
  try {
    decoded = verifyToken(refreshToken, "admin", true);
  } catch {
    clearRefreshCookie();
    return res.status(401).json({
      status: "fail",
      code: "INVALID_TOKEN",
      message: "Invalid or expired refresh token",
    });
  }

  try {
    const admin = await Admin.findById(decoded.sub).select("+sessionVersion");
    if (!admin) {
      clearRefreshCookie();
      return res.status(401).json({
        status: "fail",
        code: "ACCOUNT_NOT_FOUND",
        message: "Invalid or expired refresh token",
      });
    }

    if (decoded.sv !== admin.sessionVersion) {
      clearRefreshCookie();
      return res.status(401).json({
        status: "fail",
        code: "SESSION_INVALIDATED",
        message: "Your session has expired. Please sign in again.",
      });
    }

    const accessError = userAccessError(admin);
    if (accessError) {
      clearRefreshCookie();
      return res.status(403).json(accessError);
    }

    const newAccessToken = signAccessToken(
      admin._id.toString(),
      "admin",
      admin.sessionVersion,
    );

    res.cookie("admin_token", newAccessToken, {
      httpOnly: true,
      secure: isSecure,
      sameSite: isSecure ? "none" : "lax",
      maxAge: 24 * 60 * 60 * 1000,
    });
    setCsrfToken(req, res);

    const { sessionVersion: _sessionVersion, ...adminData } = admin.toObject();
    return res.status(200).json({
      status: "success",
      data: { admin: adminData },
    });
  } catch (error) {
    return next(error);
  }
};
