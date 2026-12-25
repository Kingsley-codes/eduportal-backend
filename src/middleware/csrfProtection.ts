import crypto from "crypto";
import type {
  CookieOptions,
  NextFunction,
  Request,
  RequestHandler,
  Response,
} from "express";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const CSRF_COOKIE = "csrf_token";
const CSRF_HEADER = "x-csrf-token";

export function isSecureRequest(req: Request): boolean {
  return req.secure || req.headers["x-forwarded-proto"] === "https";
}

export function csrfCookieOptions(req: Request): CookieOptions {
  const secure = isSecureRequest(req);
  return {
    httpOnly: false,
    secure,
    sameSite: secure ? "none" : "lax",
    path: "/",
  };
}

export function setCsrfToken(req: Request, res: Response): string {
  const token = crypto.randomBytes(32).toString("hex");
  res.cookie(CSRF_COOKIE, token, {
    ...csrfCookieOptions(req),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return token;
}

export const getCsrfToken: RequestHandler = (req, res) => {
  const cookie = req.cookies?.[CSRF_COOKIE];
  const token =
    typeof cookie === "string" && /^[a-f0-9]{64}$/.test(cookie)
      ? cookie
      : setCsrfToken(req, res);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(CSRF_HEADER, token);
  res.status(204).end();
};

/** Protects cookie-authenticated state changes with a double-submit token. */
export function csrfProtection(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const publicPostPaths = new Set([
    "/api/account/account/complete",
    "/api/teacher/account/photo",
    "/api/auth/student/login",
    "/api/student/register",
    "/api/student/application/status",
    "/api/auth/student/refresh",
    "/api/auth/admin/login",
    "/api/auth/admin/refresh",
    "/api/auth/teacher/login",
    "/api/auth/teacher/refresh",
    "/api/auth/parent/login",
    "/api/auth/parent/signup",
    "/api/auth/parent/refresh",
    "/api/payments/flutterwave/webhook",
  ]);
  const routePath = `${req.baseUrl}${req.path}`;
  if (SAFE_METHODS.has(req.method) || publicPostPaths.has(routePath)) {
    next();
    return;
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE];
  const headerToken = req.get(CSRF_HEADER);
  const cookieBytes =
    typeof cookieToken === "string"
      ? Buffer.from(cookieToken)
      : Buffer.alloc(0);
  const headerBytes =
    typeof headerToken === "string"
      ? Buffer.from(headerToken)
      : Buffer.alloc(0);
  if (
    !cookieBytes.length ||
    cookieBytes.length !== headerBytes.length ||
    !crypto.timingSafeEqual(cookieBytes, headerBytes)
  ) {
    res.status(403).json({
      status: "fail",
      code: "INVALID_CSRF_TOKEN",
      message: "Invalid CSRF token",
    });
    return;
  }

  next();
}
