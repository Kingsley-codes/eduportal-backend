import type { RequestHandler } from "express";
import { v2 as cloudinary } from "cloudinary";
import { configurePrivateMedia } from "../services/media.service.js";
import { updateOwnProfile } from "../services/profile.service.js";
import { assessTermFees } from "../services/fee-assessments.service.js";
import { audit, placementInput, validatePlacement, writeAcademicContext } from "../services/academics.service.js";
import mongoose from "mongoose";
import { EmailJob, School, StatusHistory } from "../models/platform.model.js";
import AuditLog from "../models/audit.log.model.js";
import Admin from "../models/admin.model.js";
import { ClassLevel, Enrollment, TeacherAssignment } from "../models/academics.model.js";
import Parent from "../models/parent.model.js";
import type { PrincipalType } from "../helpers/jwtHelper.js";
import { accountIdFields, exposeAccountId } from "../helpers/accountId.js";
import {
  check,
  email,
  fields,
  roles,
  categories,
  text,
  encrypt,
} from "../helpers/platform.js";
import { modelFor, queueAccountLink } from "../services/accounts.service.js";
import { requireEmailConfiguration } from "../services/email.service.js";
import { publishRealtime } from "../services/realtime.service.js";
import { createAuthHandlers } from "./auth.controller.js";

export const auth = createAuthHandlers("admin");

export const listStaff: RequestHandler = async (req, res) => {
  const category = req.query.category === "admin" ? "admin" : "teacher";
  const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Number(req.query.pageSize ?? 20);
    check(Number.isSafeInteger(page) && page <= 100000 && [10, 20, 50, 100].includes(pageSize), "Invalid pagination settings");
  const filter: Record<string, unknown> = {};
  if (req.query.status) {
    check(
      ["active", "pending", "suspended", "expelled", "resigned"].includes(
        String(req.query.status),
      ),
      "Invalid status",
    );
    filter.status = req.query.status;
  }
  if (req.query.q) {
    const q = text(req.query.q, "Search", 100).replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );
    filter.$or = ["firstName", "lastName", "email"].map((key) => ({
      [key]: { $regex: q, $options: "i" },
    }));
  }
  const Model = modelFor(category);
  const [items, total] = await Promise.all([
    Model.find(filter)
      .select(
        `${accountIdFields[category]} customId firstName lastName email phone role status createdAt updatedAt __v`,
      )
      .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
      .lean(),
    Model.countDocuments(filter),
  ]);
  res.json({
    status: "success",
    data: {
      items: items.map((account) => exposeAccountId(account, category)),
      total,
      page,
        pageSize,
    },
  });
};

export const inviteStaff: RequestHandler = async (req, res) => {
  fields(req.body, ["category", "firstName", "lastName", "email", "role"]);
  const category: unknown = req.body.category;
  check(
    category === "admin" || category === "teacher",
    "Choose teacher or administrator",
  );
  check(
    category !== "admin" || roles.includes(req.body.role),
    "Choose a valid admin role",
  );
  requireEmailConfiguration();
  let id = "";
  const idField = accountIdFields[category];
  let staffID: string | undefined;
  await mongoose.connection.transaction(async (session) => {
    const Model = modelFor(category);
    const [account] = await Model.create(
      [
        {
          firstName: text(req.body.firstName, "First name"),
          lastName: text(req.body.lastName, "Last name"),
          email: email(req.body.email),
          ...(category === "admin" ? { role: req.body.role } : {}),
          status: "pending",
        },
      ],
      { session },
    );
    check(account, "Unable to create staff account", 500);
    id = account._id.toString();
    staffID = account[idField];
    await queueAccountLink(account, category, "invite", req.admin!, session);
    await StatusHistory.create(
      [
        {
          accountId: account._id,
          actorId: req.admin!,
          category,
          status: "pending",
          reason: "Staff invitation created",
        },
      ],
      { session },
    );
  });
  res.status(201).json({
    status: "success",
    data: { id, [idField]: staffID },
    message: "Account created. Invitation queued for Gmail delivery.",
  });
};

