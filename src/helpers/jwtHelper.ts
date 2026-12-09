import jwt, { JwtPayload, SignOptions } from "jsonwebtoken";

export type PrincipalType = "student" | "admin" | "teacher" | "parent";
export type TokenType =
  | "student_access"
  | "admin_access"
  | "teacher_access"
  | "parent_access"
  | "student_refresh"
  | "admin_refresh"
  | "teacher_refresh"
  | "parent_refresh";

export interface SessionJwtPayload extends JwtPayload {
  sub: string;
  tokenType: TokenType;
  sv: number;
}

const issuer = "eduportal-backend";
const signingSecret = () => process.env.JWT_SECRET;

function signToken(
  id: string,
  tokenType: TokenType,
  sessionVersion: number,
  expiresIn: string | undefined,
  secret: string | undefined,
): string {
  if (!secret) throw new Error("JWT signing secret is not configured");
  if (!expiresIn) throw new Error("JWT expiration is not configured");
  if (!Number.isSafeInteger(sessionVersion) || sessionVersion < 0) {
    throw new Error("Invalid session version");
  }
  return jwt.sign({ tokenType, sv: sessionVersion }, secret, {
    subject: id,
    issuer,
    audience: tokenType.split("_")[0]!,
    algorithm: "HS256",
    expiresIn: expiresIn as NonNullable<SignOptions["expiresIn"]>,
  });
}

export const signAccessToken = (
  id: string,
  principal: PrincipalType,
  sessionVersion: number,
): string => {
  return signToken(
    id,
    `${principal}_access`,
    sessionVersion,
    process.env.JWT_EXPIRES_IN,
    signingSecret(),
  );
};

export const signRefreshToken = (
  id: string,
  principal: PrincipalType,
  sessionVersion: number,
): string => {
  return signToken(
    id,
    `${principal}_refresh`,
    sessionVersion,
    process.env.JWT_REFRESH_EXPIRES_IN,
    signingSecret(),
  );
};

export function verifyToken(
  token: string,
  principal: PrincipalType,
  refresh = false,
): SessionJwtPayload {
  const secret = signingSecret();
  if (!secret) throw new Error("JWT verification secret is not configured");
  const expectedType: TokenType = `${principal}_${refresh ? "refresh" : "access"}`;
  const decoded = jwt.verify(token, secret, {
    algorithms: ["HS256"],
    issuer,
    audience: principal,
  });
  if (
    typeof decoded === "string" ||
    typeof decoded.sub !== "string" ||
    !/^[a-f\d]{24}$/i.test(decoded.sub) ||
    decoded.tokenType !== expectedType ||
    !Number.isSafeInteger(decoded.sv) ||
    decoded.sv < 0 ||
    typeof decoded.exp !== "number"
  ) {
    throw new Error("Invalid session token");
  }
  return decoded as SessionJwtPayload;
}
