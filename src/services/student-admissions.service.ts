import type { ClientSession, Types } from "mongoose";
import { ClassLevel, Department } from "../models/academics.model.js";
import { check, text } from "../helpers/platform.js";
import { dateOnly } from "./academics.service.js";
import { familyPhone, recordId } from "./family.service.js";
import { studentContacts } from "./student-contacts.service.js";

export const applicationFields = [
  "firstName",
  "lastName",
  "address",
  "phone",
  "dateOfBirth",
  "gender",
  "previousSchool",
  "contact",
  "secondContact",
  "levelId",
  "departmentId",
];

export function applicationDetails(body: Record<string, unknown>) {
  const birth = body.dateOfBirth
    ? dateOnly(body.dateOfBirth, "Date of birth")
    : null;
  check(
    !birth || new Date(birth) <= new Date(),
    "Date of birth cannot be in the future",
  );
  const gender = body.gender;
  check(
    gender === "male" || gender === "female",
    "Choose a gender option",
  );
  return {
    firstName: text(body.firstName, "First name"),
    lastName: text(body.lastName, "Last name"),
    address: text(body.address, "Residential address", 300),
    phone: body.phone ? familyPhone(body.phone, "Student phone number") : "",
    dateOfBirth: birth ? new Date(birth) : null,
    gender,
    previousSchool: body.previousSchool
      ? text(body.previousSchool, "Previous school")
      : "",
    ...studentContacts(body),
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
