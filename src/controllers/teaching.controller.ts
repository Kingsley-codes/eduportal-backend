import { validateTimetable } from "../services/timetable.service.js";
import { notifyParentLink } from "../services/family.service.js";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { check, email, fields, text } from "../helpers/platform.js";
import { ClassArm, ClassLevel, Enrollment, Subject } from "../models/academics.model.js";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import { ClassOfferings, SubjectSelection, SubjectChangeRequest } from "../models/teaching.model.js";
import { dateOnly, requireVersion } from "../services/academics.service.js";
import { recordId, reserveGuardianSlot } from "../services/family.service.js";
import {
  classRoster,
  idList,
  teacherAudit,
  teachingContext,
  teachingRoster,
} from "../services/teaching.service.js";

export const openTeachingContext: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  const roster = await teachingRoster(context);
  res.json({
    status: "success",
    data: {
      roster,
      today: context.today,
      start: context.term.start,
      end: context.term.end,
    },
  });
};

export const readOfferings: RequestHandler = async (req, res) => {
  const { scope } = await teachingContext(req, undefined, true);
  const [offerings, subjects] = await Promise.all([
    ClassOfferings.findOne(scope).lean(),
    Subject.find({ active: true }).select("name code").sort({ name: 1 }).lean(),
  ]);
  res.json({ status: "success", data: { offerings, subjects } });
};

export const saveOfferings: RequestHandler = async (req, res) => {
  fields(req.body, ["subjects", "deadline", "version"]);
  const deadline = dateOnly(req.body.deadline, "Selection deadline");
  const choices: unknown = req.body.subjects;
  check(
    Array.isArray(choices) && choices.length > 0 && choices.length <= 100,
    "Choose 1 to 100 subjects",
  );
  const entries = choices.map((choice: unknown) => {
    fields(choice, ["subjectId", "compulsory"]);
    const entry = choice as Record<string, unknown>;
    check(
      typeof entry.compulsory === "boolean",
      "Choose compulsory or optional",
    );
    return {
      subjectId: recordId(entry.subjectId),
      compulsory: entry.compulsory,
    };
  });
  check(
    new Set(entries.map(({ subjectId }) => String(subjectId))).size ===
      entries.length,
    "Choose each subject only once",
  );
  const data = await mongoose.connection.transaction(async (session) => {
    const { scope, term } = await teachingContext(req, session, true);
    check(
      deadline >= term.start && deadline <= term.end,
      "The deadline must fall within the active term",
    );
    const before = await ClassOfferings.findOne(scope).session(session).lean();
    requireVersion(req.body.version, before?.version ?? 0);
    const arm = await ClassArm.findById(scope.armId).session(session).lean();
    check(arm?.active || (!arm && await ClassLevel.exists({_id:scope.armId,active:true}).session(session)), "The assigned class is unavailable", 409);
    const choices = await Subject.find({
      _id: { $in: entries.map(({ subjectId }) => subjectId) },
      active: true,
    })
      .session(session)
      .lean();
    check(
      choices.length === entries.length,
      "Choose active subjects from the school catalog",
      409,
    );
    const removed =
      before?.subjects
        .filter(
          ({ subjectId }) =>
            !entries.some((item) => item.subjectId.equals(subjectId)),
        )
        .map(({ subjectId }) => subjectId) ?? [];
    if (removed.length) {
      check(
        !(await SubjectSelection.exists({
          ...scope,
          optionalSubjectIds: { $in: removed },
        }).session(session)),
        "Remove the affected optional selections before removing their offering",
        409,
      );
    }
    const compulsoryIds = entries
      .filter(({ compulsory }) => compulsory)
      .map(({ subjectId }) => subjectId);
    const normalized = compulsoryIds.length
      ? await SubjectSelection.updateMany(
          { ...scope, optionalSubjectIds: { $in: compulsoryIds } },
          { $pullAll: { optionalSubjectIds: compulsoryIds } },
          { session },
        )
      : null;
    const subjects = entries.map((entry) => ({
      ...entry,
      name: choices.find(({ _id }) => _id.equals(entry.subjectId))!.name,
    }));
    const after = await ClassOfferings.findOneAndUpdate(
      scope,
      {
        $set: {
          deadline,
          subjects,
          departmentId: arm?.departmentId ?? null,
          version: (before?.version ?? 0) + 1,
        },
      },
      { upsert: true, returnDocument: "after", session, runValidators: true },
    ).lean();
    await validateTimetable(scope, session);
    await teacherAudit(
      session,
      req.teacher!,
      "class subject offerings saved",
      "class offerings",
      after._id,
      { before, after, updatedSelections: normalized?.modifiedCount ?? 0 },
    );
    return after;
  });
  res.json({ status: "success", data });
};

