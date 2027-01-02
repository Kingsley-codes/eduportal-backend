import type { RequestHandler } from "express";
import mongoose, { type ClientSession, type Types } from "mongoose";
import { check, fields, text } from "../helpers/platform.js";
import { Enrollment } from "../models/academics.model.js";
import AuditLog from "../models/audit.log.model.js";
import { School } from "../models/platform.model.js";
import { ClassOfferings, SubjectSelection, SubjectChangeRequest } from "../models/teaching.model.js";
import {
  requireVersion,
  resolveTerm,
  schoolDate,
  writeAcademicContext,
} from "../services/academics.service.js";
import { idList } from "../services/teaching.service.js";

export async function studentOffering(
  studentId: Types.ObjectId,
  session?: ClientSession,
) {
  const school = session
    ? await writeAcademicContext(session)
    : await School.findById("school").lean();
  if (!school?.activeSessionId || !school.activeTermId) return null;
  const { activeSessionId: sessionId, activeTermId: termId } = school;
  const { academicSession, term } = await resolveTerm(
    sessionId,
    termId,
    session,
  );
  const enrollment = await Enrollment.findOne({
    studentId,
    sessionId,
    termId: {
      $in: academicSession.terms
        .filter(({ start }) => start <= term.start)
        .map(({ _id }) => _id),
    },
  })
    .session(session ?? null)
    .lean();
  if (!enrollment) return null;
  const scope = { sessionId, termId, armId: enrollment.armId ?? enrollment.levelId };
  const offerings = await ClassOfferings.findOne({
    ...scope,
    departmentId: enrollment.departmentId ?? null,
  })
    .session(session ?? null)
    .lean();
  if (!offerings) return null;
  const selector = { ...scope, enrollmentId: enrollment._id };
  const selected = await SubjectSelection.findOne(selector)
    .session(session ?? null)
    .lean();
  const today = schoolDate(school.timezone ?? "Africa/Lagos");
  return {
    offerings,
    selected,
    selector,
    today,
    canEdit: today >= term.start && today <= offerings.deadline,
    canRequestChange: today > offerings.deadline,
  };
}

export const readStudentSubjects: RequestHandler = async (req, res) => {
  check(req.student, "Authentication required", 401);
  const choices = await studentOffering(req.student);
  res.json({
    status: "success",
    data: choices
      ? {
          subjects: choices.offerings.subjects,
          deadline: choices.offerings.deadline,
          version: choices.offerings.version,
          selectedIds: choices.selected?.optionalSubjectIds ?? [],
          canEdit: choices.canEdit,
          canRequestChange: choices.canRequestChange,
          changeRequest: await SubjectChangeRequest.findOne({ enrollmentId: choices.selector.enrollmentId }).sort({ createdAt: -1 }).lean(),
        }
      : null,
  });
};

export const requestStudentSubjectChange: RequestHandler = async (req, res) => {
  check(req.student, "Authentication required", 401);
  fields(req.body, ["subjectIds", "reason"]);
  const requestedSubjectIds = idList(req.body.subjectIds, "subjects", 100);
  const reason = text(req.body.reason, "Reason", 500);
  const request = await mongoose.connection.transaction(async (session) => {
    const choices = await studentOffering(req.student!, session);
    check(choices, "Subject offerings are unavailable", 404);
    check(choices.canRequestChange, "Subject change requests are available after the registration deadline", 409);
    check(requestedSubjectIds.every((id) => choices.offerings.subjects.some(({ subjectId, compulsory }) => !compulsory && subjectId.equals(id))), "Choose only optional subjects offered to your class");
    const pending = await SubjectChangeRequest.exists({ enrollmentId: choices.selector.enrollmentId, status: "pending" }).session(session);
    check(!pending, "You already have a subject change request awaiting review", 409);
    const current = choices.selected?.optionalSubjectIds ?? [];
    check(current.length !== requestedSubjectIds.length || current.some((id) => !requestedSubjectIds.some((next) => next.equals(id))), "Choose a different subject selection");
    const [created] = await SubjectChangeRequest.create([{
      ...choices.selector,
      studentId: req.student!,
      departmentId: choices.offerings.departmentId ?? null,
      previousSubjectIds: current,
      requestedSubjectIds,
      offeringsVersion: choices.offerings.version,
      reason,
    }], { session });
    await AuditLog.create([{ userId: req.student!, action: "subject change requested", targetType: "subject change request", targetId: created!._id, details: { reason, requestedSubjectIds } }], { session });
    return created;
  });
  res.status(201).json({ status: "success", data: request });
};

export const saveStudentSubjects: RequestHandler = async (req, res) => {
  check(req.student, "Authentication required", 401);
  fields(req.body, ["subjectIds", "version", "previousIds"]);
  const studentId = req.student;
  const ids = idList(req.body.subjectIds, "subjects", 100);
  const previousIds = new Set(
    idList(req.body.previousIds, "previous subjects", 100).map(String),
  );
  await mongoose.connection.transaction(async (session) => {
    const choices = await studentOffering(studentId, session);
    check(
      choices?.canEdit,
      "Subject selections are closed for your class",
      409,
    );
    requireVersion(req.body.version, choices.offerings.version);
    const previous = choices.selected?.optionalSubjectIds ?? [];
    check(
      previous.length === previousIds.size &&
        previous.every((id) => previousIds.has(String(id))),
      "Your selections changed. Reload and try again.",
      409,
    );
    check(
      ids.every((id) =>
        choices.offerings.subjects.some(
          ({ subjectId, compulsory }) => !compulsory && id.equals(subjectId),
        ),
      ),
      "Choose only optional subjects offered to your class",
    );
    const after = await SubjectSelection.findOneAndUpdate(
      choices.selector,
      { $set: { optionalSubjectIds: ids } },
      { upsert: true, returnDocument: "after", session, runValidators: true },
    ).lean();
    await AuditLog.create(
      [
        {
          userId: studentId,
          action: "student selected subjects",
          targetType: "subject selection",
          targetId: after._id,
          details: { before: choices.selected, after },
        },
      ],
      { session },
    );
  });
  res.json({ status: "success" });
};
