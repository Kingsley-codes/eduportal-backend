import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { v2 as cloudinary } from "cloudinary";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import AuditLog from "../models/audit.log.model.js";
import { ClassArm, ClassLevel, Enrollment } from "../models/academics.model.js";
import {
  requireVersion,
  placementInput,
  validatePlacement,
  writeAcademicContext,
} from "../services/academics.service.js";
import { EmailJob, School, StatusHistory } from "../models/platform.model.js";
import { accountIdFields, exposeAccountId } from "../helpers/accountId.js";
import { check, fields, text } from "../helpers/platform.js";
import { modelFor, queueAccountLink } from "../services/accounts.service.js";
import { configurePrivateMedia } from "../services/media.service.js";
import { studentContacts } from "../services/student-contacts.service.js";
import {
  escapeRegex,
  checkUniqueEmail,
  familyIdentity,
  familyPhone,
  recordId,
  reserveGuardianSlot,
  notifyParentLink,
  studentSummary,
} from "../services/family.service.js";

type Category = "student" | "parent";
const identityFields = ["firstName", "lastName", "email"];
const accountSummary = "firstName lastName email status customId __v createdAt";

function studentDetails(body: Record<string, unknown>) {
  const birthday = text(body.dateOfBirth, "Date of birth", 10);
  const dateOfBirth = new Date(`${birthday}T00:00:00.000Z`);
  check(
    /^\d{4}-\d{2}-\d{2}$/.test(birthday) &&
      Number.isFinite(dateOfBirth.getTime()) &&
      dateOfBirth.toISOString().slice(0, 10) === birthday &&
      dateOfBirth < new Date(),
    "Enter a valid date of birth",
  );
  return {
    address: text(body.address, "Student address", 300),
    ...(body.phone ? { phone: familyPhone(body.phone, "Student phone") } : {}),
    dateOfBirth,
    ...studentContacts(body),
  };
}

export function listFamilyAccounts(category: Category): RequestHandler {
  return async (req, res) => {
    const page = Number(req.query.page || 1);
      const pageSize = Number(req.query.pageSize ?? 20);
    check(
        Number.isSafeInteger(page) && page >= 1 && page <= 100000 && [10, 20, 50, 100].includes(pageSize),
        "Invalid pagination settings",
    );
    const filter: Record<string, unknown> = {};
    if (req.query.status) {
      check(
          ["active", "pending", "rejected", "suspended", "expelled", "graduated", "transferred"].includes(
          String(req.query.status),
        ),
        "Invalid status",
      );
      filter.status = String(req.query.status);
    }
    if (category === "parent" && req.query.pending === "true") {
      filter["pendingChildren.0"] = { $exists: true };
    }
    if (category === "student") {
      const { levelId, armId, departmentId } = req.query;
      check(levelId || (!armId && !departmentId), "Choose a class level first");
      if (levelId) {
        const id = recordId(levelId);
        const level = await ClassLevel.findById(id).select("name").lean();
        check(level, "Choose a class level");
        const classMatch = [
          { levelId: id, status: { $in: ["active", "suspended"] } },
          {
            levelId: null,
            status: { $in: ["active", "suspended"] },
            class: new RegExp(`^${escapeRegex(level.name)}$`, "i"),
          },
        ];
        if (armId || departmentId) {
          const classes = await ClassArm.find({
            levelId: id,
            ...(armId && { _id: recordId(armId) }),
            ...(departmentId && { departmentId: recordId(departmentId) }),
          })
            .select("_id")
            .lean();
          const arms = classes.map(({ _id }) => _id);
          const school = await School.findById("school")
            .select("activeSessionId")
            .lean();
          const sessionId = school?.activeSessionId;
          const students = sessionId
            ? await Enrollment.distinct("studentId", {
                sessionId,
                levelId: id,
                armId: { $in: arms },
              })
            : [];
          filter.$or = [
            { _id: { $in: students }, status: { $in: ["active", "suspended"] } },
            { levelId: id, armId: { $in: arms }, status: { $in: ["active", "suspended"] } },
          ];
        } else {
          filter.$or = classMatch;
        }
      }
    }
    if (req.query.q) {
      const terms = text(req.query.q, "Search", 201).split(/\s+/);
      const keys =
        category === "student"
          ? [
              "firstName",
              "lastName",
              "email",
              "StudentID",
              "studentID",
              "class",
              "department",
            ]
          : ["firstName", "lastName", "email", "parentID"];
      filter.$and = terms.map((term) => ({
        $or: keys.map((key) => ({ [key]: new RegExp(escapeRegex(term), "i") })),
      }));
    }
    const Model = modelFor(category);
    const extras =
      category === "student" ? "class department studentID" : "pendingChildren";
    const [items, total] = await Promise.all([
      Model.find(filter)
        .select(`${accountSummary} ${accountIdFields[category]} ${extras}`)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      Model.countDocuments(filter),
    ]);
    const pendingIds =
      category === "student"
        ? items
            .filter((item) => item.status === "pending")
            .map((item) => item._id)
        : [];
    const readyToActivate = new Set(
      (pendingIds.length
        ? await Student.distinct("_id", {
            _id: { $in: pendingIds },
            status: "pending",
            password: { $type: "string", $ne: "" },
          })
        : []
      ).map(String),
    );
    res.json({
      status: "success",
      data: {
        items: items.map((item) => {
          const { pendingChildren, studentID, ...account } =
            item as typeof item & { pendingChildren?: unknown[] };
          return {
            ...exposeAccountId(account, category),
            ...(category === "student"
              ? {
                  StudentID: account.StudentID ?? studentID ?? account.customId,
                  canActivate: readyToActivate.has(String(item._id)),
                }
              : {}),
            ...(category === "parent"
              ? { pendingCount: pendingChildren?.length ?? 0 }
              : {}),
          };
        }),
        total,
        page,
        pageSize,
      },
    });
  };
}

