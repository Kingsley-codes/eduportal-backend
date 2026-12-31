import mongoose from "mongoose";
import type { RequestHandler } from "express";
import {
  AcademicSession,
  ClassArm,
  ClassLevel,
  Department,
  Enrollment,
} from "../models/academics.model.js";
import { FeeAssessment, FeeLedgerEntry, FeeStructure } from "../models/fees.model.js";
import Student from "../models/student.model.js";
import Parent from "../models/parent.model.js";
import {
  assessTermFees,
  feeLookup,
} from "../services/fee-assessments.service.js";
import { check, fields, text } from "../helpers/platform.js";
import { recordId } from "../services/family.service.js";
import {
  audit,
  requireVersion,
  resolveTerm,
  schoolDate,
  writeAcademicContext,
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
    fields(value, ["name", "description", "amountKobo", "optional"]);
    const line = value as Record<string, unknown>;
    const amount = line.amountKobo;
    check(
      typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0,
      "Fee amounts must be whole kobo and cannot be negative",
    );
    check(line.optional === undefined || typeof line.optional === "boolean", "Choose whether each fee item is optional");
    return {
      name: text(line.name, "Fee item"),
      description: line.description
        ? text(line.description, "Description", 300)
        : "",
      amountKobo: amount,
      optional: line.optional === true,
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

async function editableFeeTerm(
  scope: ReturnType<typeof feeScope>,
  session: mongoose.ClientSession,
) {
  const { academicSession, term } = await resolveTerm(
    scope.sessionId,
    scope.termId,
    session,
  );
  // Serialize fee publication with term activation and student placement.
  const school = await writeAcademicContext(session);
  const currentSession = school.activeSessionId?.equals(academicSession._id);
  const activeTerm = Boolean(
    currentSession && school.activeTermId?.equals(term._id),
  );
  const activeIndex = currentSession
    ? academicSession.terms.findIndex(({ _id }) =>
        _id.equals(school.activeTermId),
      )
    : -1;
  const termIndex = academicSession.terms.findIndex(({ _id }) =>
    _id.equals(term._id),
  );
  check(
    academicSession.status !== "closed" &&
      (activeTerm ||
        (termIndex > activeIndex &&
          term.end >= schoolDate(school.timezone ?? "Africa/Lagos"))),
    "Fees can only be prepared for an upcoming term or added for missing classes in the active term",
    409,
  );
  // Contend with concurrent term edits or activation using the same session record.
  await AcademicSession.updateOne(
    { _id: academicSession._id },
    { $inc: { feeRevision: 1 } },
    { session, timestamps: false },
  );
  return activeTerm;
}

async function requireUncoveredScope(
  scope: ReturnType<typeof feeScope>,
  session: mongoose.ClientSession,
) {
  const arms = await ClassArm.find({ levelId: scope.levelId, active: true })
    .select("departmentId")
    .session(session)
    .lean();
  const approved = await FeeStructure.find({
    sessionId: scope.sessionId,
    termId: scope.termId,
    levelId: scope.levelId,
    status: "approved",
  })
    .select("levelId armId departmentId")
    .session(session)
    .lean();
  const findFee = feeLookup(approved);
  const placements = arms.length
    ? arms.map((arm) => ({
        levelId: scope.levelId,
        armId: arm._id,
        departmentId: arm.departmentId ?? null,
      }))
    : [{ levelId: scope.levelId, armId: null, departmentId: null }];
  check(
    placements.some(
      (placement) =>
        (!scope.armId || scope.armId.equals(placement.armId)) &&
        (!scope.departmentId ||
          scope.departmentId.equals(placement.departmentId)) &&
        !findFee(placement),
    ),
    "The selected scope has no classes missing an approved fee structure",
    409,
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
    "levelIds",
    "armId",
    "departmentId",
    "items",
    "version",
    "replaces",
  ]);
  const id = req.params.id ? recordId(req.params.id) : null;
  const replaces = req.body.replaces ? recordId(req.body.replaces) : undefined;
  const batch = Object.hasOwn(req.body, "levelIds");
  let scopes: ReturnType<typeof feeScope>[];
  if (batch) {
    check(
      !id &&
        !replaces &&
        !Object.hasOwn(req.body, "levelId") &&
        !req.body.armId &&
        !req.body.departmentId,
      "Multiple levels can only be selected when creating level-wide fee structures",
    );
    const selected: unknown = req.body.levelIds;
    check(
      Array.isArray(selected) && selected.length > 0,
      "Select at least one class level",
    );
    const levelIds = selected.map(recordId);
    check(
      new Set(levelIds.map(String)).size === levelIds.length,
      "Select each class level only once",
    );
    scopes = levelIds.map((levelId) => feeScope({ ...req.body, levelId }));
  } else {
    scopes = [feeScope(req.body)];
  }
  const [firstScope] = scopes;
  check(firstScope, "Select at least one class level");
  const lines = feeItems(req.body.items);
  const result = await mongoose.connection.transaction(async (session) => {
    const before =
      id && (await FeeStructure.findById(id).session(session).lean());
    check(!id || before, "Fee structure not found", 404);
    if (before) {
      requireVersion(req.body.version, before.version);
      // Development: allow an approved fee structure to be edited in place.
      // check(
      //   before.status === "draft" || before.status === "rejected",
      //   "Only draft or rejected fees can be edited",
      //   409,
      // );
      check(
        String(before.replaces ?? "") === String(replaces ?? ""),
        "A revision's source cannot be changed",
      );
      if (String(before.termId) !== String(firstScope.termId))
        await editableFeeTerm(feeScope(before), session);
    }
      await editableFeeTerm(firstScope, session);
    const saved = [];
    for (const scope of scopes) {
      const label = await scopeLabel(scope, session);
      // Development: allow changes to approved fees in the active term.
      // if (activeTerm) {
      //   check(
      //     !replaces,
      //     "Approved fees in the active term cannot be revised",
      //     409,
      //   );
      //   await requireUncoveredScope(scope, session);
      // }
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
        status: before?.status === "approved" ? "approved" : "draft",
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
      saved.push(after);
    }
    return batch ? saved : saved[0];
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
      const activeTerm = await editableFeeTerm(scope, session);
      if (decision !== "reject") {
        await scopeLabel(scope, session);
        if (activeTerm) {
          check(
            !before.replaces,
            "Approved fees in the active term cannot be revised",
            409,
          );
          await requireUncoveredScope(scope, session);
        }
      }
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
      if (activeTerm && decision === "approve")
        await assessTermFees(scope.sessionId, scope.termId, session, {
          fillMissingFor: id,
        });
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
  const pageSize = Number(req.query.pageSize ?? 20);
  check(
    Number.isSafeInteger(page) && page > 0 && page <= 100000 &&
      [10, 20, 50, 100].includes(pageSize),
    "Invalid pagination settings",
  );
  const className = typeof req.query.className === "string" ? req.query.className : "";
  check(className.length <= 100, "Invalid class filter");
  const filter = {
    ...(req.query.sessionId
      ? { sessionId: recordId(req.query.sessionId) }
      : {}),
    ...(req.query.termId ? { termId: recordId(req.query.termId) } : {}),
    ...(req.query.studentId
      ? { studentId: recordId(req.query.studentId) }
      : {}),
    ...(className ? { className } : {}),
  };
  const [items, total, classLevels, classArms] = await Promise.all([
    FeeAssessment.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    FeeAssessment.countDocuments(filter),
    ClassLevel.find({ active: true }).select("_id name").sort({ name: 1 }).lean(),
    ClassArm.find({ active: true }).select("levelId name").sort({ name: 1 }).lean(),
  ]);
  const classNames = classLevels.flatMap((level) => {
    const arms = classArms.filter((arm) => String(arm.levelId) === String(level._id));
    return arms.length ? arms.map((arm) => `${level.name} ${arm.name}`) : [level.name];
  }).sort((a, b) => a.localeCompare(b));
  const students = await Student.find({
    _id: { $in: items.map((item) => item.studentId) },
  })
    .select("firstName lastName email StudentID studentID")
    .lean();
  const byStudent = new Map(students.map((item) => [String(item._id), item]));
  const enrollments = await Enrollment.find({ _id: { $in: items.map(({ enrollmentId }) => enrollmentId) } }).lean();
  const [levels, arms, departments] = await Promise.all([
    ClassLevel.find({ _id: { $in: enrollments.map(({ levelId }) => levelId) } }).select("name").lean(),
    ClassArm.find({ _id: { $in: enrollments.map(({ armId }) => armId) } }).select("name").lean(),
    Department.find({ _id: { $in: enrollments.map(({ departmentId }) => departmentId).filter(Boolean) } }).select("name").lean(),
  ]);
  const enrollmentById = new Map(enrollments.map((item) => [String(item._id), item]));
  const levelNames = new Map(levels.map((item) => [String(item._id), item.name]));
  const armNames = new Map(arms.map((item) => [String(item._id), item.name]));
  const departmentNames = new Map(departments.map((item) => [String(item._id), item.name]));
  const ledger = await FeeLedgerEntry.find({ assessmentId: { $in: items.map(({ _id }) => _id) } }).lean();
  const byAssessment = new Map<string, typeof ledger>();
  for (const item of ledger) {
    const key = String(item.assessmentId);
    byAssessment.set(key, [...(byAssessment.get(key) ?? []), item]);
  }
  res.json({
    status: "success",
    data: {
      items: items.map((item) => ({
        ...item,
        classLevelName: levelNames.get(String(enrollmentById.get(String(item.enrollmentId))?.levelId)) ?? item.className,
        classDetailName: [
          enrollmentById.get(String(item.enrollmentId))?.armId && armNames.get(String(enrollmentById.get(String(item.enrollmentId))?.armId)),
          enrollmentById.get(String(item.enrollmentId))?.departmentId && departmentNames.get(String(enrollmentById.get(String(item.enrollmentId))?.departmentId)),
        ].filter(Boolean).join(" · "),
        paidKobo: Math.max(0, (byAssessment.get(String(item._id)) ?? []).reduce((sum, entry) => sum + (entry.status !== "successful" ? 0 : ["refund", "reversal"].includes(entry.kind) ? -entry.amountKobo : entry.amountKobo), 0)),
        balanceKobo: Math.max(0, item.totalKobo - Math.max(0, (byAssessment.get(String(item._id)) ?? []).reduce((sum, entry) => sum + (entry.status !== "successful" ? 0 : ["refund", "reversal"].includes(entry.kind) ? -entry.amountKobo : entry.amountKobo), 0))),
        payments: byAssessment.get(String(item._id)) ?? [],
        student: byStudent.get(String(item.studentId)),
      })),
      total,
      page,
      pageSize,
      classes: classNames,
    },
  });
};

export const searchFeeStudents: RequestHandler = async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  check(query.length >= 1 && query.length <= 40, "Enter a student ID");
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const items = await Student.find({
    status: { $in: ["active", "suspended"] },
    $or: [
      { StudentID: { $regex: escaped, $options: "i" } },
      { studentID: { $regex: escaped, $options: "i" } },
    ],
  })
    .select("firstName lastName StudentID studentID")
    .sort({ StudentID: 1, studentID: 1 })
    .limit(10)
    .lean();
  const parents = await Parent.find({ status: "active", children: { $in: items.map(({ _id }) => _id) } })
    .select("firstName lastName parentID children")
    .lean();
  const parentsByStudent = new Map<string, typeof parents>();
  for (const parent of parents) for (const child of parent.children) {
    parentsByStudent.set(String(child), [...(parentsByStudent.get(String(child)) ?? []), parent]);
  }
  res.json({
    status: "success",
    data: items.map((student) => ({
      _id: student._id,
      name: `${student.firstName} ${student.lastName}`,
      studentId: student.StudentID ?? student.studentID ?? "",
      parents: (parentsByStudent.get(String(student._id)) ?? []).map((parent) => ({
        id: parent._id,
        name: `${parent.firstName} ${parent.lastName}`,
        parentId: parent.parentID,
      })),
    })),
  });
};
