import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import validator from "validator";

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export function check(
  condition: unknown,
  message: string,
  status = 400,
): asserts condition {
  if (!condition) throw new HttpError(status, message);
}

export const hashToken = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const newToken = () => randomBytes(32).toString("hex");
export function text(value: unknown, label: string, max = 100) {
  check(
    typeof value === "string" &&
      value.trim().length > 0 &&
      value.trim().length <= max,
    `${label} is required (maximum ${max} characters)`,
  );
  return value.trim();
}
export function email(value: unknown) {
  const normalized = text(value, "Email", 254).toLowerCase();
  check(validator.isEmail(normalized), "Enter a valid email address");
  return normalized;
}
export function password(value: unknown) {
  check(
    typeof value === "string" &&
      value.length >= 12 &&
      Buffer.byteLength(value) <= 72,
    "Use at least 12 characters and at most 72 bytes for your password",
  );
  return value;
}
export function fields(body: unknown, allowed: string[]) {
  check(
    body && typeof body === "object" && !Array.isArray(body),
    "A JSON object is required",
  );
  check(
    Object.keys(body).every((key) => allowed.includes(key)),
    "Unexpected field supplied",
  );
}
export const roles = [
  "superadmin",
  "finance",
  "admissions",
  "records",
] as const;
export const categories = ["admin", "teacher", "parent", "student"] as const;
function encryptionKey() {
  const key = process.env.EMAIL_ENCRYPTION_KEY;
  check(
    key && /^[a-f0-9]{64}$/i.test(key),
    "Email encryption key is not configured",
    503,
  );
  return Buffer.from(key, "hex");
}
export function encrypt(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  return [iv, cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]
    .map((part) => part.toString("hex"))
    .join(":");
}
export function decrypt(value: string) {
  const [iv, content, final, tag] = value
    .split(":")
    .map((part) => Buffer.from(part, "hex"));
  check(iv && content && final && tag, "Invalid encrypted email");
  const cipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([
    cipher.update(Buffer.concat([content, final])),
    cipher.final(),
  ]).toString("utf8");
}