export function inviteFamilyAccount(category: Category): RequestHandler {
  return async (req, res) => {
    fields(
      req.body,
      category === "student"
        ? [
            ...identityFields,
            "levelId",
            "armId",
            "class",
            "department",
            "address",
            "phone",
            "dateOfBirth",
            "contact",
            "secondContact",
          ]
        : [...identityFields, "phone", "children"],
    );
    const person = familyIdentity(req.body);
    const student =
      category === "student" ? studentDetails(req.body) : undefined;
    const level =
      category === "student"
        ? req.body.levelId
          ? { _id: recordId(req.body.levelId) }
          : { key: text(req.body.class, "Class level").toLowerCase() }
        : null;
    const departmentName =
      category === "student" && req.body.department
        ? text(req.body.department, "Department")
        : null;
    const parentPhone =
      category === "parent" && req.body.phone
        ? familyPhone(req.body.phone, "Phone number")
        : undefined;
    let childIds: string[] = [];
    if (category === "parent") {
      check(
        Array.isArray(req.body.children) &&
          req.body.children.length >= 1 &&
          req.body.children.length <= 20,
        "Select between 1 and 20 children",
      );
      childIds = [
        ...new Set<string>(
          req.body.children.map((id: unknown) => String(recordId(id))),
        ),
      ].sort();
    }
    try {
      const id = await mongoose.connection.transaction(async (session) => {
        let invitedPlacement = {};
        if (level) {
          await writeAcademicContext(session);
          const classLevel = await ClassLevel.findOne({
            ...level,
            active: true,
          })
            .session(session)
            .lean();
          check(classLevel, "Choose an active class level", 409);
          const target = await validatePlacement(
            placementInput({ levelId: classLevel._id, armId: req.body.armId }),
            session,
            true,
          );
          check(
            !departmentName ||
              departmentName.toLowerCase() ===
                target.departmentName.toLowerCase(),
            "The department must match the selected class",
            409,
          );
          invitedPlacement = {
            class: target.className,
            levelId: target.levelId,
            armId: target.armId,
            ...(target.departmentName
              ? { department: target.departmentName }
              : {}),
          };
        }
        const children = [];
        for (const childId of childIds) {
          children.push(await reserveGuardianSlot(childId, session, true));
        }
        const Model = modelFor(category);
        const account = new Model({
          ...person,
          ...(category === "student"
            ? { ...student, ...invitedPlacement }
            : { children, ...(parentPhone ? { phone: parentPhone } : {}) }),
          status: "pending",
        });
        await account.save({ session });
        await queueAccountLink(
          account,
          category,
          "invite",
          req.admin!,
          session,
        );
        await StatusHistory.create(
          [
            {
              accountId: account._id,
              actorId: req.admin!,
              category,
              status: "pending",
              reason: "Invitation created",
            },
          ],
          { session },
        );
        if (children.length) {
          for (const child of children) await notifyParentLink(account._id, child, "linked", session);
          await AuditLog.create(
            [
              {
                admin: req.admin!,
                action: "children linked at invitation",
                targetId: account._id,
                targetType: "parent",
                details: { children },
              },
            ],
            { session },
          );
        }
        return account._id;
      });
      res.status(201).json({
        status: "success",
        data: { id },
        message: "Invitation queued for email delivery",
      });
    } catch (error) {
      checkUniqueEmail(error);
    }
  };
}

