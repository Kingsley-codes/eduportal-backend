import type { Request } from "express";
import type { ClientSession, Types } from "mongoose";
import { check } from "../helpers/platform.js";
import { Enrollment, TeacherAssignment } from "../models/academics.model.js";
import AuditLog from "../models/audit.log.model.js";
import { School } from "../models/platform.model.js";
import Student from "../models/student.model.js";
import Teacher from "../models/teacher.model.js";
import { ClassOfferings, SubjectSelection } from "../models/teaching.model.js";
import {
  resolveTerm,
  schoolDate,
  writeAcademicContext,
} from "./academics.service.js";
import { recordId } from "./family.service.js";

export async function teachingContext(
  req: Request,
  transaction?: ClientSession,
  classOnly = false,
) {
  check(req.teacher, "Authentication required", 401);
  const id = recordId(req.params.assignmentId);
  const school = transaction
    ? await writeAcademicContext(transaction)
    : await School.findById("school").lean();
  if (transaction) {
    const teacher = await Teacher.updateOne(
      { _id: req.teacher, status: "active" },
      { $inc: { assignmentRevision: 1 } },
      { session: transaction, timestamps: false },
    );
    check(
      teacher.matchedCount,
      "This teacher account cannot make changes",
      403,
    );
  }
  const assignment = await TeacherAssignment.findOne({
    _id: id,
    teacherId: req.teacher,
    current: true,
  })
    .session(transaction ?? null)
    .lean();
  check(
    assignment && (!classOnly || !assignment.subjectId),
    "Teaching assignment unavailable",
    404,
  );
  check(
    school &&
      school.activeSessionId?.equals(assignment.sessionId) &&
      school.activeTermId?.equals(assignment.termId),
    "This teaching assignment is outside the active term",
    409,
  );
  const { sessionId, termId, armId, subjectId } = assignment;
  const { academicSession, term } = await resolveTerm(
    sessionId,
    termId,
    transaction,
  );
  const timezone = school.timezone ?? "Africa/Lagos";
  return {
    scope: { sessionId, termId, armId },
    subjectId,
    assignment,
    term,
    finalTerm: academicSession.terms.at(-1)?._id.equals(term._id) === true,
    termIds: academicSession.terms
      .filter(({ start }) => start <= term.start)
      .map(({ _id }) => _id),
    today: schoolDate(timezone),
    timezone,
    weekendDays: school.weekendDays ?? [0, 6],
  };
}

export type TeachingContext = Awaited<ReturnType<typeof teachingContext>>;
export type RosterContext = Pick<TeachingContext, "scope" | "termIds" | "subjectId">;

export async function classRoster(
  context: RosterContext,
  transaction?: ClientSession,
) {
  const enrollments = await Enrollment.find({
    sessionId: context.scope.sessionId,
    $or: [{armId: context.scope.armId}, {armId: null, levelId: context.scope.armId}],
    termId: { $in: context.termIds },
  })
    .session(transaction ?? null)
    .lean();
  const accounts = await Student.find({
    _id: { $in: enrollments.map(({ studentId }) => studentId) },
    status: { $in: ["active", "suspended"] },
  })
    .select("firstName lastName email StudentID studentID")
    .sort({ lastName: 1, firstName: 1, _id: 1 })
    .session(transaction ?? null)
    .lean();
  const byStudent = new Map(
    enrollments.map((item) => [String(item.studentId), item]),
  );
  return accounts.map((student) => {
    const enrollment = byStudent.get(String(student._id))!;
    return {
      enrollmentId: enrollment._id,
      studentId: student._id,
      name: `${student.firstName} ${student.lastName}`,
      email: student.email,
      admissionNumber: student.StudentID ?? student.studentID ?? "",
      departmentId: enrollment.departmentId,
      joinedAt: enrollment.createdAt,
    };
  });
}

export async function teachingRoster(
  context: RosterContext,
  transaction?: ClientSession,
) {
  const roster = await classRoster(context, transaction);
  const offerings = await ClassOfferings.findOne(context.scope)
    .session(transaction ?? null)
    .lean();
  const selections = await SubjectSelection.find(context.scope)
    .session(transaction ?? null)
    .lean();
  const selected = new Map(
    selections.map((item) => [
      String(item.enrollmentId),
      new Set(item.optionalSubjectIds.map(String)),
    ]),
  );
  return roster
    .map((item) => ({
      ...item,
      subjectIds:
        offerings &&
        String(offerings.departmentId ?? "") === String(item.departmentId ?? "")
          ? offerings.subjects
              .filter(
                ({ subjectId, compulsory }) =>
                  compulsory ||
                  selected
                    .get(String(item.enrollmentId))
                    ?.has(String(subjectId)),
              )
              .map(({ subjectId }) => subjectId)
          : [],
    }))
    .filter(
      (item) =>
        !context.subjectId ||
        item.subjectIds.some((id) => id.equals(context.subjectId)),
    );
}

export function idList(value: unknown, label: string, limit: number) {
  check(
    Array.isArray(value) && value.length <= limit,
    `Choose up to ${limit} ${label}`,
  );
  const ids = value.map(recordId);
  check(
    new Set(ids.map(String)).size === ids.length,
    `Select each of the ${label} only once`,
  );
  return ids;
}

export async function teacherAudit(
  session: ClientSession,
  teacher: Types.ObjectId,
  action: string,
  targetType: string,
  targetId: Types.ObjectId,
  details: object,
) {
  await AuditLog.create([{ teacher, action, targetType, targetId, details }], {
    session,
  });
}
