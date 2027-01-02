import { validateTimetable } from "../services/timetable.service.js";
import mongoose, { type ClientSession, type Types } from "mongoose";
import type { RequestHandler } from "express";
import {
  AcademicSession,
  ClassArm,
  ClassLevel,
  Department,
  Enrollment,
  Subject,
  TeacherAssignment,
} from "../models/academics.model.js";
import Teacher from "../models/teacher.model.js";
import Student from "../models/student.model.js";
import { FeeStructure } from "../models/fees.model.js";
import { ClassOfferings } from "../models/teaching.model.js";
import { School } from "../models/platform.model.js";
import { exposeAccountId } from "../helpers/accountId.js";
import { check, fields, text } from "../helpers/platform.js";
import { escapeRegex, recordId } from "../services/family.service.js";
import {
  audit,
  requireVersion,
  resolveTerm,
  schoolDate,
  validatePlacement,
  writeAcademicContext,
} from "../services/academics.service.js";

export const catalog: RequestHandler = async (_req, res) => {
  const [
    levels,
    arms,
    departments,
    subjects,
    sessions,
    school,
    approvedFeeTermIds,
  ] = await Promise.all([
    ClassLevel.find().sort({ rank: 1, name: 1 }).lean(),
    ClassArm.find().sort({ name: 1 }).lean(),
    Department.find().sort({ name: 1 }).lean(),
    Subject.find().sort({ name: 1 }).lean(),
    AcademicSession.find().sort({ start: -1 }).lean(),
    School.findById("school")
      .select("activeSessionId activeTermId timezone")
      .lean(),
    FeeStructure.distinct("termId", { status: "approved" }),
  ]);
  res.json({
    status: "success",
    data: {
      levels,
      arms,
      departments,
      subjects,
      sessions,
      school,
      approvedFeeTermIds,
    },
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
  departmentId?: mongoose.Types.ObjectId | null;
};

async function updateClassDepartments(
  armIds: Types.ObjectId[],
  department: { _id: Types.ObjectId; name: string } | null,
  sessionId: Types.ObjectId | null | undefined,
  session: ClientSession,
) {
  const armId = { $in: armIds };
  const departmentName = department?.name ?? "";
  let studentIds: Types.ObjectId[] = [];
  if (sessionId) {
    const scope = { sessionId, armId };
    studentIds = await Enrollment.distinct("studentId", scope).session(session);
    await Enrollment.updateMany(
      scope,
      { departmentId: department?._id ?? null, departmentName },
      { session },
    );
  }
  await Student.updateMany(
    { $or: [{ _id: { $in: studentIds } }, { armId }] },
    { department: departmentName },
    { session },
  );
}

export function saveCatalog(kind: Kind): RequestHandler {
  return async (req, res) => {
    const extras = {
      levels: ["usesDepartments", "rank"],
      classes: ["levelId", "departmentId"],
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
      const school = await writeAcademicContext(session);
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
        const { usesDepartments } = req.body;
        const rank = req.body.rank;
        check(Number.isSafeInteger(rank) && rank > 0, "Enter a positive whole-number class level order");
        check(
          !(await ClassLevel.exists({ _id: { $ne: id }, rank }).session(session)),
          "Another class level already uses this order",
          409,
        );
        if (
          before &&
          "usesDepartments" in before &&
          before.usesDepartments !== usesDepartments
        ) {
          check(
            !(await ClassArm.exists({
              levelId: before._id,
              active: true,
              departmentId: usesDepartments ? null : { $ne: null },
            }).session(session)),
            "Deactivate conflicting class arms before changing how this level uses departments",
            409,
          );
        }
        extra = { usesDepartments, rank };
      } else if (kind === "classes") {
        const levelId = recordId(req.body.levelId);
        const previousLevel =
          before && "levelId" in before ? String(before.levelId) : null;
        check(
          !id || previousLevel === String(levelId),
          "Create a new class to use a different level",
        );
        const level = await ClassLevel.findOne({
          _id: levelId,
          ...(active ? { active: true } : {}),
        })
          .session(session)
          .lean();
        check(level, "Select an available class level", 409);
        const departmentId = req.body.departmentId
          ? recordId(req.body.departmentId)
          : null;
        const needsDesignation =
          active || !before || Boolean(before.departmentId);
        check(
          level.usesDepartments
            ? !needsDesignation || departmentId
            : !departmentId,
          level.usesDepartments
            ? "Select a department for this class"
            : "This level does not use departments",
          409,
        );
        const department = departmentId
          ? await Department.findOne({
              _id: departmentId,
              levelIds: levelId,
              ...(active ? { active: true } : {}),
            })
              .session(session)
              .lean()
          : null;
        check(
          !departmentId || department,
          "Choose a department available for this level",
          409,
        );
        extra = { levelId, departmentId };
        if (id && (department || !level.usesDepartments)) {
          await updateClassDepartments(
            [id],
            department,
            school.activeSessionId,
            session,
          );
        }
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
        if (id) {
          check(
            !(await ClassArm.exists({
              departmentId: id,
              active: true,
              ...(active ? { levelId: { $nin: levelIds } } : {}),
            }).session(session)),
            "Update the active classes using this department first",
            409,
          );
          if (before?.name !== name) {
            const arms = await ClassArm.find({ departmentId: id })
              .select("_id")
              .session(session)
              .lean();
            if (arms.length) {
              await updateClassDepartments(
                arms.map(({ _id }) => _id),
                { _id: id, name },
                school.activeSessionId,
                session,
              );
            }
          }
        }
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

async function catalogReference(
  kind: Kind,
  item: CatalogRecord,
  session: ClientSession,
) {
  const id = item._id;
  if (kind === "subjects") {
    if (await ClassOfferings.exists({ "subjects.subjectId": id }).session(session))
      return "class subject offerings";
    if (await TeacherAssignment.exists({ subjectId: id }).session(session))
      return "teacher assignments";
    if (await Teacher.exists({ subjects: id }).session(session))
      return "teacher records";
    return undefined;
  }

  const field = {
    levels: "levelId",
    classes: "armId",
    departments: "departmentId",
  }[kind];
  const reference = { [field]: id };
  if (
    await Enrollment.exists({
      $or: [reference, { [`promotion.${field}`]: id }],
    }).session(session)
  )
    return "student enrollments or promotion decisions";
  if (await FeeStructure.exists(reference).session(session))
    return "fee structures";

  if (kind === "levels") {
    if (await ClassArm.exists({ levelId: id }).session(session))
      return "classes";
    if (await Department.exists({ levelIds: id }).session(session))
      return "departments";
    const className = new RegExp(`^${escapeRegex(item.name)}$`, "i");
    if (
      await Student.exists({
        $or: [{ levelId: id }, { levelId: null, class: className }],
      }).session(session)
    )
      return "student records";
  } else if (kind === "classes") {
    if (await TeacherAssignment.exists({ armId: id }).session(session))
      return "teacher assignments";
    if (await Teacher.exists({ assignedClass: id }).session(session))
      return "teacher records";
    if (await Student.exists({ armId: id }).session(session))
      return "student records";
    const level = item.levelId
      ? await ClassLevel.findById(item.levelId)
          .select("name")
          .session(session)
          .lean()
      : null;
    if (level) {
      const className = new RegExp(
        `^${escapeRegex(`${level.name} ${item.name}`)}$`,
        "i",
      );
      if (
        await Student.exists({ armId: null, class: className }).session(session)
      )
        return "student records";
    }
  } else {
    if (await ClassArm.exists({ departmentId: id }).session(session))
      return "classes";
    const department = new RegExp(`^${escapeRegex(item.name)}$`, "i");
    if (await Student.exists({ department }).session(session))
      return "student records";
  }
  return undefined;
}

export function deleteCatalog(kind: Kind): RequestHandler {
  return async (req, res) => {
    const id = recordId(req.params.id);
    fields(req.body, ["version"]);
    const Model = catalogs[kind] as unknown as mongoose.Model<CatalogRecord>;
    await mongoose.connection.transaction(async (session) => {
      await writeAcademicContext(session);
      const item = await Model.findById(id).session(session).lean();
      check(item, "Record not found", 404);
      requireVersion(req.body.version, item.__v ?? 0);
      const reference = await catalogReference(kind, item, session);
      check(
        !reference,
        `This record is used by ${reference}. Mark it inactive to retire it.`,
        409,
      );
      await Model.deleteOne({ _id: id }).session(session);
      await audit(session, req.admin!, "academic record deleted", kind, id, {
        before: item,
      });
    });
    res.json({ status: "success" });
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
    .select("email teacherID customId")
    .lean();
  const teachersById = new Map(
    teachers.map((teacher) => [
      String(teacher._id),
      exposeAccountId(teacher, "teacher"),
    ]),
  );
  res.json({
    status: "success",
    data: items.map((item) => {
      const teacher = teachersById.get(String(item.teacherId));
      return {
        ...item,
        teacherEmail: teacher?.email,
        teacherID: teacher?.teacherID,
      };
    }),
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
    const subject =
      subjectId &&
      (await Subject.findOne({ _id: subjectId, active: true })
        .session(session)
        .lean());
    check(
      teacher && (!subjectId || subject),
      "Select an active teacher, class and subject",
      409,
    );
    const { className } = await validatePlacement(
      { levelId: arm?.levelId ?? armId, armId: arm ? armId : null, departmentId: null },
      session,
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
      className,
      teacherName: `${teacher.firstName} ${teacher.lastName}`,
      ...(subject ? { subjectName: subject.name } : {}),
    }).save({ session });
    await validateTimetable({sessionId,termId}, session);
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