export function familyAccountDetail(category: Category): RequestHandler {
  return async (req, res) => {
    const id = recordId(req.params.id);
    const extras =
      category === "student"
        ? "class department levelId armId dateOfBirth gender previousSchool address contact secondContact studentID profilePhoto +password"
        : "children pendingChildren childRequests profilePhoto";
    const account = await modelFor(category)
      .findById(id)
      .select(`${accountSummary} ${accountIdFields[category]} phone ${extras}`)
      .lean();
    check(account, "Account not found", 404);
    const {
      children,
      pendingChildren,
      childRequests,
      studentID,
      password,
      profilePhoto,
      ...details
    } = account as typeof account & {
      children?: mongoose.Types.ObjectId[];
      pendingChildren?: mongoose.Types.ObjectId[];
      childRequests?: {studentId: mongoose.Types.ObjectId; status:string}[];
    };
    const [history, delivery, students, parents] = await Promise.all([
      StatusHistory.find({ accountId: id, category })
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      EmailJob.findOne({ accountId: id, category })
        .sort({ createdAt: -1 })
        .select("status error createdAt")
        .lean(),
      category === "parent"
        ? Student.find({
            _id: { $in: [...(children ?? []), ...(pendingChildren ?? []), ...(childRequests ?? []).map((r) => r.studentId)] },
          })
            .select(`${studentSummary} email dateOfBirth`)
            .lean()
        : [],
      category === "student"
        ? Parent.find({ children: id })
            .select("firstName lastName email parentID status")
            .lean()
        : [],
    ]);
    const pendingIds = new Set(pendingChildren?.map(String));
    let photoUrl: string | null = null;
    if (profilePhoto?.publicId) {
      configurePrivateMedia();
      photoUrl = cloudinary.utils.private_download_url(
        profilePhoto.publicId,
        profilePhoto.format ?? "jpg",
        {
          type: "authenticated",
          resource_type: "image",
          expires_at: Math.floor(Date.now() / 1000) + 300,
        },
      );
    }
    res.json({
      status: "success",
      data: {
        account: {
          ...exposeAccountId(details, category),
          photoUrl,
          ...(category === "student"
            ? {
                StudentID: details.StudentID ?? studentID ?? details.customId,
                canActivate: account.status === "pending" && Boolean(password),
              }
            : {}),
        },
        history,
        delivery,
        children: students.map((student) => ({
          ...student,
          StudentID: student.StudentID ?? student.studentID,
          pending: pendingIds.has(String(student._id)),
          linked: children?.some((id) => id.equals(student._id)) ?? false,
          decision: [...(childRequests ?? [])].reverse().find((r) => r.studentId.equals(student._id))?.status,
        })),
        parents,
      },
    });
  };
}

