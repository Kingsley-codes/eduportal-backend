import type { RequestHandler } from "express";
import mongoose from "mongoose";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import AuditLog from "../models/audit.log.model.js";
import { ClassLevel, Department } from "../models/academics.model.js";
import { writeAcademicContext } from "../services/academics.service.js";
import { EmailJob, StatusHistory } from "../models/platform.model.js";
import { accountIdFields, exposeAccountId } from "../helpers/accountId.js";
import { check, email, fields, text } from "../helpers/platform.js";
import { modelFor, queueAccountLink } from "../services/accounts.service.js";
import {
  escapeRegex,
  checkUniqueEmail,
  familyIdentity,
  familyPhone,
  recordId,
  reserveGuardianSlot,
  studentAccountFilter,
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
  fields(body.contact, ["name", "phone", "address", "relationship", "email"]);
  const contact = body.contact as Record<string, unknown>;
  return {
    address: text(body.address, "Student address", 300),
    ...(body.phone ? { phone: familyPhone(body.phone, "Student phone") } : {}),
    dateOfBirth,
    contact: {
      name: text(contact.name, "Guardian name"),
      phone: familyPhone(contact.phone, "Guardian phone"),
      address: text(contact.address, "Guardian address", 300),
      relationship: text(contact.relationship, "Guardian relationship"),
      ...(contact.email ? { email: email(contact.email) } : {}),
    },
  };
}

export function listFamilyAccounts(category: Category): RequestHandler {
  return async (req, res) => {
    const page = Number(req.query.page || 1);
    check(
      Number.isSafeInteger(page) && page >= 1 && page <= 100000,
      "Invalid page",
    );
    const filter: Record<string, unknown> =
      category === "student" ? { ...studentAccountFilter } : {};
    if (req.query.status) {
      check(
        ["active", "pending", "suspended", "expelled"].includes(
          String(req.query.status),
        ),
        "Invalid status",
      );
      filter.status = String(req.query.status);
    }
    if (category === "parent" && req.query.pending === "true") {
      filter["pendingChildren.0"] = { $exists: true };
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
        .skip((page - 1) * 20)
        .limit(20)
        .lean(),
      Model.countDocuments(filter),
    ]);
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
                }
              : {}),
            ...(category === "parent"
              ? { pendingCount: pendingChildren?.length ?? 0 }
              : {}),
          };
        }),
        total,
        page,
        pageSize: 20,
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
            "class",
            "department",
            "address",
            "phone",
            "dateOfBirth",
            "contact",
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
          const department =
            departmentName &&
            (await Department.findOne({
              key: departmentName.toLowerCase(),
              active: true,
              levelIds: classLevel._id,
            })
              .session(session)
              .lean());
          check(
            !departmentName || (classLevel.usesDepartments && department),
            "Choose an active department for this class level",
            409,
          );
          invitedPlacement = {
            class: classLevel.name,
            levelId: classLevel._id,
            ...(department ? { department: department.name } : {}),
          };
          check(
            !(await Student.exists({
              email: person.email,
              "admission.status": "pending",
            }).session(session)),
            "Review the pending admission application for this email first",
            409,
          );
        }
        const children = [];
        for (const childId of childIds) {
          children.push(await reserveGuardianSlot(childId, session, true));
        }
        const Model = modelFor(category);
        const rejected =
          category === "student"
            ? await Model.findOne({
                email: person.email,
                status: "pending",
                class: { $exists: false },
                "admission.status": "rejected",
              }).session(session)
            : null;
        const account = rejected ?? new Model(person);
        account.set({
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
        ? "class department dateOfBirth address contact studentID"
        : "children pendingChildren";
    const account = await modelFor(category)
      .findOne({
        _id: id,
        ...(category === "student" ? studentAccountFilter : {}),
      })
      .select(`${accountSummary} ${accountIdFields[category]} phone ${extras}`)
      .lean();
    check(account, "Account not found", 404);
    const { children, pendingChildren, studentID, ...details } =
      account as typeof account & {
        children?: mongoose.Types.ObjectId[];
        pendingChildren?: mongoose.Types.ObjectId[];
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
            _id: { $in: [...(children ?? []), ...(pendingChildren ?? [])] },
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
    res.json({
      status: "success",
      data: {
        account: {
          ...exposeAccountId(details, category),
          ...(category === "student"
            ? { StudentID: details.StudentID ?? studentID ?? details.customId }
            : {}),
        },
        history,
        delivery,
        children: students.map((student) => ({
          ...student,
          StudentID: student.StudentID ?? student.studentID,
          pending: pendingIds.has(String(student._id)),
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
    if (decision === "approve") {
      check(
        parent.status === "active",
        "The parent account must be active",
        409,
      );
      await reserveGuardianSlot(studentId, session);
    }
    await Parent.updateOne(
      { _id: parent._id },
      {
        $pull: { pendingChildren: studentId },
        ...(decision === "approve"
          ? { $addToSet: { children: studentId } }
          : {}),
        $inc: { __v: 1 },
      },
      { session },
    );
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
          details: { studentId },
        },
      ],
      { session },
    );
  });
  res.json({ status: "success" });
};
