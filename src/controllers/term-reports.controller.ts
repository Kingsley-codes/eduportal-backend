import type { RequestHandler } from "express";
import mongoose, { type ClientSession, type Types } from "mongoose";
import { check, fields, hashToken, text } from "../helpers/platform.js";
import {
  ClassArm,
  ClassLevel,
  Department,
  Enrollment,
} from "../models/academics.model.js";
import { TermReport } from "../models/coursework.model.js";
import {
  AttendanceRegister,
  ClassOfferings,
} from "../models/teaching.model.js";
import {
  audit,
  placementInput,
  requireVersion,
  resolveTerm,
  validatePlacement,
  writeAcademicContext,
} from "../services/academics.service.js";
import { courseworkView } from "../services/coursework.service.js";
import { recordId } from "../services/family.service.js";
import {
  classRoster,
  teacherAudit,
  teachingContext,
  teachingRoster,
  type RosterContext,
} from "../services/teaching.service.js";

export async function reportSources(
  context: RosterContext,
  enrollmentId: Types.ObjectId,
  session?: ClientSession,
) {
  const roster = await teachingRoster(context, session);
  const student = roster.find((item) => item.enrollmentId.equals(enrollmentId));
  check(
    student?.subjectIds.length,
    "The student needs eligible subject offerings before submitting a report",
    409,
  );
  const enrollment = await Enrollment.findById(enrollmentId)
    .session(session ?? null)
    .lean();
  check(enrollment, "Enrollment unavailable", 404);
  const offerings = await ClassOfferings.findOne(context.scope)
    .session(session ?? null)
    .lean();
  const books = await courseworkView(context, session);
  const subjects = student.subjectIds.map((id) => {
    const book = books.find((item) => item.subjectId.equals(id));
    const marks = book?.students.find((item) =>
      item.enrollmentId.equals(enrollmentId),
    );
    check(
      book &&
        marks &&
        marks.total !== null &&
        marks.grade &&
        book.components.every(({ published }) => published),
      "All enrolled subjects need complete published scores and a grading scale",
      409,
    );
    return {
      subjectId: id,
      name:
        offerings?.subjects.find(({ subjectId }) => subjectId.equals(id))
          ?.name ?? "Subject",
      total: marks.total,
      grade: marks.grade,
      average: book.average,
      position:
        1 +
        book.students.filter(
          ({ total }) => total !== null && total > marks.total!,
        ).length,
      version: book.version,
      gradingVersion: book.gradingVersion,
      components: book.components.map((item) => ({
        label: item.label,
        maxUnits: item.maxUnits,
        units: marks.scores.find(({ componentId }) =>
          componentId.equals(item._id),
        )!.units,
      })),
    };
  });
  const registers = await AttendanceRegister.find({
    ...context.scope,
    "entries.enrollmentId": enrollmentId,
    subjectId: { $in: [null, ...student.subjectIds] },
  })
    .sort({ date: 1 })
    .session(session ?? null)
    .lean();
  const attendance = [null, ...student.subjectIds].map((id) => {
    const days = registers.filter(
      ({ subjectId }) => String(subjectId ?? "") === String(id ?? ""),
    );
    const present = days.filter(({ entries }) =>
      entries.some(
        (entry) => entry.enrollmentId.equals(enrollmentId) && entry.present,
      ),
    ).length;
    return { subjectId: id, present, absent: days.length - present };
  });
  const average = subjects.reduce((sum, item) => sum + item.total, 0) / subjects.length;
  const position = 1 + roster.filter((peer) => {
    const totals = peer.subjectIds.map((id) => books.find((book) => book.subjectId.equals(id))
      ?.students.find((row) => row.enrollmentId.equals(peer.enrollmentId))?.total);
    return totals.length > 0 && totals.every((total) => typeof total === "number") &&
      totals.reduce<number>((sum, total) => sum + (total ?? 0), 0) / totals.length > average;
  }).length;
  return {
    name: student.name,
    admissionNumber: student.admissionNumber,
    className: enrollment.className,
    department: enrollment.departmentName,
    subjects,
    attendance,
    promotion: enrollment.promotion?.decision ?? null,
    average,
    position,
  };
}