export const reviewChild: RequestHandler = async (req, res) => {
  const id = recordId(req.params.id);
  const studentId = recordId(req.params.studentId);
  fields(req.body, ["decision"]);
  const decision: unknown = req.body.decision;
  check(
    decision === "approve" || decision === "reject",
    "Choose approve or reject",
  );
  await mongoose.connection.transaction(async (session) => {
    const parent = await Parent.findById(id).session(session);
    check(parent, "Parent account not found", 404);
    check(
      parent.pendingChildren.some(
        (child) => String(child) === String(studentId),
      ),
      "This link request has already been reviewed",
      409,
    );
    await notifyParentLink(id, studentId, decision === "approve" ? "approved" : "rejected", session);
    if (decision === "approve") {
      check(
        parent.status === "active",
        "The parent account must be active",
        409,
      );
      await reserveGuardianSlot(studentId, session);
    }
    parent.pendingChildren = parent.pendingChildren.filter((child) => !child.equals(studentId));
    if (decision === "approve" && !parent.children.some((child) => child.equals(studentId))) parent.children.push(studentId);
    const status = decision === "approve" ? "approved" : "rejected";
    const request = parent.childRequests.find((r) => r.studentId.equals(studentId) && r.status === "pending");
    const reviewedAt = new Date();
    if (request) { request.status = status; request.reviewedAt = reviewedAt; }
    else parent.childRequests.push({ studentId, status, requestedAt: reviewedAt, reviewedAt });
    parent.increment();
    await parent.save({session});
    await AuditLog.create(
      [
        {
          admin: req.admin!,
          action:
            decision === "approve"
              ? "child link approved"
              : "child link rejected",
          targetId: parent._id,
          targetType: "parent",
          details: { studentId, before:{status:"pending"}, after:{status:decision === "approve" ? "approved" : "rejected"} },
        },
      ],
      { session },
    );
  });
  res.json({ status: "success" });
};

export const overrideGuardianDecision: RequestHandler = async (req, res) => {
  fields(req.body, ["decision", "reason", "version"]);
  const parentId = recordId(req.params.id);
  const studentId = recordId(req.params.studentId);
  const reason = text(req.body.reason, "Override reason", 500);
  const decision: unknown = req.body.decision;
  check(decision === "approved" || decision === "rejected", "Choose an approval or rejection");
  await mongoose.connection.transaction(async (session) => {
    const parent = await Parent.findById(parentId).session(session);
    check(parent, "Parent unavailable", 404);
    requireVersion(req.body.version,parent.__v);
    const request = [...parent.childRequests].reverse().find((r) => r.studentId.equals(studentId));
    check(request && request.status !== "pending" && request.status !== decision, "Choose a reviewed request with a different decision",409);
    const linked = parent.children.some((id) => id.equals(studentId));
    const before = { status: request.status, linked, reviewedAt: request.reviewedAt };
    if (decision === "approved") {
      check(parent.status === "active", "The parent must be active",409);
      if (!linked) {
        await reserveGuardianSlot(studentId,session);
        parent.children.push(studentId);
      }
    } else parent.children = parent.children.filter((id) => !id.equals(studentId));
    request.status = decision;
    request.reviewedAt = new Date();
    parent.increment();
    await parent.save({session});
    await notifyParentLink(parentId,studentId,decision,session);
    await AuditLog.create([{ admin:req.admin!, targetType:"parent", targetId:parentId, action:"guardian decision overridden",
      details:{studentId,reason,before,after:{status:decision,linked:decision === "approved",reviewedAt:request.reviewedAt}} }],{session});
  });
  res.json({status:"success"});
};

export const setAdminFamilyLink: RequestHandler = async (req, res) => {
  fields(req.body, ["linked"]);
  check(typeof req.body.linked === "boolean", "Choose whether the parent is linked");
  const studentId = recordId(req.params.id);
  const parentId = recordId(req.params.parentId);
  await mongoose.connection.transaction(async (session) => {
    const [student, parent] = await Promise.all([
      Student.findById(studentId).session(session),
      Parent.findById(parentId).session(session),
    ]);
    check(student && parent, "Student or parent account not found", 404);
    if (req.body.linked) {
      check(student.status !== "rejected", "Rejected students cannot be linked", 409);
      if (!parent.children.some((id) => id.equals(studentId))) {
        await reserveGuardianSlot(studentId, session, true);
        parent.children.push(studentId);
        await notifyParentLink(parentId, studentId, "linked", session);
      }
      for (const request of parent.childRequests) {
        if (request.studentId.equals(studentId) && request.status === "pending") {
          request.status = "approved";
          request.reviewedAt = new Date();
        }
      }
      parent.pendingChildren = parent.pendingChildren.filter((id) => !id.equals(studentId));
    } else {
      parent.children = parent.children.filter((id) => !id.equals(studentId));
      parent.pendingChildren = parent.pendingChildren.filter((id) => !id.equals(studentId));
    }
    parent.increment();
    student.__v += 1;
    await Promise.all([parent.save({ session }), student.save({ session })]);
    await AuditLog.create([{
      admin: req.admin!,
      action: req.body.linked ? "student linked to parent" : "student unlinked from parent",
      targetId: studentId,
      targetType: "student",
      details: { parentId },
    }], { session });
  });
  res.json({ status: "success" });
};