export const staffDetail: RequestHandler = async (req, res) => {
  const category = req.params.category as "admin" | "teacher";
  const account = await modelFor(category)
    .findById(req.params.id)
    .select(
      `${accountIdFields[category]} customId firstName lastName email phone role status createdAt updatedAt __v profilePhoto.publicId profilePhoto.format`,
    )
    .lean();
  check(account, "Staff account not found", 404);
  const [history, delivery] = await Promise.all([
    StatusHistory.find({ accountId: account._id, category })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
    EmailJob.findOne({ accountId: account._id, category })
      .sort({ createdAt: -1 })
      .select("status error createdAt")
      .lean(),
  ]);
  const { profilePhoto, ...accountData } = account;
  let photoUrl: string | null = null;
  if (profilePhoto?.publicId) {
    configurePrivateMedia();
    photoUrl = cloudinary.utils.private_download_url(
      profilePhoto.publicId,
      profilePhoto.format ?? "jpg",
      {
        type: "authenticated",
        resource_type: "image",
        expires_at: Math.floor(Date.now() / 1000) + 60,
      },
    );
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    status: "success",
    data: {
      account: exposeAccountId(accountData, category),
      photoUrl,
      history,
      delivery,
    },
  });
};

export function updateAccount(
  fixedCategory?: "student" | "parent",
): RequestHandler {
  return async (req, res) => {
    fields(req.body, [
      "firstName",
      "lastName",
      "email",
      "phone",
      "address",
      "dateOfBirth",
      "gender",
      "previousSchool",
      "role",
      "status",
      "reason",
      "version",
      "suspendedUntil",
    ]);

    const category =
      fixedCategory ?? (req.params.category as "admin" | "teacher");
    const isStaff = category === "admin" || category === "teacher";
    if (!isStaff) {
      fields(req.body, ["firstName", "lastName", "email", "phone", "address", "dateOfBirth", "gender", "previousSchool", "status", "reason", "version", ...(category === "student" ? ["suspendedUntil"] : [])]);
      check(req.body.status !== undefined || ["firstName", "lastName", "email", "phone", "address", "dateOfBirth", "gender", "previousSchool"].some((key) => req.body[key] !== undefined), "Provide a profile change or status");
    }

    check(
      Number.isSafeInteger(req.body.version),
      "A record version is required",
    );

    const reason = req.body.reason === undefined
      ? "Profile details updated"
      : text(req.body.reason, "Reason", 500);

    const updated = await mongoose.connection.transaction(async (session) => {
      const Model = modelFor(category);
      const account = await Model.findById(req.params.id)
        .select("+password +sessionVersion")
        .session(session);
      check(account, "Account not found", 404);
      check(
        account.__v === req.body.version,
        "This record has changed. Reload and try again.",
        409,
      );
      const before = account.status;
      const historyKeys = ["firstName", "lastName", "email", "phone", "address", "dateOfBirth", "gender", "previousSchool", "role", "status", "suspendedUntil", "class", "department", "levelId", "armId"];
      const snapshot = () => Object.fromEntries(historyKeys.map((key) => [key, account.get(key) ?? null]));
      const previous = snapshot();
      const wasActiveSuperAdmin =
        category === "admin" &&
        before === "active" &&
        account.role === "superadmin";
      if (req.body.status !== undefined) {
        check(
          ["active", "rejected", "suspended", "expelled", "graduated", "transferred"].includes(req.body.status),
          "Invalid status",
        );
        check(
          category === "student" || !["graduated", "transferred"].includes(req.body.status),
          "Graduated and transferred statuses are only for students",
        );
        check(
          category !== "student" || !["graduated", "transferred"].includes(account.status),
          "Graduated and transferred student records are read-only",
          409,
        );
        check(
          req.body.status !== "rejected" || (category === "student" && account.status === "pending"),
          "Only pending student applications can be rejected",
          409,
        );
        check(
          account.status !== "expelled",
          "Expelled accounts cannot be reinstated",
          409,
        );
        check(
          category !== "student" || account.status !== "rejected" || req.body.status === "rejected",
          "Rejected students must reapply before their account can be activated",
          409,
        );
        check(
          (account.password &&
            (category !== "teacher" || account.profilePhoto?.publicId)) ||
            req.body.status !== "active",
          "The account holder must complete their invitation before activation",
          409,
        );
        check(
          account.status !== "pending" || req.body.status !== "suspended",
          "A pending account must complete its invitation before suspension",
          409,
        );
        if (req.body.status === "graduated") {
          const school = await School.findById("school").select("activeSessionId").session(session).lean();
          let currentLevelId = category === "student" ? account.get("levelId") as mongoose.Types.ObjectId | undefined : undefined;
          if (!currentLevelId && school?.activeSessionId && category === "student") {
            const enrollment = await Enrollment.findOne({ sessionId: school.activeSessionId, studentId: account._id }).select("levelId").session(session).lean();
            currentLevelId = enrollment?.levelId;
          }
          const levels = await ClassLevel.find({ active: true }).sort({ rank: -1, _id: -1 }).session(session).lean();
          check(levels.length >= 2 && levels.every((level) => Number.isSafeInteger(level.rank)), "Configure an order for every active class level before graduating a student", 409);
          check(currentLevelId && levels.slice(0, 2).some((level) => level._id.equals(currentLevelId!)), "Only students in one of the two highest class levels can graduate", 409);
        }
        account.status = req.body.status;
        if (category === "student") {
          if (req.body.status === "suspended" && req.body.suspendedUntil) {
            const until = new Date(req.body.suspendedUntil);
            check(!Number.isNaN(until.getTime()) && until > new Date(), "Suspension expiry must be a future date");
            account.set("suspendedUntil", until);
          } else {
            account.set("suspendedUntil", null);
          }
          if (req.body.status === "graduated" || req.body.status === "transferred") {
            account.set("class", undefined);
            account.set("levelId", undefined);
            account.set("armId", undefined);
            account.set("department", undefined);
          }
        }
      }
      if (req.body.role !== undefined) {
        check(
          category === "admin" && roles.includes(req.body.role),
          "Invalid administrator role",
        );
        check(
          String(account._id) !== String(req.admin),
          "Super Admins cannot change their own administrator role",
          403,
        );
        account.role = req.body.role;
      }
      if (
        wasActiveSuperAdmin &&
        (account.status !== "active" || account.role !== "superadmin")
      ) {
        // A concurrent change to this surviving account must retry against the new roster.
        const survivor = await Admin.findOneAndUpdate(
          {
            _id: { $ne: account._id },
            role: "superadmin",
            status: "active",
          },
          { $inc: { administrationRevision: 1 } },
          { session, sort: { _id: 1 }, timestamps: false },
        );
        check(survivor, "Keep at least one active Super Admin", 409);
      }
      for (const key of ["firstName", "lastName"] as const)
        if (req.body[key] !== undefined)
          account[key] = text(req.body[key], key);
      if (req.body.email !== undefined) account.email = email(req.body.email);
      if (req.body.phone !== undefined) {
        const phone = typeof req.body.phone === "string" ? req.body.phone.trim() : "";
        if (phone) check(/^[+()\d\s.-]{7,25}$/.test(phone), "Enter a valid phone number");
        account.set("phone", phone || undefined);
      }
      if (req.body.address !== undefined) account.set("address", text(req.body.address, "Address", 300));
      if (req.body.previousSchool !== undefined && category === "student") account.set("previousSchool", text(req.body.previousSchool, "Previous school", 200));
      if (req.body.gender !== undefined && category === "student") {
        check(["male", "female"].includes(req.body.gender), "Choose a valid gender");
        account.set("gender", req.body.gender);
      }
      if (req.body.dateOfBirth !== undefined && category === "student") {
        const birthday = text(req.body.dateOfBirth, "Date of birth", 10);
        const date = new Date(`${birthday}T00:00:00.000Z`);
        check(/^\d{4}-\d{2}-\d{2}$/.test(birthday) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === birthday && date < new Date(), "Enter a valid date of birth");
        account.set("dateOfBirth", date);
      }
      const approval = category === "student" && before === "pending" && account.status === "active";
      let approvalScope;
      if (approval) {
        const school = await writeAcademicContext(session);
        check(school.activeSessionId && school.activeTermId, "Activate a session and term before approving enrollment", 409);
        check(account.get("levelId"), "Select an application class before approval", 409);
        const target = await validatePlacement(placementInput({ levelId: account.get("levelId"), armId: account.get("armId") }), session);
        const enrollment = await new Enrollment({ ...target, studentId: account._id, sessionId: school.activeSessionId, termId: school.activeTermId }).save({ session });
        account.set({ class: target.className, department: target.departmentName });
        approvalScope = { sessionId: school.activeSessionId, termId: school.activeTermId };
        await audit(session, req.admin!, "student enrolled", "enrollment", enrollment._id, { after: enrollment.toObject() });
      }
      const current = snapshot();
      const changed = historyKeys.filter((key) => JSON.stringify(previous[key]) !== JSON.stringify(current[key]));
      account.sessionVersion += 1;
      account.__v += 1;
      await account.save({ session });
      if (approvalScope) await assessTermFees(approvalScope.sessionId, approvalScope.termId, session, { studentId: account._id });
      if (before !== account.status)
        await StatusHistory.create(
          [
            {
              accountId: account._id,
              actorId: req.admin!,
              category,
              previousStatus: before,
              status: account.status,
              reason,
            },
          ],
          { session },
        );
      await AuditLog.create(
        [
          {
            admin: req.admin!,
            action: isStaff ? "staff updated" : "account status updated",
            targetId: account._id,
            targetType: category,
            details: {
              reason,
              before: Object.fromEntries(changed.map((key) => [key, previous[key]])),
              after: Object.fromEntries(changed.map((key) => [key, current[key]])),
              fields: changed,
            },
          },
        ],
        { session },
      );
      return { status: account.status, role: account.role, __v: account.__v, email: account.email, firstName: account.firstName, previousStatus: before };
    });
    if (category === "student" && !["active", "suspended"].includes(updated.status) && updated.previousStatus !== updated.status) {
      const studentId = new mongoose.Types.ObjectId(String(req.params.id));
      const school = await School.findById("school").select("activeSessionId activeTermId").lean();
      const enrollment = school?.activeSessionId
        ? await Enrollment.findOne({ sessionId: school.activeSessionId, studentId }).select("armId").lean()
        : null;
      const [parents, assignments] = await Promise.all([
        Parent.find({ status: "active", children: studentId }).select("_id").lean(),
        enrollment?.armId && school?.activeSessionId && school.activeTermId
          ? TeacherAssignment.find({ sessionId: school.activeSessionId, termId: school.activeTermId, armId: enrollment.armId, subjectId: null, current: true }).select("teacherId").lean()
          : Promise.resolve([]),
      ]);
      const event = { type: "class-context-changed" };
      for (const parent of parents) publishRealtime("parent", String(parent._id), event);
      for (const assignment of assignments) publishRealtime("teacher", String(assignment.teacherId), event);
    }
    if (category === "student" && updated.status === "rejected" && updated.previousStatus !== "rejected") {
      const school = await School.findById("school").select("name").lean();
      await EmailJob.create({
        accountId: new mongoose.Types.ObjectId(String(req.params.id)),
        category: "student",
        to: updated.email,
        subject: "Update on your student application",
        encryptedBody: encrypt(`Hello ${updated.firstName},\n\n${school?.name ?? "Your school"} has reviewed your student application and cannot approve it at this time.\n\nReason: ${reason}\n\nYou may reapply with updated information. Please contact the school office if you need help.`),
      });
    }
    res.json({
      status: "success",
      message: "Account updated. Existing sessions revoked.",
      data: { status: updated.status, role: updated.role, __v: updated.__v },
    });
  };
}

