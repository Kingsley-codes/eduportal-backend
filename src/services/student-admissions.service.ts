import type { ClientSession, Types } from "mongoose";
import validator from "validator";
import { ClassLevel, Department } from "../models/academics.model.js";
import { check, email, fields, text } from "../helpers/platform.js";
import { dateOnly } from "./academics.service.js";
import { recordId } from "./family.service.js";

export const applicationFields = [
  "firstName",
  "lastName",
  "address",
  "phone",
  "dateOfBirth",
  "gender",
  "previousSchool",
  "guardians",
  "emergency",
  "levelId",
  "departmentId",
];

function mobile(value: unknown, label: string) {
  const phone = text(value, label, 25);
  check(
    validator.isMobilePhone(phone, "any"),
    `Enter a valid ${label.toLowerCase()}`,
  );
  return phone;
}

function contact(
  input: unknown,
  guardian: true,
): {
  name: string;
  phone: string;
  relationship: string;
  address: string;
  email?: string;
};
function contact(
  input: unknown,
  guardian: false,
): { name: string; phone: string; relationship: string; email?: string };
function contact(input: unknown, guardian: boolean) {
  fields(input, [
    "name",
    "phone",
    "relationship",
    "email",
    ...(guardian ? ["address"] : []),
  ]);
  const value = input as Record<string, unknown>;
  return {
    name: text(value.name, "Contact name"),
    relationship: text(value.relationship, "Relationship"),
    phone: mobile(value.phone, "Contact phone number"),
    ...(value.email ? { email: email(value.email) } : {}),
    ...(guardian
      ? { address: text(value.address, "Guardian address", 300) }
      : {}),
  };
}

export function applicationDetails(body: Record<string, unknown>) {
  check(
    Array.isArray(body.guardians) &&
      body.guardians.length >= 1 &&
      body.guardians.length <= 2,
    "Provide one or two guardian contacts",
  );
  const birth = body.dateOfBirth
    ? dateOnly(body.dateOfBirth, "Date of birth")
    : null;
  check(
    !birth || new Date(birth) <= new Date(),
    "Date of birth cannot be in the future",
  );
  const gender = body.gender;
  check(
    !gender || gender === "male" || gender === "female",
    "Choose a supported gender option",
  );
  return {
    firstName: text(body.firstName, "First name"),
    lastName: text(body.lastName, "Last name"),
    address: text(body.address, "Residential address", 300),
    phone: body.phone ? mobile(body.phone, "Student phone number") : "",
    dateOfBirth: birth ? new Date(birth) : null,
    gender: gender || null,
    previousSchool: body.previousSchool
      ? text(body.previousSchool, "Previous school")
      : "",
    contact: contact(body.guardians[0], true),
    secondContact: body.guardians[1]
      ? contact(body.guardians[1], true)
      : undefined,
    emergencyContact: contact(body.emergency, false),
    levelId: recordId(body.levelId),
    departmentId: body.departmentId ? recordId(body.departmentId) : null,
  };
}

export async function checkApplicationLevel(
  levelId: Types.ObjectId,
  departmentId: Types.ObjectId | null,
  session?: ClientSession,
) {
  const level = await ClassLevel.findOne({ _id: levelId, active: true })
    .session(session ?? null)
    .lean();
  check(level, "Choose an active class level", 409);
  check(
    Boolean(departmentId) === level.usesDepartments,
    level.usesDepartments
      ? "Choose a department"
      : "This class level does not use departments",
  );
  if (departmentId)
    check(
      await Department.exists({
        _id: departmentId,
        active: true,
        levelIds: levelId,
      }).session(session ?? null),
      "The selected department is unavailable for this level",
      409,
    );
}