export const setAdminStudentPlacement: RequestHandler = async (req, res) => {
  fields(req.body, ["operation", "levelId", "armId", "departmentId", "reason"]);
  check(["transfer", "promote", "demote", "correct"].includes(req.body.operation), "Choose transfer, promote, or demote");
  const placement = placementInput(req.body);
  const reason = text(req.body.reason, "Reason", 500);
  const studentId = recordId(req.params.id);
  await mongoose.connection.transaction(async (session) => {
    const student = await Student.findById(studentId).session(session);
    if (req.body.operation === "correct") {
      check(student?.status === "pending", "Only pending applications can be corrected", 409);
      const target = await validatePlacement(placement, session);
      const before = { class: student.class, department: student.department, levelId: student.levelId, armId: student.armId };
      const after = { class: target.className, department: target.departmentName, levelId: target.levelId, armId: target.armId };
      student.set(after);
      student.__v += 1;
      await student.save({ session });
      await AuditLog.create([{ admin: req.admin!, targetType: "student", targetId: studentId, action: "application placement corrected", details: { reason, before, after } }], { session });
      return;
    }
    const school = await School.findById("school").session(session).lean();
    check(school?.activeSessionId, "Activate an academic session first", 409);

    check(student && ["active", "suspended"].includes(student.status), "Only enrolled students can change class placement", 409);
    const enrollment = await Enrollment.findOne({ studentId, sessionId: school.activeSessionId }).session(session);
    check(enrollment, "Student has no enrollment in the active session", 404);
    const previous = { levelId: enrollment.levelId, armId: enrollment.armId, departmentId: enrollment.departmentId, className: enrollment.className };
    const currentLevel = await ClassLevel.findById(enrollment.levelId).session(session).lean();
    const target = await validatePlacement(placement, session);
    const targetLevel = await ClassLevel.findById(target.levelId).session(session).lean();
    check(currentLevel && targetLevel, "Class level unavailable", 409);
    if (req.body.operation === "transfer")
      check(currentLevel._id.equals(targetLevel._id) && String(enrollment.armId ?? "") !== String(target.armId ?? ""), "Transfer to a different arm in the same class level", 409);
    else {
      const upwards = req.body.operation === "promote";
      const adjacent = await ClassLevel.findOne({active:true, rank:upwards ? {$gt:currentLevel.rank} : {$lt:currentLevel.rank}}).sort({rank:upwards ? 1 : -1}).session(session).lean();
      check(adjacent?._id.equals(targetLevel._id), "Promotion and demotion must move to the immediately adjacent class level", 409);
    }
    const effectiveTo = new Date();
    enrollment.placementHistory.push({ ...previous, departmentName: enrollment.departmentName,
      effectiveFrom: enrollment.placementSince ?? enrollment.createdAt, effectiveTo, reason, actorId: req.admin });
    enrollment.placementSince = effectiveTo;
    enrollment.levelId = target.levelId;
    enrollment.armId = target.armId;
    enrollment.departmentId = target.departmentId;
    enrollment.className = target.className;
    enrollment.departmentName = target.departmentName;
    enrollment.promotion = null;
    await enrollment.save({ session });
    student.set({ levelId: target.levelId, armId: target.armId, department: target.departmentName, class: target.className });
    student.__v += 1;
    await student.save({ session });
    await AuditLog.create([{ admin: req.admin!, action: `student ${req.body.operation} placement`, targetType: "student", targetId: studentId, details: { reason, from: previous, to: target, before:previous, after:target } }], { session });
  });
  res.json({ status: "success" });
};
