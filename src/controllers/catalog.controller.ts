import mongoose from "mongoose";
import type { RequestHandler } from "express";
import {
  AcademicSession,
  ClassArm,
  ClassLevel,
  Department,
  Subject,
  TeacherAssignment,
} from "../models/academics.model.js";
import Teacher from "../models/teacher.model.js";
import { School } from "../models/platform.model.js";
import { check, fields, text } from "../helpers/platform.js";
import { recordId } from "../services/family.service.js";
import {
  audit,
  requireVersion,
  resolveTerm,
  schoolDate,
  writeAcademicContext,
} from "../services/academics.service.js";

export const catalog: RequestHandler = async (_req, res) => {
  const [levels, arms, departments, subjects, sessions, school] =
    await Promise.all([
      ClassLevel.find().sort({ name: 1 }).lean(),
      ClassArm.find().sort({ name: 1 }).lean(),
      Department.find().sort({ name: 1 }).lean(),
      Subject.find().sort({ name: 1 }).lean(),
      AcademicSession.find().sort({ start: -1 }).lean(),
      School.findById("school")
        .select("activeSessionId activeTermId timezone")
        .lean(),
    ]);
  res.json({
    status: "success",
    data: { levels, arms, departments, subjects, sessions, school },
  });
};

const catalogs = {
  levels: ClassLevel,
  classes: ClassArm,
  departments: Department,
  subjects: Subject,
};
type Kind = keyof typeof catalogs;
type CatalogRecord = {
  _id: mongoose.Types.ObjectId;
  __v: number;
  name: string;
  key: string;
  active: boolean;
  levelId?: mongoose.Types.ObjectId;
};

export function saveCatalog(kind: Kind): RequestHandler {
  return async (req, res) => {
    const extras = {
      levels: ["usesDepartments"],
      classes: ["levelId"],
      departments: ["levelIds"],
      subjects: ["code"],
    };
    fields(req.body, ["name", "active", "version", ...extras[kind]]);
    const name = text(req.body.name, "Name");
    const active = req.body.active ?? true;
    check(typeof active === "boolean", "Choose active or inactive");
    const id = req.params.id ? recordId(req.params.id) : undefined;
    const Model = catalogs[kind] as unknown as mongoose.Model<CatalogRecord>;
    const result = await mongoose.connection.transaction(async (session) => {
      // Placement validation and catalog changes use the same transaction guard.
      await writeAcademicContext(session);
      const before = id
        ? await Model.findById(id).session(session).lean()
        : null;
      check(!id || before, "Record not found", 404);
      if (before) requireVersion(req.body.version, before.__v ?? 0);
      let extra: object = {};
      if (kind === "levels") {
        check(
          typeof req.body.usesDepartments === "boolean",
          "Specify whether this level uses departments",
        );
        extra = { usesDepartments: req.body.usesDepartments };
      } else if (kind === "classes") {
        const levelId = recordId(req.body.levelId);
        const previousLevel =
          before && "levelId" in before ? String(before.levelId) : null;
        check(
          !id || previousLevel === String(levelId),
          "Create a new class to use a different level",
        );
        check(
          await ClassLevel.exists({
            _id: levelId,
            ...(active ? { active: true } : {}),
          }).session(session),
          "Select an available class level",
          409,
        );
        extra = { levelId };
      } else if (kind === "departments") {
        check(
          Array.isArray(req.body.levelIds) && req.body.levelIds.length <= 50,
          "Select applicable class levels",
        );
        const levelIds = [
          ...new Set<string>(
            req.body.levelIds.map((value: unknown) => String(recordId(value))),
          ),
        ];
        const count = await ClassLevel.countDocuments({
          _id: { $in: levelIds },
          usesDepartments: true,
        }).session(session);
        check(
          levelIds.length === count && (!active || levelIds.length > 0),
          "Select levels that use departments",
        );
        extra = { levelIds };
      } else {
        extra = { code: text(req.body.code, "Subject code", 30).toUpperCase() };
      }
      const changes = { name, key: name.toLowerCase(), active, ...extra };
      const after = id
        ? await Model.findByIdAndUpdate(
            id,
            { $set: changes, $inc: { __v: 1 } },
            { session, returnDocument: "after", runValidators: true },
          ).lean()
        : (await new Model(changes).save({ session })).toObject();
      check(after, "Record not found", 404);
      await audit(
        session,
        req.admin!,
        before ? "academic record updated" : "academic record created",
        kind,
        after._id,
        { before, after: changes },
      );
      return after;
    });
    res.status(id ? 200 : 201).json({ status: "success", data: result });
  };
}