export const changeStudentSubjects: RequestHandler = async (req, res) => {
  fields(req.body, ["enrollmentIds", "subjectIds", "operation", "reason"]);
  const enrollmentIds = idList(req.body.enrollmentIds, "students", 500);
  const subjectIds = idList(req.body.subjectIds, "subjects", 100);
  const operation: unknown = req.body.operation;
  check(operation === "add" || operation === "remove", "Choose add or remove");
  check(
    enrollmentIds.length && subjectIds.length,
    "Choose at least one student and subject",
  );
  const reason = text(req.body.reason, "Reason", 500);
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session, true);
    const { scope } = context;
    const offerings = await ClassOfferings.findOne(scope)
      .session(session)
      .lean();
    check(
      offerings &&
        subjectIds.every((id) =>
          offerings.subjects.some(
            ({ subjectId, compulsory }) => !compulsory && subjectId.equals(id),
          ),
        ),
      "Only optional subjects offered to this class can be changed",
      409,
    );
    const roster = await classRoster(context, session);
    const selected = new Set(enrollmentIds.map(String));
    const eligible = roster.filter(
      ({ enrollmentId, departmentId }) =>
        selected.has(String(enrollmentId)) &&
        String(departmentId ?? "") === String(offerings.departmentId ?? ""),
    );
    check(
      eligible.length === selected.size,
      "All selected students must be eligible for these offerings",
      409,
    );
    const previous = await SubjectSelection.find({
      ...scope,
      enrollmentId: { $in: enrollmentIds },
    })
      .session(session)
      .lean();
    await SubjectSelection.bulkWrite(
      enrollmentIds.map((enrollmentId) => ({
        updateOne: {
          filter: { ...scope, enrollmentId },
          update:
            operation === "add"
              ? { $addToSet: { optionalSubjectIds: { $each: subjectIds } } }
              : { $pullAll: { optionalSubjectIds: subjectIds } },
          upsert: operation === "add",
        },
      })),
      { session },
    );
    const after = await SubjectSelection.find({
      ...scope,
      enrollmentId: { $in: enrollmentIds },
    })
      .session(session)
      .lean();
    await teacherAudit(
      session,
      req.teacher!,
      "student subject selections changed",
      "class offerings",
      offerings._id,
      {
        reason,
        operation,
        enrollmentIds,
        subjectIds,
        before: previous,
        after,
      },
    );
  });
  res.json({ status: "success" });
};

export const listSubjectChangeRequests: RequestHandler = async (req, res) => {
  const context = await teachingContext(req, undefined, true);
  check(!context.subjectId, "Only class teachers can review subject change requests", 403);
  const requests = await SubjectChangeRequest.find({ ...context.scope, status: "pending" }).sort({ createdAt: 1 }).lean();
  const subjects = await Subject.find({ _id: { $in: requests.flatMap(({ requestedSubjectIds }) => requestedSubjectIds) } }).select("name").lean();
  const students = await Student.find({ _id: { $in: requests.map(({ studentId }) => studentId) } }).select("firstName lastName").lean();
  const names = new Map(subjects.map((subject) => [String(subject._id), subject.name]));
  const studentNames = new Map(students.map((student) => [String(student._id), `${student.firstName} ${student.lastName}`.trim()]));
  res.json({ status: "success", data: requests.map((item) => ({ ...item, requestedSubjects: item.requestedSubjectIds.map((id) => names.get(String(id)) ?? "Subject"), studentName: studentNames.get(String(item.studentId)) ?? "Student" })) });
};

