import type { ClientSession, Types } from "mongoose";
import { check, fields, text } from "../helpers/platform.js";
import {
  CourseworkScore,
  CourseworkSubmission,
  GradingScale,
  Scorebook,
  TermReport,
} from "../models/coursework.model.js";
import { requireVersion } from "./academics.service.js";
import { recordId } from "./family.service.js";
import {
  teacherAudit,
  teachingRoster,
  type RosterContext,
  type TeachingContext,
} from "./teaching.service.js";

export type Book = Awaited<ReturnType<typeof authorizedBook>>;

export async function authorizedBook(
  context: TeachingContext,
  id: unknown,
  session?: ClientSession,
) {
  const book = await Scorebook.findOne({
    ...context.scope,
    _id: recordId(id),
    ...(context.subjectId ? { subjectId: context.subjectId } : {}),
  })
    .session(session ?? null)
    .lean();
  check(book, "Scorebook unavailable in this teaching context", 404);
  return book;
}

export function marks(value: unknown) {
  if (typeof value === "number") value = String(value);
  check(
    typeof value === "string" && /^\d{1,3}(\.\d{1,2})?$/.test(value.trim()),
    "Enter marks with up to two decimal places",
  );
  const [whole, decimal = ""] = value.trim().split(".");
  const units = Number(whole) * 100 + Number(decimal.padEnd(2, "0"));
  check(units <= 10000, "Marks cannot exceed 100");
  return units;
}

export async function bookRoster(
  context: TeachingContext,
  book: Book,
  session?: ClientSession,
) {
  return teachingRoster({ ...context, subjectId: book.subjectId }, session);
}

export async function changeScores(
  context: TeachingContext,
  book: Book,
  componentId: unknown,
  body: Record<string, unknown>,
  actor: Types.ObjectId,
  session: ClientSession,
) {
  requireVersion(body.version, book.version);
  const id = recordId(componentId);
  const component = book.components.find(({ _id }) => _id.equals(id));
  check(component, "Assessment component unavailable", 404);
  check(context.subjectId || (component.kind === "assignment" && component.task), "Only the assigned subject teacher can enter marks for this assessment", 403);
  const input = body.changes;
  check(
    Array.isArray(input) && input.length > 0 && input.length <= 500,
    "Enter 1 to 500 scores",
  );
  const changes = input.map((item: unknown) => {
    fields(item, ["enrollmentId", "marks", "feedback"]);
    const row = item as Record<string, unknown>;
    const units = marks(row.marks);
    check(
      units <= component.maxUnits,
      `Marks exceed the maximum for ${component.label}`,
    );
    return {
      enrollmentId: recordId(row.enrollmentId),
      units,
      ...(row.feedback !== undefined
        ? {
            feedback:
              row.feedback === "" ? "" : text(row.feedback, "Feedback", 2000),
          }
        : {}),
    };
  });
  const ids = changes.map(({ enrollmentId }) => enrollmentId);
  check(
    new Set(ids.map(String)).size === ids.length,
    "Each student may appear only once",
  );
  const roster = await bookRoster(context, book, session);
  const eligible = new Set(
    roster.map(({ enrollmentId }) => String(enrollmentId)),
  );
  check(
    ids.every((id) => eligible.has(String(id))),
    "All students must take this subject",
    409,
  );
  if (!context.subjectId) {
    const submitted = await CourseworkSubmission.find({ bookId: book._id, componentId: id, enrollmentId: { $in: ids } }).select("enrollmentId").session(session).lean();
    const submittedIds = new Set(submitted.map(({ enrollmentId }) => String(enrollmentId)));
    check(ids.every((enrollmentId) => submittedIds.has(String(enrollmentId))), "Only submitted assignments can be graded", 409);
  }
  check(
    !(await TermReport.exists({
      ...context.scope,
      enrollmentId: { $in: ids },
      status: "published",
    }).session(session)),
    "A published report locks these marks. Contact Records for a correction.",
    409,
  );
  const reason = component.publishedBefore
    ? text(body.reason, "Correction reason", 500)
    : undefined;
  const selection = { bookId: book._id, componentId: component._id };
  const before = await CourseworkScore.find({
    ...selection,
    enrollmentId: { $in: ids },
  })
    .session(session)
    .lean();
  await CourseworkScore.bulkWrite(
    changes.map(({ enrollmentId, ...values }) => ({
      updateOne: {
        filter: { ...selection, enrollmentId },
        update: { $set: { ...values, actorId: actor } },
        upsert: true,
      },
    })),
    { session },
  );
  await Scorebook.updateOne(
    { _id: book._id },
    { $inc: { version: 1 } },
    { session },
  );
  await teacherAudit(
    session,
    actor,
    reason ? "published marks corrected" : "marks saved",
    "scorebook",
    book._id,
    { componentId: component._id, reason, before, after: changes },
  );
}

export async function courseworkView(
  context: RosterContext,
  session?: ClientSession,
) {
  const books = await Scorebook.find({
    ...context.scope,
    ...(context.subjectId ? { subjectId: context.subjectId } : {}),
  })
    .sort({ subjectId: 1 })
    .session(session ?? null)
    .lean();
  const roster = await teachingRoster(context, session);
  const grading = await GradingScale.findById("school")
    .session(session ?? null)
    .lean();
  const scores = await CourseworkScore.find({
    bookId: { $in: books.map(({ _id }) => _id) },
    enrollmentId: { $in: roster.map(({ enrollmentId }) => enrollmentId) },
  })
    .session(session ?? null)
    .lean();
  const lookup = new Map(
    scores.map((item) => [
      `${item.bookId}/${item.componentId}/${item.enrollmentId}`,
      item,
    ]),
  );
  return books.map((book) => {
    const students = roster
      .filter(({ subjectIds }) =>
        subjectIds.some((id) => id.equals(book.subjectId)),
      )
      .map(({ enrollmentId, studentId, name, admissionNumber }) => {
        const marks = book.components.map((component) =>
          lookup.get(`${book._id}/${component._id}/${enrollmentId}`),
        );
        const total = marks.every(Boolean)
          ? marks.reduce((sum, mark) => sum + (mark?.units ?? 0), 0)
          : null;
        return {
          enrollmentId,
          studentId,
          name,
          admissionNumber,
          total,
          grade:
            total !== null
              ? (grading?.bands.find(({ minimum }) => total >= minimum)
                  ?.label ?? null)
              : null,
          scores: marks.flatMap((mark) =>
            mark
              ? [
                  {
                    componentId: mark.componentId,
                    units: mark.units,
                    feedback: mark.feedback,
                  },
                ]
              : [],
          ),
        };
      });
    const completed = students.flatMap(({ total }) =>
      total === null ? [] : [total],
    );
    return {
      ...book,
      students,
      gradingVersion: grading?.version ?? 0,
      average: completed.length
        ? completed.reduce((sum, total) => sum + total, 0) / completed.length
        : null,
    };
  });
}
