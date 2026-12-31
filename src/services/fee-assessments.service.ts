import type { ClientSession, Types } from "mongoose";
import { ClassArm, ClassLevel, Department, Enrollment } from "../models/academics.model.js";
import { FeeAssessment, FeeLedgerEntry, FeeStructure } from "../models/fees.model.js";
import Student from "../models/student.model.js";
import { resolveTerm } from "./academics.service.js";

export async function feeAssessmentsForStudents(
  studentIds: readonly (Types.ObjectId | string)[],
  options: { sessionId?: Types.ObjectId; termId?: Types.ObjectId; page?: number; pageSize?: number } = {},
) {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 100000;
  const students = await Student.find({
    _id: { $in: studentIds },
    status: { $in: ["active", "suspended"] },
  })
    .select("firstName lastName StudentID studentID")
    .lean();
  const studentById = new Map(students.map((student) => [String(student._id), student]));
  const filter = {
    studentId: { $in: students.map((student) => student._id) },
    ...(options.sessionId ? { sessionId: options.sessionId } : {}),
    ...(options.termId ? { termId: options.termId } : {}),
  };
  const [items, total] = await Promise.all([FeeAssessment.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * pageSize)
    .limit(pageSize)
    .lean(), FeeAssessment.countDocuments(filter)]);
  const ledger = await FeeLedgerEntry.find({ assessmentId: { $in: items.map(({ _id }) => _id) } }).lean();
  const enrollments = await Enrollment.find({ _id: { $in: items.map(({ enrollmentId }) => enrollmentId) } }).lean();
  const [levels, arms, departments] = await Promise.all([
    ClassLevel.find({ _id: { $in: enrollments.map(({ levelId }) => levelId) } }).select("name").lean(),
    ClassArm.find({ _id: { $in: enrollments.map(({ armId }) => armId) } }).select("name").lean(),
    Department.find({ _id: { $in: enrollments.map(({ departmentId }) => departmentId).filter(Boolean) } }).select("name").lean(),
  ]);
  const byEnrollment = new Map(enrollments.map((item) => [String(item._id), item]));
  const levelById = new Map(levels.map((item) => [String(item._id), item.name]));
  const armById = new Map(arms.map((item) => [String(item._id), item.name]));
  const departmentById = new Map(departments.map((item) => [String(item._id), item.name]));
  const payments = new Map<string, typeof ledger>();
  for (const entry of ledger) {
    const key = String(entry.assessmentId);
    payments.set(key, [...(payments.get(key) ?? []), entry]);
  }
  return {
    items: items.map((item) => {
      const entries = payments.get(String(item._id)) ?? [];
      const paidKobo = netPaidForAssessment(item.totalKobo, entries);
      const enrollment = byEnrollment.get(String(item.enrollmentId));
      const classLevelName = enrollment ? levelById.get(String(enrollment.levelId)) ?? item.className : item.className;
      const details = enrollment ? [enrollment.armId && armById.get(String(enrollment.armId)), enrollment.departmentId && departmentById.get(String(enrollment.departmentId))].filter(Boolean) : [];
      return { ...item, student: studentById.get(String(item.studentId)), payments: entries, classLevelName, classDetailName: details.join(" · "), paidKobo, balanceKobo: Math.max(0, item.totalKobo - paidKobo), paymentStatus: item.status !== "configured" ? "not_configured" : paidKobo >= item.totalKobo ? "paid" : paidKobo > 0 ? "partial" : "unpaid" };
    }),
    students,
    total,
    page,
    pageSize,
  };
}

export function netPaidForAssessment(totalKobo: number, entries: readonly { kind: string; status: string; amountKobo: number }[]) {
  const paid = entries.reduce((total, item) => item.status !== "successful" ? total : total + (["refund", "reversal"].includes(item.kind) ? -item.amountKobo : item.amountKobo), 0);
  return Math.max(0, Math.min(totalKobo, paid));
}

