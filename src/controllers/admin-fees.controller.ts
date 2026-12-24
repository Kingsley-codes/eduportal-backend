import mongoose from "mongoose";
import type { RequestHandler } from "express";
import {
  AcademicSession,
  ClassArm,
  ClassLevel,
  Department,
} from "../models/academics.model.js";
import { FeeAssessment, FeeStructure } from "../models/fees.model.js";
import { School } from "../models/platform.model.js";
import Student from "../models/student.model.js";
import { check, fields, text } from "../helpers/platform.js";
import { recordId } from "../services/family.service.js";
import {
  audit,
  requireVersion,
  resolveTerm,
  schoolDate,
} from "../services/academics.service.js";

function feeScope(body: Record<string, unknown>) {
  return {
    sessionId: recordId(body.sessionId),
    termId: recordId(body.termId),
    levelId: recordId(body.levelId),
    armId: body.armId ? recordId(body.armId) : null,
    departmentId: body.departmentId ? recordId(body.departmentId) : null,
  };
}

function feeItems(input: unknown) {
  check(
    Array.isArray(input) && input.length >= 1 && input.length <= 50,
    "Enter 1 to 50 fee items",
  );
  const items = input.map((value: unknown) => {
    fields(value, ["name", "description", "amountKobo"]);
    const line = value as Record<string, unknown>;
    const amount = line.amountKobo;
    check(
      typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0,
      "Fee amounts must be whole kobo and cannot be negative",
    );
    return {
      name: text(line.name, "Fee item"),
      description: line.description
        ? text(line.description, "Description", 300)
        : "",
      amountKobo: amount,
    };
  });
  check(
    new Set(items.map(({ name }) => name.toLowerCase())).size === items.length,
    "Fee item names must be unique",
  );
  const totalKobo = items.reduce((sum, item) => sum + item.amountKobo, 0);
  check(
    Number.isSafeInteger(totalKobo),
    "The total exceeds the supported amount",
  );
  return { items, totalKobo };
}

async function futureFeeTerm(
  scope: ReturnType<typeof feeScope>,
  session: mongoose.ClientSession,
) {
  const { academicSession, term } = await resolveTerm(
    scope.sessionId,
    scope.termId,
    session,
  );
  const school = await School.findById("school").session(session).lean();
  check(school, "Provision the school first", 409);
  check(
    academicSession.status !== "closed" &&
      !school.activeTermId?.equals(term._id) &&
      term.start > schoolDate(school.timezone ?? "Africa/Lagos"),
    "Fees can only be changed before the term starts",
    409,
  );
  // Contend with concurrent term edits or activation using the same session record.
  await AcademicSession.updateOne(
    { _id: academicSession._id },
    { $inc: { feeRevision: 1 } },
    { session, timestamps: false },
  );
}

async function scopeLabel(
  scope: ReturnType<typeof feeScope>,
  session: mongoose.ClientSession,
) {
  const touch = { $inc: { revision: 1 } };
  const options = { session, timestamps: false };
  const level = await ClassLevel.findOneAndUpdate(
    { _id: scope.levelId, active: true },
    touch,
    options,
  ).lean();
  const arm =
    scope.armId &&
    (await ClassArm.findOneAndUpdate(
      { _id: scope.armId, levelId: scope.levelId, active: true },
      touch,
      options,
    ).lean());
  const department =
    scope.departmentId &&
    (await Department.findOneAndUpdate(
      { _id: scope.departmentId, levelIds: scope.levelId, active: true },
      touch,
      options,
    ).lean());
  check(
    level &&
      (!scope.armId || arm) &&
      (!scope.departmentId ||
        (level.usesDepartments &&
          department &&
          (!arm || arm.departmentId?.equals(department._id)))),
    "Select an active fee scope in the chosen class level",
    409,
  );
  return [level.name, arm && arm.name, department && department.name]
    .filter(Boolean)
    .join(" / ");
}

function sameScope(
  a: ReturnType<typeof feeScope>,
  b: ReturnType<typeof feeScope>,
) {
  return ["sessionId", "termId", "levelId", "armId", "departmentId"].every(
    (key) => {
      const field = key as keyof typeof a;
      return String(a[field] ?? "") === String(b[field] ?? "");
    },
  );
}

export const listFees: RequestHandler = async (req, res) => {
  const page = Number(req.query.page ?? 1);
  check(
    Number.isSafeInteger(page) && page > 0 && page <= 100000,
    "Invalid page",
  );
  const status = (
    ["draft", "submitted", "approved", "rejected", "superseded"] as const
  ).find((value) => value === req.query.status);
  check(!req.query.status || status, "Unknown fee status");
  const filter = {
    ...(req.query.termId ? { termId: recordId(req.query.termId) } : {}),
    ...(req.query.sessionId
      ? { sessionId: recordId(req.query.sessionId) }
      : {}),
    ...(status ? { status } : {}),
  };
  const [items, total] = await Promise.all([
    FeeStructure.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((page - 1) * 25)
      .limit(25)
      .lean(),
    FeeStructure.countDocuments(filter),
  ]);
  res.json({ status: "success", data: { items, total, page, pageSize: 25 } });
};

