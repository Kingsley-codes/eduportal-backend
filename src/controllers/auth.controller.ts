import type { CookieOptions, Request, RequestHandler } from "express";
import bcrypt from "bcrypt";
import { exposeAccountId } from "../helpers/accountId.js";
import AuditLog from "../models/audit.log.model.js";
import { authAccountStores } from "../helpers/authAccountHelper.js";
import {
  signAccessToken,
  signRefreshToken,
  verifyToken,
  type PrincipalType,
} from "../helpers/jwtHelper.js";
import {
  csrfCookieOptions,
  isSecureRequest,
  setCsrfToken,
} from "../middleware/csrfProtection.js";
import { userAccessError } from "../middleware/authenticationMiddleware.js";

type AuthAccount = NonNullable<Awaited<ReturnType<
  (typeof authAccountStores)[PrincipalType]["findById"]
>>>;

function publicAccount(account: AuthAccount, category: PrincipalType) {
  const { password: _password, sessionVersion: _sessionVersion, ...data } = account.toObject();
  return exposeAccountId(data, category);
}

function authCookieOptions(req: Request, path = "/"): CookieOptions {
  const secure = isSecureRequest(req);
  return { httpOnly: true, secure, sameSite: secure ? "none" : "lax", path };
}

function createAuthHandlers(principal: PrincipalType) {
  const store = authAccountStores[principal];
  const accessCookie = `${principal}_token`;
  // The browser can keep a separate refresh cookie for each category.
  const refreshCookiePath = `/api/auth/${principal}/refresh`;

  const login: RequestHandler = async (req, res, next) => {
    const { email, password, rememberMe } = req.body ?? {};
    if (
      typeof email !== "string" || !email.trim() ||
      typeof password !== "string" || !password ||
      (rememberMe !== undefined && typeof rememberMe !== "boolean")
    ) {
      res.status(400).json({
        status: "fail",
        message: "Email and password are required; rememberMe must be a boolean",
      });
      return;
    }

    try {
      const account = await store.findByEmail(email.trim());
      if (!account?.password || !(await bcrypt.compare(password, account.password))) {
        res.status(401).json({ status: "fail", message: "Invalid credentials" });
        return;
      }

      const accessError = userAccessError(account);
      if (accessError) {
        res.status(403).json(accessError);
        return;
      }

      const token = signAccessToken(account._id.toString(), principal, account.sessionVersion);
      const refreshToken = rememberMe
        ? signRefreshToken(account._id.toString(), principal, account.sessionVersion)
        : undefined;

      await AuditLog.create({
        action: `${principal} login`,
        ...(principal === "admin" ? { admin: account._id } : {}),
        targetId: account._id,
        targetType: principal,
        ipAddress: req.ip ?? null,
        userAgent: req.headers["user-agent"] ?? null,
      });

      res.cookie(accessCookie, token, {
        ...authCookieOptions(req),
        maxAge: 24 * 60 * 60 * 1000,
      });
      const refreshOptions = authCookieOptions(req, refreshCookiePath);
      if (refreshToken) {
        res.cookie("refresh_token", refreshToken, {
          ...refreshOptions,
          maxAge: 7 * 24 * 60 * 60 * 1000,
        });
      } else {
        res.clearCookie("refresh_token", refreshOptions);
      }
      setCsrfToken(req, res);
      res.status(200).json({ status: "success", message: "Logged in successfully" });
    } catch (error) {
      next(error);
    }
  };

  const logout: RequestHandler = async (req, res, next) => {
    const id = req[principal];
    if (!id) {
      res.status(401).json({ status: "fail", message: "Authentication required" });
      return;
    }

    try {
      // Revoke this account's access and refresh tokens across all devices.
      await store.revokeSessions(id);
      res.clearCookie(accessCookie, authCookieOptions(req));
      res.clearCookie("refresh_token", authCookieOptions(req, refreshCookiePath));
      res.clearCookie("csrf_token", csrfCookieOptions(req));
      res.status(200).json({ status: "success", message: "Logged out successfully" });
    } catch (error) {
      next(error);
    }
  };

  const whoami: RequestHandler = async (req, res, next) => {
    const id = req[principal];
    if (!id) {
      res.status(401).json({ status: "fail", message: "Authentication required" });
      return;
    }

    try {
      const account = await store.findById(id);
      if (!account) {
        res.status(404).json({ status: "fail", message: "Account not found" });
        return;
      }
      res.status(200).json({ status: "success", data: publicAccount(account, principal) });
    } catch (error) {
      next(error);
    }
  };

  const refresh: RequestHandler = async (req, res, next) => {
    const refreshToken: unknown = req.cookies?.refresh_token;
    if (typeof refreshToken !== "string" || !refreshToken) {
      res.status(401).json({ status: "fail", code: "TOKEN_MISSING", message: "Refresh token missing" });
      return;
    }

    const clearRefreshCookie = () =>
      res.clearCookie("refresh_token", authCookieOptions(req, refreshCookiePath));

    let decoded: ReturnType<typeof verifyToken>;
    try {
      decoded = verifyToken(refreshToken, principal, true);
    } catch {
      clearRefreshCookie();
      res.status(401).json({ status: "fail", code: "INVALID_TOKEN", message: "Invalid or expired refresh token" });
      return;
    }

    try {
      const account = await store.findById(decoded.sub);
      if (!account) {
        clearRefreshCookie();
        res.status(401).json({ status: "fail", code: "ACCOUNT_NOT_FOUND", message: "Invalid or expired refresh token" });
        return;
      }
      if (decoded.sv !== account.sessionVersion) {
        clearRefreshCookie();
        res.status(401).json({ status: "fail", code: "SESSION_INVALIDATED", message: "Your session has expired. Please sign in again." });
        return;
      }
      const accessError = userAccessError(account);
      if (accessError) {
        clearRefreshCookie();
        res.status(403).json(accessError);
        return;
      }

      const token = signAccessToken(account._id.toString(), principal, account.sessionVersion);
      res.cookie(accessCookie, token, {
        ...authCookieOptions(req),
        maxAge: 24 * 60 * 60 * 1000,
      });
      setCsrfToken(req, res);
      res.status(200).json({ status: "success", data: { [principal]: publicAccount(account, principal) } });
    } catch (error) {
      next(error);
    }
  };

  return { login, logout, whoami, refresh };
}

const adminHandlers = createAuthHandlers("admin");
export const adminLogin: RequestHandler = adminHandlers.login;
export const adminLogout: RequestHandler = adminHandlers.logout;
export const adminWhoami: RequestHandler = adminHandlers.whoami;
export const AdminRefreshToken: RequestHandler = adminHandlers.refresh;

const studentHandlers = createAuthHandlers("student");
export const studentLogin: RequestHandler = studentHandlers.login;
export const studentLogout: RequestHandler = studentHandlers.logout;
export const studentWhoami: RequestHandler = studentHandlers.whoami;
export const studentRefreshToken: RequestHandler = studentHandlers.refresh;

const teacherHandlers = createAuthHandlers("teacher");
export const teacherLogin: RequestHandler = teacherHandlers.login;
export const teacherLogout: RequestHandler = teacherHandlers.logout;
export const teacherWhoami: RequestHandler = teacherHandlers.whoami;
export const teacherRefreshToken: RequestHandler = teacherHandlers.refresh;

const parentHandlers = createAuthHandlers("parent");
export const parentLogin: RequestHandler = parentHandlers.login;
export const parentLogout: RequestHandler = parentHandlers.logout;
export const parentWhoami: RequestHandler = parentHandlers.whoami;
export const parentRefreshToken: RequestHandler = parentHandlers.refresh;