function scopeKey(
  level: Types.ObjectId,
  arm?: Types.ObjectId | null,
  department?: Types.ObjectId | null,
) {
  return [level, arm ?? "", department ?? ""].join("/");
}

type FeePlacement = {
  levelId: Types.ObjectId;
  armId?: Types.ObjectId | null;
  departmentId?: Types.ObjectId | null;
};

export function feeLookup<T extends FeePlacement>(approved: T[]) {
  const structures = new Map(
    approved.map((item) => [
      scopeKey(item.levelId, item.armId, item.departmentId),
      item,
    ]),
  );
  return ({ levelId, armId, departmentId }: FeePlacement) =>
    structures.get(scopeKey(levelId, armId, departmentId)) ??
    structures.get(scopeKey(levelId, armId)) ??
    structures.get(scopeKey(levelId, null, departmentId)) ??
    structures.get(scopeKey(levelId));
}

export async function assessTermFees(
  sessionId: Types.ObjectId,
  termId: Types.ObjectId,
  transaction: ClientSession,
  {
    studentId,
    fillMissingFor,
  }: { studentId?: Types.ObjectId; fillMissingFor?: Types.ObjectId } = {},
) {
  const enrolled = await Enrollment.find({
    sessionId,
    ...(studentId ? { studentId } : {}),
  })
    .session(transaction)
    .lean();
  if (!enrolled.length) return 0;
  const eligible = await Student.find({
    _id: { $in: enrolled.map((item) => item.studentId) },
    status: { $in: ["active", "suspended"] },
  })
    .select("_id")
    .session(transaction)
    .lean();
  const ids = new Set(eligible.map((item) => String(item._id)));
  const approved = await FeeStructure.find({
    sessionId,
    termId,
    status: "approved",
  })
    .session(transaction)
    .lean();
  const findFee = feeLookup(approved);
  const existing = new Map(
    fillMissingFor
      ? (
          await FeeAssessment.find({ sessionId, termId })
            .select("studentId status")
            .session(transaction)
            .lean()
        ).map((item) => [String(item.studentId), item.status])
      : [],
  );
  const { academicSession, term } = await resolveTerm(
    sessionId,
    termId,
    transaction,
  );
  const operations = enrolled
    .filter((item) => ids.has(String(item.studentId)))
    .flatMap<Parameters<typeof FeeAssessment.bulkWrite>[0][number]>((item) => {
      const fee = findFee(item);
      const filter = { studentId: item.studentId, termId };
      const charges = fee
        ? {
            structureId: fee._id,
            items: fee.items,
            totalKobo: fee.items.reduce(
              (sum, line) => sum + (line.optional ? 0 : line.amountKobo),
              0,
            ),
            optionalItemNames: [],
            optionalItemsLocked: false,
          }
        : {};
      if (fillMissingFor) {
        const status = existing.get(String(item.studentId));
        if (!fee?._id.equals(fillMissingFor) || status === "configured")
          return [];
        if (status === "not_configured") {
          return [
            {
              updateOne: {
                filter: { ...filter, status: "not_configured" as const },
                update: {
                  $set: {
                    ...charges,
                    status: "configured" as const,
                    className: item.className,
                  },
                },
              },
            },
          ];
        }
      }
      return [
        {
          updateOne: {
            filter,
            update: {
              $setOnInsert: {
                studentId: item.studentId,
                enrollmentId: item._id,
                sessionId,
                termId,
                sessionName: academicSession.name,
                termName: term.name,
                className: item.className,
                status: fee
                  ? ("configured" as const)
                  : ("not_configured" as const),
                ...charges,
              },
            },
            upsert: true,
          },
        },
      ];
    });
  if (!operations.length) return 0;
  const result = await FeeAssessment.bulkWrite(operations, {
    session: transaction,
  });
  return result.upsertedCount + (fillMissingFor ? result.modifiedCount : 0);
}