export const assignmentOptions: RequestHandler = async (_req, res) => {
  const items = await Teacher.find({ status: "active" })
    .sort({ lastName: 1, firstName: 1 })
    .select("firstName lastName")
    .lean();
  res.json({ status: "success", data: items });
};

export const listAssignments: RequestHandler = async (req, res) => {
  const sessionId = recordId(req.query.sessionId);
  const termId = recordId(req.query.termId);
  await resolveTerm(sessionId, termId);
  const items = await TeacherAssignment.find({ sessionId, termId })
    .sort({ current: -1, createdAt: -1 })
    .lean();
  const teachers = await Teacher.find({
    _id: { $in: items.map((item) => item.teacherId) },
  })
    .select("email")
    .lean();
  const emails = new Map(
    teachers.map((teacher) => [String(teacher._id), teacher.email]),
  );
  res.json({
    status: "success",
    data: items.map((item) => ({
      ...item,
      teacherEmail: emails.get(String(item.teacherId)),
    })),
  });
};

export const setAssignment: RequestHandler = async (req, res) => {
  fields(req.body, [
    "teacherId",
    "sessionId",
    "termId",
    "armId",
    "subjectId",
    "replaceId",
  ]);
  const { sessionId, termId, armId, teacherId } = {
    sessionId: recordId(req.body.sessionId),
    termId: recordId(req.body.termId),
    armId: recordId(req.body.armId),
    teacherId: recordId(req.body.teacherId),
  };
  const subjectId = req.body.subjectId ? recordId(req.body.subjectId) : null;
  const replaceId = req.body.replaceId ? recordId(req.body.replaceId) : null;
  const result = await mongoose.connection.transaction(async (session) => {
    const school = await writeAcademicContext(session);
    const { academicSession, term } = await resolveTerm(
      sessionId,
      termId,
      session,
    );
    check(
      academicSession.status !== "closed" &&
        schoolDate(school.timezone ?? "Africa/Lagos") <= term.end,
      "Historical assignments are read-only",
      409,
    );
    const teacher = await Teacher.findOneAndUpdate(
      { _id: teacherId, status: "active" },
      { $inc: { assignmentRevision: 1 } },
      { session, timestamps: false },
    ).lean();
    const arm = await ClassArm.findOne({ _id: armId, active: true })
      .session(session)
      .lean();
    const level =
      arm &&
      (await ClassLevel.findOne({ _id: arm.levelId, active: true })
        .session(session)
        .lean());
    const subject =
      subjectId &&
      (await Subject.findOne({ _id: subjectId, active: true })
        .session(session)
        .lean());
    check(
      teacher && arm && level && (!subjectId || subject),
      "Select an active teacher, class and subject",
      409,
    );
    const slot = { sessionId, termId, armId, subjectId };
    const current = await TeacherAssignment.findOne({ ...slot, current: true })
      .session(session)
      .lean();
    check(
      (current ? String(current._id) : "") ===
        (replaceId ? String(replaceId) : ""),
      "This class or subject already has a teacher. Reload or explicitly replace the current assignment.",
      409,
    );
    if (current?.teacherId.equals(teacherId)) return current;
    if (current)
      await TeacherAssignment.updateOne(
        { _id: current._id },
        { current: false, endedAt: new Date() },
        { session },
      );
    const after = await new TeacherAssignment({
      ...slot,
      teacherId,
      className: `${level.name} ${arm.name}`,
      teacherName: `${teacher.firstName} ${teacher.lastName}`,
      ...(subject ? { subjectName: subject.name } : {}),
    }).save({ session });
    await audit(
      session,
      req.admin!,
      current ? "teacher assignment replaced" : "teacher assigned",
      "teacher assignment",
      after._id,
      { before: current, after: after.toObject() },
    );
    return after;
  });
  res.status(201).json({ status: "success", data: result });
};

export const endAssignment: RequestHandler = async (req, res) => {
  const id = recordId(req.params.id);
  await mongoose.connection.transaction(async (session) => {
    const school = await writeAcademicContext(session);
    const assignment = await TeacherAssignment.findOne({
      _id: id,
      current: true,
    })
      .session(session)
      .lean();
    check(assignment, "Assignment is unavailable", 409);
    const { academicSession, term } = await resolveTerm(
      assignment.sessionId,
      assignment.termId,
      session,
    );
    check(
      academicSession.status !== "closed" &&
        schoolDate(school.timezone ?? "Africa/Lagos") <= term.end,
      "Historical assignments are read-only",
      409,
    );
    await TeacherAssignment.updateOne(
      { _id: id },
      { current: false, endedAt: new Date() },
      { session },
    );
    await audit(
      session,
      req.admin!,
      "teacher assignment ended",
      "teacher assignment",
      id,
      { before: assignment, after: { current: false } },
    );
  });
  res.json({ status: "success" });
};
