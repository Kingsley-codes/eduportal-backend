import mongoose, { type ClientSession, type Model, type Types } from "mongoose";
import bcrypt from "bcrypt";
import Admin from "../models/admin.model.js";
import Teacher from "../models/teacher.model.js";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import AuditLog from "../models/audit.log.model.js";
import {
  AccountToken,
  EmailJob,
  School,
  StatusHistory,
} from "../models/platform.model.js";
import {
  check,
  encrypt,
  hashToken,
  newToken,
  password,
} from "../helpers/platform.js";
import { requireEmailConfiguration } from "./email.service.js";
import type { PrincipalType } from "../helpers/jwtHelper.js";

export interface AccountRecord {
  _id: Types.ObjectId;
  adminID?: string;
  teacherID?: string;
  parentID?: string;
  StudentID?: string;
  customId?: string;
  studentID?: string;
  admissionYear?: number;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  password?: string;
  role?: string;
  status: string;
  sessionVersion: number;
  __v: number;
  profilePhoto?: { publicId?: string; format?: string };
  createdAt: Date;
  updatedAt: Date;
}
export function modelFor(category: PrincipalType): Model<AccountRecord> {
  return { admin: Admin, teacher: Teacher, parent: Parent, student: Student }[
    category
  ] as unknown as Model<AccountRecord>;
}

export async function lockStaffAdministration(
  actorId: Types.ObjectId,
  session: ClientSession,
) {
  const school = await School.findOneAndUpdate(
    { _id: "school" },
    { $inc: { revision: 1 } },
    { session },
  );
  check(school, "Provision the school first", 409);
  const actor = await Admin.findOne({
    _id: actorId,
    status: "active",
    role: "superadmin",
  }).session(session);
  check(actor, "Super Admin access is required", 403);
}
export async function queueAccountLink(
  account: AccountRecord,
  category: PrincipalType,
  purpose: "invite" | "reset",
  actorId: Types.ObjectId,
  session: ClientSession,
) {
  requireEmailConfiguration();
  const token = newToken();
  await AccountToken.deleteMany(
    { accountId: account._id, category, consumedAt: null },
    { session },
  );
  await AccountToken.create(
    [
      {
        accountId: account._id,
        category,
        purpose,
        hash: hashToken(token),
        version: account.sessionVersion ?? 0,
        expiresAt: new Date(
          Date.now() + (purpose === "invite" ? 48 : 1) * 3600000,
        ),
      },
    ],
    { session },
  );
  const school = await School.findById("school").session(session);
  const url = new URL("/account/setup", process.env.FRONTEND_URL!);
  // Fragment avoids sending the bearer token in request logs or referrers.
  url.hash = token;
  await EmailJob.create(
    [
      {
        accountId: account._id,
        category,
        to: account.email,
        subject:
          purpose === "invite"
            ? "Your school portal invitation"
            : "Reset your school portal password",
        encryptedBody: encrypt(
          `Hello ${account.firstName},\n\n${school?.name ?? "Your school"} has sent you a secure ${purpose === "invite" ? "account setup" : "password reset"} link.\n\n${url.href}\n\nThis link expires in ${purpose === "invite" ? "48 hours" : "1 hour"} and can only be used once. If you did not expect this email, contact your school.`,
        ),
      },
    ],
    { session },
  );
  await AuditLog.create(
    [
      {
        admin: actorId,
        action: `${purpose} queued`,
        targetId: account._id,
        targetType: category,
      },
    ],
    { session },
  );
}

export async function consumeAccountLink(
  token: string,
  newPassword: unknown,
  phone?: unknown,
) {
  const validatedPassword = password(newPassword);
  const hashedPassword = await bcrypt.hash(validatedPassword, 12);
  let category: PrincipalType = "admin";
  await mongoose.connection.transaction(async (session) => {
    const link = await AccountToken.findOneAndUpdate(
      {
        hash: hashToken(token),
        consumedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { consumedAt: new Date() },
      { returnDocument: "after", session },
    );
    check(link, "This link is invalid, expired, or has already been used", 400);
    category = link.category;
    const Model = modelFor(category);
    const account = await Model.findById(link.accountId)
      .select("+sessionVersion")
      .session(session);
    check(
      account && account.sessionVersion === link.version,
      "This link is no longer valid",
      400,
    );
    check(
      account.status === "active" ||
        (link.purpose === "invite" && account.status === "pending"),
      "This account is unavailable",
      403,
    );
    if (link.purpose === "invite" && category === "teacher") {
      check(
        account.profilePhoto?.publicId,
        "A profile photo is required before completing teacher setup",
      );
      check(
        typeof phone === "string" && /^\+?[\d ()-]{7,25}$/.test(phone),
        "Enter a valid phone number",
      );
      account.phone = phone;
    }
    account.password = hashedPassword;
    if (link.purpose === "invite") {
      account.status = "active";
      await StatusHistory.create(
        [
          {
            accountId: account._id,
            actorId: account._id,
            category,
            previousStatus: "pending",
            status: "active",
            reason: "Invitation accepted and profile completed",
          },
        ],
        { session },
      );
    }
    account.sessionVersion += 1;
    account.__v += 1;
    await account.save({ session });
    await AuditLog.create(
      [
        {
          action: `${link.purpose} completed`,
          targetId: account._id,
          targetType: category,
        },
      ],
      { session },
    );
  });
  return category;
}
