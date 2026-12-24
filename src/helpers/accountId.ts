import { randomInt } from "node:crypto";
import type { PrincipalType } from "./jwtHelper.js";

const prefixes = { admin: "ADM", teacher: "TCH", parent: "PAR" };
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const studentIdPattern = /^EDP\/([1-9]\d{3})\/[A-Z0-9]{7}$/;

export const accountIdFields = {
  admin: "adminID",
  teacher: "teacherID",
  parent: "parentID",
  student: "StudentID",
} as const satisfies Record<PrincipalType, string>;

type AccountIdField = (typeof accountIdFields)[PrincipalType];

export function exposeAccountId<
  T extends Partial<Record<AccountIdField | "customId", string | null>>,
>(account: T, category: PrincipalType) {
  const { customId, ...data } = account;
  const field = accountIdFields[category];
  return { ...data, [field]: account[field] ?? customId };
}

export function accountIdField(category: PrincipalType) {
  return {
    type: String,
    immutable: true,
    unique: true,
    sparse: true,
    match:
      category === "student"
        ? studentIdPattern
        : new RegExp(`^${prefixes[category]}-[A-Z0-9]{10}$`),
  };
}

function randomSuffix(length: number): string {
  return Array.from(
    { length },
    () => alphabet[randomInt(alphabet.length)],
  ).join("");
}

export function newPrefixedId(prefix: string) {
  return `${prefix}-${randomSuffix(10)}`;
}

export function newAccountId(category: Exclude<PrincipalType, "student">) {
  return newPrefixedId(prefixes[category]);
}

export function studentIdYear(studentID?: string | null): number | undefined {
  const year = studentID?.match(studentIdPattern)?.[1];
  return year === undefined ? undefined : Number(year);
}

export function newStudentId(admissionYear: number): string {
  return `EDP/${admissionYear}/${randomSuffix(7)}`;
}