export const reviewSubjectChangeRequest: RequestHandler = async (req, res) => {
  fields(req.body, ["decision", "reviewerNote"]);
  check(req.body.decision === "approve" || req.body.decision === "reject", "Choose approve or reject");
  const reviewerNote = req.body.reviewerNote ? text(req.body.reviewerNote, "Review note", 500) : "";
  const requestId = recordId(req.params.requestId);
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session, true);
    check(!context.subjectId, "Only class teachers can review subject change requests", 403);
    const request = await SubjectChangeRequest.findOne({ _id: requestId, ...context.scope, status: "pending" }).session(session);
    check(request && await Enrollment.exists({ _id: request.enrollmentId, studentId: request.studentId, ...context.scope }).session(session), "Pending request not found for this class", 404);
    if (req.body.decision === "approve") {
      const offerings = await ClassOfferings.findOne({ ...context.scope, departmentId: request.departmentId ?? null }).session(session).lean();
      check(offerings && offerings.version === request.offeringsVersion, "Class offerings changed. Ask the student to submit the request again.", 409);
      check(request.requestedSubjectIds.every((id) => offerings.subjects.some(({ subjectId, compulsory }) => !compulsory && subjectId.equals(id))), "Requested subjects are no longer offered", 409);
      const current = await SubjectSelection.findOne({ ...context.scope, enrollmentId: request.enrollmentId }).session(session).lean();
      const actual = current?.optionalSubjectIds ?? [];
      const previous = request.previousSubjectIds;
      check(actual.length === previous.length && actual.every((id) => previous.some((old) => old.equals(id))), "The student's subject selection changed. Review the request again.", 409);
      await SubjectSelection.findOneAndUpdate({ ...context.scope, enrollmentId: request.enrollmentId }, { $set: { optionalSubjectIds: request.requestedSubjectIds } }, { upsert: true, session, runValidators: true });
    }
    request.status = req.body.decision === "approve" ? "approved" : "rejected";
    request.reviewedBy = req.teacher!;
    request.reviewedAt = new Date();
    request.reviewerNote = reviewerNote;
    await request.save({ session });
    await teacherAudit(session, req.teacher!, `subject change request ${request.status}`, "subject change request", request._id, { reviewerNote, studentId: request.studentId });
  });
  res.json({ status: "success" });
};

export const listClassLinks: RequestHandler = async (req, res) => {
  const context = await teachingContext(req, undefined, true);
  const roster = await classRoster(context);
  const ids = new Set(roster.map(({ studentId }) => String(studentId)));
  const parents = await Parent.find({
    $or: [
      { pendingChildren: { $in: [...ids] } },
      { children: { $in: [...ids] } },
    ],
  })
    .select("firstName lastName email children pendingChildren")
    .lean();
  const links = parents.flatMap((parent) =>
    (["pending", "approved"] as const).flatMap((status) =>
      (status === "pending" ? parent.pendingChildren : parent.children)
        .filter((id) => ids.has(String(id)))
        .map((studentId) => ({
          studentId,
          parentId: parent._id,
          status,
          name: `${parent.firstName} ${parent.lastName}`,
          email: parent.email,
        })),
    ),
  );
  res.json({ status: "success", data: links });
};

export const approveClassLink: RequestHandler = async (req, res) => {
  fields(req.body, ["studentId", "parentId", "parentEmail", "verified"]);
  check(
    req.body.verified === true,
    "Confirm that you verified the relationship",
  );
  const studentId = recordId(req.body.studentId);
  const parentId = req.body.parentId ? recordId(req.body.parentId) : null;
  const parentEmail = parentId ? null : email(req.body.parentEmail);
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session, true);
    const roster = await classRoster(context, session);
    check(
      roster.some((item) => item.studentId.equals(studentId)),
      "Student is outside your assigned class",
      404,
    );
    const parent = await Parent.findOne({
      ...(parentId
        ? { _id: parentId, pendingChildren: studentId }
        : { email: parentEmail }),
      status: "active",
    })
      .select("children pendingChildren childRequests __v")
      .session(session);
    check(
      parent,
      parentId
        ? "This request is unavailable"
        : "No active parent matches that email",
      404,
    );
    check(
      !parent.children.some((item) => item.equals(studentId)),
      "This relationship is already approved",
      409,
    );
    await reserveGuardianSlot(studentId, session);
    await notifyParentLink(parent._id, studentId, parentId ? "approved" : "linked", session);
    parent.children.push(studentId);
    parent.pendingChildren = parent.pendingChildren.filter((child) => !child.equals(studentId));
    const request = parent.childRequests.find((r) => r.studentId.equals(studentId) && r.status === "pending");
    const reviewedAt = new Date();
    if (request) { request.status="approved"; request.reviewedAt=reviewedAt; }
    else if (parentId) parent.childRequests.push({studentId,status:"approved",requestedAt:reviewedAt,reviewedAt});
    parent.increment();
    await parent.save({session});
    await teacherAudit(
      session,
      req.teacher!,
      parentId ? "child link approved" : "child link created",
      "parent",
      parent._id,
      { studentId, verified: true, ...context.scope },
    );
  });
  res.json({ status: "success" });
};
