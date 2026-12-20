import type { ClientSession, Types } from "mongoose";
import { Enrollment } from "../models/academics.model.js";
import { FeeAssessment, FeeStructure } from "../models/fees.model.js";
import Student from "../models/student.model.js";
import { resolveTerm } from "./academics.service.js";

export async function feeAssessmentsForStudents(
  studentIds: readonly (Types.ObjectId | string)[],
) {
  const students = await Student.find({
    _id: { $in: studentIds },
    status: { $in: ["active", "suspended"] },
  })
    .select("firstName lastName StudentID studentID")
    .lean();
  const items = await FeeAssessment.find({
    studentId: { $in: students.map((student) => student._id) },
  })
    .select("studentId sessionName termName className items totalKobo status")
    .sort({ createdAt: -1, _id: -1 })
    .lean();
  return { items, students };
}

function scopeKey(
  level: Types.ObjectId,
  arm?: Types.ObjectId | null,
  department?: Types.ObjectId | null,
) {
  return [level, arm ?? "", department ?? ""].join("/");
}

export async function assessTermFees(
  sessionId: Types.ObjectId,
  termId: Types.ObjectId,
  transaction: ClientSession,
  studentId?: Types.ObjectId,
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
  const structures = new Map(
    approved.map((item) => [
      scopeKey(item.levelId, item.armId, item.departmentId),
      item,
    ]),
  );
  const { academicSession, term } = await resolveTerm(
    sessionId,
    termId,
    transaction,
  );
  const operations = enrolled
    .filter((item) => ids.has(String(item.studentId)))
    .map((item) => {
      const { levelId, armId, departmentId } = item;
      const fee =
        structures.get(scopeKey(levelId, armId, departmentId)) ??
        structures.get(scopeKey(levelId, armId)) ??
        structures.get(scopeKey(levelId, null, departmentId)) ??
        structures.get(scopeKey(levelId));
      return {
        updateOne: {
          filter: { studentId: item.studentId, termId },
          update: {
            $setOnInsert: {
              studentId: item.studentId,
              enrollmentId: item._id,
              sessionId,
              termId,
              sessionName: academicSession.name,
              termName: term.name,
              className: item.className,
              status: fee ? "configured" : "not_configured",
              ...(fee
                ? {
                    structureId: fee._id,
                    items: fee.items,
                    totalKobo: fee.totalKobo,
                  }
                : {}),
            },
          },
          upsert: true,
        },
      };
    });
  if (!operations.length) return 0;
  const result = await FeeAssessment.bulkWrite(operations, {
    session: transaction,
  });
  return result.upsertedCount;
}