export const saveFee: RequestHandler = async (req, res) => {
  fields(req.body, [
    "sessionId",
    "termId",
    "levelId",
    "armId",
    "departmentId",
    "items",
    "version",
    "replaces",
  ]);
  const scope = feeScope(req.body);
  const lines = feeItems(req.body.items);
  const id = req.params.id ? recordId(req.params.id) : null;
  const replaces = req.body.replaces ? recordId(req.body.replaces) : undefined;
  const result = await mongoose.connection.transaction(async (session) => {
    const before =
      id && (await FeeStructure.findById(id).session(session).lean());
    check(!id || before, "Fee structure not found", 404);
    if (before) {
      requireVersion(req.body.version, before.version);
      check(
        before.status === "draft" || before.status === "rejected",
        "Only draft or rejected fees can be edited",
        409,
      );
      check(
        String(before.replaces ?? "") === String(replaces ?? ""),
        "A revision's source cannot be changed",
      );
      if (String(before.termId) !== String(scope.termId))
        await futureFeeTerm(feeScope(before), session);
    }
    await futureFeeTerm(scope, session);
    const label = await scopeLabel(scope, session);
    if (replaces) {
      const original = await FeeStructure.findOne({
        _id: replaces,
        status: "approved",
      })
        .session(session)
        .lean();
      check(
        original && sameScope(feeScope(original), scope),
        "The revision must match the currently approved fee scope",
        409,
      );
    }
    const changes = {
      ...scope,
      ...lines,
      scopeLabel: label,
      status: "draft",
      ...(replaces ? { replaces } : {}),
    };
    const after = before
      ? await FeeStructure.findByIdAndUpdate(
          before._id,
          {
            $set: changes,
            $unset: { reason: 1, reviewerId: 1, reviewedAt: 1 },
            $inc: { version: 1 },
          },
          { session, returnDocument: "after", runValidators: true },
        ).lean()
      : (
          await new FeeStructure({ ...changes, authorId: req.admin! }).save({
            session,
          })
        ).toObject();
    check(after, "Unable to save fee structure", 500);
    await audit(
      session,
      req.admin!,
      before ? "fee draft updated" : "fee draft created",
      "fee structure",
      after._id,
      { before, after },
    );
    return after;
  });
  res.status(id ? 200 : 201).json({ status: "success", data: result });
};

export function changeFeeStatus(
  decision: "submit" | "approve" | "reject",
): RequestHandler {
  return async (req, res) => {
    fields(
      req.body,
      decision === "reject" ? ["version", "reason"] : ["version"],
    );
    const id = recordId(req.params.id);
    const reason =
      decision === "reject"
        ? text(req.body.reason, "Rejection reason", 500)
        : undefined;
    const data = await mongoose.connection.transaction(async (session) => {
      const before = await FeeStructure.findById(id).session(session).lean();
      check(before, "Fee structure not found", 404);
      requireVersion(req.body.version, before.version);
      check(
        before.status === (decision === "submit" ? "draft" : "submitted"),
        decision === "submit"
          ? "Only drafts can be submitted"
          : "Only submitted fee structures can be reviewed",
        409,
      );
      const scope = feeScope(before);
      await futureFeeTerm(scope, session);
      if (decision !== "reject") await scopeLabel(scope, session);
      if (decision === "approve") {
        const original = await FeeStructure.findOne({
          ...scope,
          status: "approved",
        })
          .session(session)
          .lean();
        check(
          String(original?._id ?? "") === String(before.replaces ?? ""),
          "There is already an approved structure for this scope. Start a revision from the approved structure.",
          409,
        );
        if (original) {
          await FeeStructure.updateOne(
            { _id: original._id },
            { $set: { status: "superseded" }, $inc: { version: 1 } },
            { session },
          );
        }
      }
      const after = await FeeStructure.findByIdAndUpdate(
        id,
        {
          $set: {
            status: {
              submit: "submitted",
              approve: "approved",
              reject: "rejected",
            }[decision],
            ...(decision !== "submit"
              ? { reviewerId: req.admin, reviewedAt: new Date() }
              : {}),
            ...(reason ? { reason } : {}),
          },
          $inc: { version: 1 },
        },
        { session, returnDocument: "after", runValidators: true },
      ).lean();
      await audit(
        session,
        req.admin!,
        `fee structure ${decision === "submit" ? "submitted" : decision === "approve" ? "approved" : "rejected"}`,
        "fee structure",
        id,
        { before, after },
      );
      return after;
    });
    res.json({ status: "success", data });
  };
}

export const listFeeAssessments: RequestHandler = async (req, res) => {
  const page = Number(req.query.page ?? 1);
  check(
    Number.isSafeInteger(page) && page > 0 && page <= 100000,
    "Invalid page",
  );
  const filter = {
    ...(req.query.sessionId
      ? { sessionId: recordId(req.query.sessionId) }
      : {}),
    ...(req.query.termId ? { termId: recordId(req.query.termId) } : {}),
    ...(req.query.studentId
      ? { studentId: recordId(req.query.studentId) }
      : {}),
  };
  const [items, total] = await Promise.all([
    FeeAssessment.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * 25)
      .limit(25)
      .lean(),
    FeeAssessment.countDocuments(filter),
  ]);
  const students = await Student.find({
    _id: { $in: items.map((item) => item.studentId) },
  })
    .select("firstName lastName email StudentID studentID")
    .lean();
  const byStudent = new Map(students.map((item) => [String(item._id), item]));
  res.json({
    status: "success",
    data: {
      items: items.map((item) => ({
        ...item,
        student: byStudent.get(String(item.studentId)),
      })),
      total,
      page,
      pageSize: 25,
    },
  });
};