export const readTeacherReports: RequestHandler = async (req, res) => {
  const context = await teachingContext(req, undefined, true);
  const roster = await classRoster(context);
  const items = await TermReport.find({
    ...context.scope,
    enrollmentId: { $in: roster.map(({ enrollmentId }) => enrollmentId) },
  }).lean();
  res.json({ status: "success", data: items });
};

export const previewTeacherReport: RequestHandler = async (req, res) => {
  const context = await teachingContext(req, undefined, true);
  const data = await reportSources(context, recordId(req.params.enrollmentId));
  res.json({ status: "success", data });
};

export const saveTeacherReport: RequestHandler = async (req, res) => {
  fields(req.body, ["version", "comment", "submit"]);
  const enrollmentId = recordId(req.params.enrollmentId);
  const comment = text(req.body.comment, "Class teacher comment", 2000);
  const submit: unknown = req.body.submit;
  check(typeof submit === "boolean", "Choose save draft or submit");
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session, true);
    const student = (await classRoster(context, session)).find((row) =>
      row.enrollmentId.equals(enrollmentId),
    );
    check(student, "Student unavailable in this class", 404);
    const filter = { ...context.scope, enrollmentId };
    const before = await TermReport.findOne(filter).session(session).lean();
    requireVersion(req.body.version, before?.version ?? 0);
    check(
      !before || before.status === "draft" || before.status === "returned",
      "This report is locked for review",
      409,
    );
    const snapshot = submit
      ? await reportSources(context, enrollmentId, session)
      : undefined;
    const after = await TermReport.findOneAndUpdate(
      filter,
      {
        $set: {
          studentId: student.studentId,
          comment,
          status: submit ? "submitted" : (before?.status ?? "draft"),
          version: (before?.version ?? 0) + 1,
          ...(snapshot
            ? { snapshot, sourceHash: hashToken(JSON.stringify(snapshot)) }
            : {}),
        },
      },
      { upsert: true, returnDocument: "after", session, runValidators: true },
    ).lean();
    await teacherAudit(
      session,
      req.teacher!,
      submit ? "term report submitted" : "term report draft saved",
      "term report",
      after._id,
      { before, after },
    );
  });
  res.json({ status: "success" });
};

export const listReviewReports: RequestHandler = async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  check(
    Number.isSafeInteger(page) && page > 0 && page <= 10000 && [10, 20, 50, 100].includes(pageSize),
    "Invalid page",
  );
  const filter = {
    status: { $in: ["submitted", "returned", "approved", "published"] },
  } as const;
  const [items, total] = await Promise.all([
    TermReport.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    TermReport.countDocuments(filter),
  ]);
  res.json({ status: "success", data: { items, total, page, pageSize } });
};

export const reviewTermReport: RequestHandler = async (req, res) => {
  fields(req.body, ["version", "decision", "reason"]);
  const id = recordId(req.params.id);
  const decision: unknown = req.body.decision;
  check(
    decision === "return" || decision === "approve" || decision === "publish",
    "Choose return, approve or publish",
  );
  const reviewNote =
    decision === "return" ? text(req.body.reason, "Return reason", 1000) : "";
  await mongoose.connection.transaction((session) => reviewOne(session, req.admin!, id, req.body.version, decision, reviewNote));
  res.json({ status: "success" });
};

export const approveReports: RequestHandler = async (req, res) => {
  fields(req.body, ["reports"]);
  const rows: unknown = req.body.reports;
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= 200, "Select 1 to 200 submitted reports");
  await mongoose.connection.transaction(async (session) => {
    for (const row of rows) {
      check(row && typeof row === "object", "Invalid report selection");
      await reviewOne(session, req.admin!, recordId(row.id), row.version, "approve", "");
    }
  });
  res.json({ status: "success", data: { updated: rows.length } });
};