export function resendAccountInvitation(
  fixedCategory?: PrincipalType,
): RequestHandler {
  return async (req, res) => {
    await mongoose.connection.transaction(async (session) => {
      const category =
        fixedCategory ?? (req.params.category as "admin" | "teacher");
      const account = await modelFor(category)
        .findById(req.params.id)
        .select("+sessionVersion +password")
        .session(session);
      check(
        account?.status === "pending",
        "Only pending accounts can be invited",
        409,
      );
      check(
        category !== "student" || !account.password,
        "Activate this registered student from their account details",
        409,
      );
      // Contend with setup/reset/status changes before invalidating the old invitation.
      account.__v += 1;
      await account.save({ session });
      await queueAccountLink(account, category, "invite", req.admin!, session);
    });
    res.status(202).json({
      status: "success",
      message: "A new invitation is queued. Previous links are invalid.",
    });
  };
}

export const teacherDirectory: RequestHandler = async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  check(Number.isSafeInteger(page) && page <= 100000, "Invalid page");
  const Model = modelFor("teacher");
  const [items, total] = await Promise.all([
    Model.find({ status: "active" })
      .select("firstName lastName")
      .sort({ lastName: 1, _id: 1 })
      .skip((page - 1) * 50)
      .limit(50)
      .lean(),
    Model.countDocuments({ status: "active" }),
  ]);
  res.json({ status: "success", data: { items, total, page, pageSize: 50 } });
};

export const requestPasswordReset: RequestHandler = async (req, res) => {
  fields(req.body, ["category", "email"]);
  check(categories.includes(req.body.category), "Invalid account category");
  const category = req.body.category as (typeof categories)[number];
  const normalized = email(req.body.email);
  requireEmailConfiguration();
  await mongoose.connection.transaction(async (session) => {
    const account = await modelFor(category)
      .findOne({ email: normalized })
      .select("+sessionVersion")
      .session(session);
    if (!account || account.status !== "active") return;
    account.__v += 1;
    await account.save({ session });
    await queueAccountLink(account, category, "reset", req.admin!, session);
  });
  res.status(202).json({
    status: "success",
    message: "If an eligible account exists, a reset link has been queued.",
  });
};

export const updateProfile: RequestHandler = async (req, res) => {
  await updateOwnProfile("admin", req.admin, req.body);
  res.json({ status: "success", message: "Profile updated" });
};
