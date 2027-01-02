import { EmailJob } from "../models/platform.model.js";
import { AccountNotification } from "../models/account-notification.model.js";
import mongoose, { type ClientSession, type Types } from "mongoose";
import validator from "validator";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import { check, email, encrypt, fields, text } from "../helpers/platform.js";

export const studentSummary =
  "firstName lastName class department StudentID studentID status";
export const linkableStudentStatuses = ["active", "suspended"] as const;
export const linkedStudentStatuses = ["active", "suspended", "pending", "graduated", "transferred"] as const;

export function recordId(value: unknown) {
  check(mongoose.isObjectIdOrHexString(value), "Invalid account ID");
  return new mongoose.Types.ObjectId(String(value));
}

export function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function lookupStudent(input: unknown, session?: ClientSession) {
  fields(input, ["name", "admissionNumber"]);
  const { name, admissionNumber } = input as Record<string, unknown>;
  const fullName = text(name, "Student name", 201)
    .replace(/\s+/g, " ")
    .toLowerCase();
  const number = text(admissionNumber, "Admission number", 100);
  const identifier = new RegExp(`^${escapeRegex(number)}$`, "i");
  const student = await Student.findOne({
    status: { $in: linkableStudentStatuses },
    $or: [{ StudentID: identifier }, { studentID: identifier }],
  })
    .select(studentSummary)
    .session(session ?? null)
    .lean();
  check(
    student &&
      `${student.firstName} ${student.lastName}`
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase() === fullName,
    "No student matches that name and admission number",
    404,
  );
  return student;
}

export async function reserveGuardianSlot(
  studentId: Types.ObjectId | string,
  session: ClientSession,
  allowPending = false,
) {
  // Updating this student serializes simultaneous claims across different parents.
  const roster = allowPending
    ? ([...linkableStudentStatuses, "pending"] as const)
    : linkableStudentStatuses;
  const student = await Student.findOneAndUpdate(
    { _id: studentId, status: { $in: roster } },
    { $inc: { familyLinkRevision: 1 } },
    { session, timestamps: false },
  ).lean();
  check(student, "This student is unavailable for linking", 409);
  const count = await Parent.countDocuments({ children: student._id }).session(
    session,
  );
  check(
    count < 2,
    "This student already has two linked parents or guardians",
    409,
  );
  return student._id;
}

export function familyIdentity(body: Record<string, unknown>) {
  return {
    firstName: text(body.firstName, "First name"),
    lastName: text(body.lastName, "Last name"),
    email: email(body.email),
  };
}

export function familyPhone(value: unknown, label: string) {
  const number = text(value, label, 25);
  check(
    validator.isMobilePhone(number, "any"),
    `Enter a valid ${label.toLowerCase()}`,
  );
  return number;
}

export function checkUniqueEmail(error: unknown) {
  if (
    error instanceof mongoose.mongo.MongoServerError &&
    error.code === 11000
  ) {
    check(
      !error.keyPattern?.email,
      "An account already exists for this email",
      409,
    );
  }
  throw error;
}

export async function notifyParentLink(parentId: Types.ObjectId, studentId: Types.ObjectId, outcome: "linked" | "approved" | "rejected", session: ClientSession) {
  const student = await Student.findById(studentId).select("firstName lastName").session(session).lean();
  check(student, "Student unavailable", 404);
  const name = [student.firstName, student.lastName].join(" ");
  const body = outcome === "linked" ? name + " has been linked to your account." : "Your request to link " + name + " was " + outcome + ".";
  if (outcome !== "linked") {
    const parent = await Parent.findById(parentId).select("email notificationPreferences").session(session).lean();
    check(parent, "Parent unavailable",404);
    if (parent.notificationPreferences?.email !== false) await EmailJob.create([{accountId:parentId,category:"parent",to:parent.email,subject:"Update on your student link request",encryptedBody:encrypt(body)}],{session});
  }
  await AccountNotification.create([{ accountId: parentId, category: "parent", title: "Student link " + outcome, body }], { session });
}