async function reviewOne(session: ClientSession, actor: Types.ObjectId, id: Types.ObjectId, version: unknown, decision: "approve" | "publish" | "return", reviewNote: string) {
    const school = await writeAcademicContext(session);
    const before = await TermReport.findById(id).session(session).lean();
    check(before, "Report unavailable", 404);
    requireVersion(version, before.version);
    check(
      school.activeSessionId?.equals(before.sessionId) &&
        school.activeTermId?.equals(before.termId),
      "Only reports in the active term can be reviewed",
      409,
    );
    check(
      decision === "publish"
        ? before.status === "approved"
        : before.status === "submitted" ||
            (decision === "return" && before.status === "approved"),
      "This report is unavailable for this action",
      409,
    );
    if (decision !== "return") {
      const { sessionId, termId, armId } = before;
      const { academicSession, term } = await resolveTerm(
        sessionId,
        termId,
        session,
      );
      const context = {
        scope: { sessionId, termId, armId },
        subjectId: null,
        termIds: academicSession.terms
          .filter(({ start }) => start <= term.start)
          .map(({ _id }) => _id),
      };
      const current = await reportSources(
        context,
        before.enrollmentId,
        session,
      );
      check(
        hashToken(JSON.stringify(before.snapshot && "position" in before.snapshot ? current : Object.fromEntries(Object.entries(current).filter(([key]) => key !== "position")))) === before.sourceHash,
        "The source records changed. Return this report for resubmission.",
        409,
      );
    }
    const status =
      decision === "return"
        ? "returned"
        : decision === "approve"
          ? "approved"
          : "published";
    await TermReport.updateOne(
      { _id: id },
      { $set: { status, reviewNote }, $inc: { version: 1 } },
      { session },
    );
    await audit(
      session,
      actor,
      `term report ${status}`,
      "term report",
      id,
      { before: before.status, after: status, reviewNote },
    );
}
export const readPromotionOptions: RequestHandler = async (req, res) => {
  const context = await teachingContext(req, undefined, true);
  const roster = await classRoster(context);
  const [levels, arms, departments, enrollments] = await Promise.all([
    ClassLevel.find({ active: true })
      .select("name active usesDepartments")
      .lean(),
    ClassArm.find({ active: true })
      .select("name active levelId departmentId")
      .lean(),
    Department.find({ active: true }).select("name active levelIds").lean(),
    Enrollment.find({
      _id: { $in: roster.map(({ enrollmentId }) => enrollmentId) },
    })
      .select("promotion levelId armId departmentId")
      .lean(),
  ]);
  res.json({
    status: "success",
    data: {
      finalTerm: context.finalTerm,
      levels,
      arms,
      departments,
      enrollments,
    },
  });
};

export const saveTeacherPromotion: RequestHandler = async (req, res) => {
  fields(req.body, ["levelId", "armId", "departmentId", "decision", "reason"]);
  const enrollmentId = recordId(req.params.enrollmentId);
  const placement = placementInput(req.body);
  const decision: unknown = req.body.decision;
  check(
    decision === "promote" || decision === "repeat",
    "Choose promote or repeat",
  );
  const reason = text(req.body.reason, "Reason", 500);
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session, true);
    check(
      context.finalTerm,
      "Class teachers can record promotion only in the final term",
      409,
    );
    const roster = await classRoster(context, session);
    check(
      roster.some((item) => item.enrollmentId.equals(enrollmentId)),
      "Student unavailable in this class",
      404,
    );
    const enrollment = await Enrollment.findById(enrollmentId)
      .session(session)
      .lean();
    check(enrollment, "Enrollment unavailable", 404);
    check(
      !(await TermReport.exists({
        ...context.scope,
        enrollmentId,
        status: "published",
      }).session(session)),
      "A published report locks this decision. Contact Records for an override.",
      409,
    );
    const { levelId, armId, departmentId } = await validatePlacement(
      placement,
      session,
    );
    check(
      enrollment.levelId.equals(levelId) === (decision === "repeat"),
      decision === "repeat"
        ? "Repeating students must stay in the same level"
        : "Choose a different level for promotion",
    );
    const promotion = {
      levelId,
      armId,
      departmentId,
      reason,
      decision,
      actorId: req.teacher!,
    };
    await Enrollment.updateOne(
      { _id: enrollmentId },
      { promotion },
      { session },
    );
    await teacherAudit(
      session,
      req.teacher!,
      "student progression recorded",
      "enrollment",
      enrollmentId,
      { before: enrollment.promotion, after: promotion },
    );
  });
  res.json({ status: "success" });
};
