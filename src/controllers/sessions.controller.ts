import mongoose, { type ClientSession } from "mongoose";
import type { RequestHandler } from "express";
import {
  AcademicSession,
  ClassArm,
  ClassLevel,
  Department,
  Enrollment,
  SessionRollover,
  TeacherAssignment,
} from "../models/academics.model.js";
import { FeeStructure } from "../models/fees.model.js";
import { School } from "../models/platform.model.js";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import { check, fields, hashToken, text } from "../helpers/platform.js";
import { recordId } from "../services/family.service.js";
import { assessTermFees } from "../services/fee-assessments.service.js";
import { publishRealtime } from "../services/realtime.service.js";
import {
  audit,
  dateOnly,
  parseTerms,
  placementInput,
  requireVersion,
  resolveTerm,
  schoolDate,
  validatePlacement,
  writeAcademicContext,
} from "../services/academics.service.js";

export const saveSession: RequestHandler = async (req, res) => {
  fields(req.body, ["name", "start", "end", "terms", "version"]);
  const name = text(req.body.name, "Session name");
  const start = dateOnly(req.body.start, "Session start");
  const end = dateOnly(req.body.end, "Session end");
  check(start <= end, "Session start must come before its end");
  const terms = parseTerms(req.body.terms, start, end);
  const id = req.params.id ? recordId(req.params.id) : null;
  const result = await mongoose.connection.transaction(async (session) => {
    const school = await writeAcademicContext(session);
    const before =
      id && (await AcademicSession.findById(id).session(session).lean());
    check(!id || before, "Session not found", 404);
    check(
      !(await AcademicSession.exists({
        ...(id ? { _id: { $ne: id } } : {}),
        start: { $lte: end },
        end: { $gte: start },
      }).session(session)),
      "Academic sessions cannot overlap",
      409,
    );
    const changes = { name, key: name.toLowerCase(), start, end, terms };
    if (before) {
      requireVersion(req.body.version, before.revision);
      check(before.status !== "closed", "Closed sessions are read-only", 409);
      // Development: allow changing an active session's start date.
      // check(
      //   before.status !== "active" || before.start === start,
      //   "The active session's start date is fixed",
      //   409,
      // );
      const today = schoolDate(school.timezone ?? "Africa/Lagos");
      if (before.status === "active") {
        check(
          terms.every((entry) => entry._id || entry.start > today),
          "New terms in an active session must start in the future",
          409,
        );
      }
      check(
        terms.every(
          (entry) =>
            !entry._id || before.terms.some((old) => old._id.equals(entry._id)),
        ),
        "One of the terms does not belong to this session",
        409,
      );
      for (const old of before.terms) {
        const changed = terms.find((entry) => old._id.equals(entry._id));
        // const usedForFees = await FeeStructure.exists({
        //   sessionId: before._id,
        //   termId: old._id,
        //   status: { $in: ["approved", "superseded"] },
        // }).session(session);
        // Development: allow editing term dates and names after they start or
        // have approved fees. Restore this lock before production.
        // if (
        //   old.start <= today ||
        //   school.activeTermId?.equals(old._id) ||
        //   usedForFees
        // ) {
        //   check(
        //     changed &&
        //       changed.name === old.name &&
        //       changed.start === old.start &&
        //       changed.end === old.end,
        //     `${old.name} is locked by its dates, active status or approved fees`,
        //     409,
        //   );
        // }
        if (changed && old.start <= today) {
          const historical = (
            entries: {
              kind: string;
              name: string;
              start: string;
              end: string;
            }[],
          ) =>
            entries
              .filter((entry) => entry.start <= today)
              .map(({ kind, name, start, end }) =>
                JSON.stringify([kind, name, start, end]),
              )
              .sort();
          check(
            JSON.stringify(historical(old.calendar ?? [])) ===
              JSON.stringify(historical(changed.calendar)),
            `Past and ongoing calendar entries in ${old.name} are read-only`,
            409,
          );
        }
        if (!changed) {
          const hasAssignment = await TeacherAssignment.exists({
            termId: old._id,
          }).session(session);
          const hasFees = await FeeStructure.exists({
            termId: old._id,
          }).session(session);
          check(
            !hasAssignment && !hasFees,
            "Remove assignments and fees before removing an unused term",
            409,
          );
        }
      }
    } else {
      check(
        terms.every((term) => !term._id),
        "New terms receive their IDs when saved",
      );
    }
    const updated = before
      ? await AcademicSession.findByIdAndUpdate(
          before._id,
          { $set: changes, $inc: { revision: 1 } },
          { session, returnDocument: "after", runValidators: true },
        ).lean()
      : (await new AcademicSession(changes).save({ session })).toObject();
    check(updated, "Unable to save academic session", 500);
    await audit(
      session,
      req.admin!,
      before ? "academic session updated" : "academic session created",
      "academic session",
      updated._id,
      { before, after: updated },
    );
    return updated;
  });
  res.status(id ? 200 : 201).json({ status: "success", data: result });
};

export const activateTerm: RequestHandler = async (req, res) => {
  fields(req.body, ["sessionId", "termId"]);
  const sessionId = recordId(req.body.sessionId);
  const termId = recordId(req.body.termId);
  await mongoose.connection.transaction(async (session) => {
    const school = await writeAcademicContext(session);
    const { academicSession, term } = await resolveTerm(
      sessionId,
      termId,
      session,
    );
    if (
      school.activeSessionId?.equals(sessionId) &&
      school.activeTermId?.equals(termId)
    )
      return;
    const today = schoolDate(school.timezone ?? "Africa/Lagos");
    check(
      term.start <= today && term.end >= today,
      "Activate a term whose dates include today",
      409,
    );
    check(
      academicSession.status !== "closed",
      "Closed sessions cannot be activated",
      409,
    );
    if (school.activeSessionId) {
      check(
        school.activeSessionId.equals(sessionId),
        "Use session rollover to activate a different session",
        409,
      );
      const previousIndex = academicSession.terms.findIndex((entry) =>
        entry._id.equals(school.activeTermId),
      );
      check(
        previousIndex >= 0 &&
          academicSession.terms[previousIndex + 1]?._id.equals(termId),
        "Activate the next configured term in order",
        409,
      );
    }
    check(
      await FeeStructure.exists({
        sessionId,
        termId,
        status: "approved",
      }).session(session),
      "Approve a fee structure for this term before activating it",
      409,
    );
    await AcademicSession.updateOne(
      { _id: sessionId },
      { $set: { status: "active" }, $inc: { revision: 1 } },
      { session },
    );
    await School.updateOne(
      { _id: "school" },
      {
        $set: { activeSessionId: sessionId, activeTermId: termId },
        $inc: { revision: 1 },
      },
      { session },
    );
    const feesAssessed = await assessTermFees(sessionId, termId, session);
    await audit(
      session,
      req.admin!,
      "academic term activated",
      "academic session",
      sessionId,
      {
        before: {
          sessionId: school.activeSessionId,
          termId: school.activeTermId,
        },
        after: { sessionId, termId },
        feesAssessed,
      },
    );
  });
  res.json({ status: "success" });
};

async function eligibleStudents(session: ClientSession | null = null) {
  return Student.find({ status: { $in: ["active", "suspended"] } })
    .select(
      "firstName lastName email StudentID studentID status class levelId armId department",
    )
    .sort({ _id: 1 })
    .session(session)
    .lean();
}

async function placementCatalog(session: ClientSession | null = null) {
  const levels = await ClassLevel.find({ active: true })
    .session(session)
    .lean();
  const arms = await ClassArm.find({ active: true }).session(session).lean();
  const departments = await Department.find({ active: true })
    .session(session)
    .lean();
  return { levels, arms, departments };
}

function missingPlacement(
  student: { class?: string | null; department?: string | null },
  enrollment: {
    levelId: mongoose.Types.ObjectId;
    armId?: mongoose.Types.ObjectId | null;
    departmentId?: mongoose.Types.ObjectId | null;
    className?: string | null;
  } | null,
  catalog: Awaited<ReturnType<typeof placementCatalog>>,
) {
  if (!enrollment) return ["Current session placement"];
  const level = catalog.levels.find(({ _id }) =>
    _id.equals(enrollment.levelId),
  );
  if (!level) return ["Class level"];
  const missing = [];
  if (!student.class?.trim() || !enrollment.className?.trim())
    missing.push("Class");
  const arms = catalog.arms.filter(({ levelId }) => levelId.equals(level._id));
  const arm = arms.find(({ _id }) => _id.equals(enrollment.armId));
  if ((level.usesDepartments || arms.length || enrollment.armId) && !arm) {
    missing.push("Class arm");
  }
  if (
    level.usesDepartments &&
    (!student.department?.trim() ||
      !catalog.departments.some(
        ({ _id, levelIds, name }) =>
          _id.equals(arm?.departmentId) &&
          _id.equals(enrollment.departmentId) &&
          name === student.department &&
          levelIds.some((id) => id.equals(level._id)),
      ))
  ) {
    missing.push("Department");
  }
  if (
    !level.usesDepartments &&
    (enrollment.departmentId || student.department)
  ) {
    missing.push("Department");
  }
  return missing;
}

export const enrollmentRoster: RequestHandler = async (req, res) => {
  const school = await School.findById("school").lean();
  check(school?.activeSessionId, "Activate a session first", 409);
  const [students, enrollments] = await Promise.all([
    eligibleStudents(),
    Enrollment.find({ sessionId: school.activeSessionId }).lean(),
  ]);
  const byStudent = new Map(
    enrollments.map((entry) => [String(entry.studentId), entry]),
  );
  if (req.query.needsPlacement === "true") {
    const catalog = await placementCatalog();
    const data = students
      .filter((student) => student.status === "active")
      .map((student) => {
        const enrollment = byStudent.get(String(student._id)) ?? null;
        const level = catalog.levels.find(
          ({ _id, name }) =>
            _id.equals(enrollment?.levelId ?? student.levelId) ||
            (!enrollment && !student.levelId && name === student.class),
        );
        return {
          ...student,
          levelId: level?._id,
          enrollment,
          missing: missingPlacement(student, enrollment, catalog),
        };
      })
      .filter(({ missing }) => missing.length);
    res.json({ status: "success", data });
    return;
  }
  res.json({
    status: "success",
    data: students.map((student) => ({
      ...student,
      enrollment: byStudent.get(String(student._id)) ?? null,
    })),
  });
};

export const placeStudent: RequestHandler = async (req, res) => {
  fields(req.body, ["studentId", "levelId", "armId", "departmentId"]);
  const studentId = recordId(req.body.studentId);
  const placement = placementInput(req.body);
  const data = await mongoose.connection.transaction(async (session) => {
    const school = await writeAcademicContext(session);
    check(
      school.activeSessionId && school.activeTermId,
      "Activate a session and term first",
      409,
    );
    const student = await Student.findOne({
      _id: studentId,
      status: { $in: ["active", "suspended"] },
    })
      .select("class department")
      .session(session)
      .lean();
    check(student, "Student is unavailable", 409);
    const existing = await Enrollment.findOne({
      sessionId: school.activeSessionId,
      studentId,
    }).session(session);
    if (existing) {
      check(
        missingPlacement(student, existing, await placementCatalog(session))
          .length,
        "The student is already placed in this session",
        409,
      );
    }
    const target = await validatePlacement(placement, session);
    const before = existing?.toObject();
    const enrollment =
      existing ??
      new Enrollment({
        studentId,
        sessionId: school.activeSessionId,
        termId: school.activeTermId,
      });
    enrollment.set(target);
    await enrollment.save({ session });
    await Student.updateOne(
      { _id: studentId },
      {
        class: target.className,
        levelId: target.levelId,
        armId: target.armId,
        department: target.departmentName,
      },
      { session },
    );
    await assessTermFees(school.activeSessionId, school.activeTermId, session, {
      studentId,
    });
    await audit(
      session,
      req.admin!,
      existing ? "student placement completed" : "student placed",
      "enrollment",
      enrollment._id,
      { ...(before ? { before } : {}), after: enrollment.toObject() },
    );
    return { enrollment, created: !existing };
  });
  res
    .status(data.created ? 201 : 200)
    .json({ status: "success", data: data.enrollment });
};

export const setPromotion: RequestHandler = async (req, res) => {
  fields(req.body, ["levelId", "armId", "departmentId", "decision", "reason"]);
  const placement = placementInput(req.body);
  const id = recordId(req.params.id);
  const decision: unknown = req.body.decision;
  check(
    decision === "promote" || decision === "repeat",
    "Choose promote or repeat",
  );
  const reason = text(req.body.reason, "Reason", 500);
  await mongoose.connection.transaction(async (session) => {
    const school = await writeAcademicContext(session);
    check(school.activeSessionId, "Activate a session first", 409);
    const enrollment = await Enrollment.findOne({
      _id: id,
      sessionId: school.activeSessionId,
    })
      .session(session)
      .lean();
    check(
      enrollment,
      "Only enrollments in the current session can be updated",
      409,
    );
    const { levelId, armId, departmentId } = await validatePlacement(
      placement,
      session,
    );
    check(
      decision === "repeat"
        ? enrollment.levelId.equals(levelId)
        : !enrollment.levelId.equals(levelId),
      decision === "repeat"
        ? "Repeating students must stay in the same level"
        : "Choose a different level for promotion",
    );
    const promotion = {
      levelId,
      armId,
      departmentId,
      decision,
      reason,
      actorId: req.admin!,
    };
    await Enrollment.updateOne({ _id: id }, { promotion }, { session });
    await audit(
      session,
      req.admin!,
      "student progression recorded",
      "enrollment",
      id,
      { before: enrollment.promotion, after: promotion },
    );
  });
  res.json({ status: "success" });
};

async function rolloverPlan(
  fromId: mongoose.Types.ObjectId,
  toId: mongoose.Types.ObjectId,
  session: ClientSession,
) {
  const school = await School.findById("school").session(session).lean();
  const from = await AcademicSession.findById(fromId).session(session).lean();
  const to = await AcademicSession.findById(toId).session(session).lean();
  check(
    from &&
      to &&
      school &&
      school.activeSessionId?.equals(fromId) &&
      from.status === "active" &&
      to.status === "planned" &&
      to.start > from.end,
    "Choose the active session and a later planned session",
    409,
  );
  const final = from.terms.at(-1);
  const first = to.terms[0];
  check(final && first, "Both sessions need configured terms", 409);
  const blockers: string[] = [];
  const today = schoolDate(school.timezone ?? "Africa/Lagos");
  if (!school.activeTermId?.equals(final._id))
    blockers.push("Activate the source session's final term first.");
  if (today <= final.end) blockers.push(`The final term ends on ${final.end}.`);
  if (today > first.end)
    blockers.push("The planned session's first term has already ended.");
  if (
    !(await FeeStructure.exists({
      sessionId: toId,
      termId: first._id,
      status: "approved",
    }).session(session))
  )
    blockers.push("Approve a fee structure for the new session's first term.");
  const students = await eligibleStudents(session);
  const enrollments = await Enrollment.find({ sessionId: fromId })
    .session(session)
    .lean();
  const levels = new Map(
    (await ClassLevel.find({ active: true }).session(session).lean()).map(
      (level) => [String(level._id), level],
    ),
  );
  const arms = new Map(
    (await ClassArm.find({ active: true }).session(session).lean()).map(
      (arm) => [String(arm._id), arm],
    ),
  );
  const levelsWithArms = new Set(
    [...arms.values()].map((arm) => String(arm.levelId)),
  );
  const departments = new Map(
    (await Department.find({ active: true }).session(session).lean()).map(
      (department) => [String(department._id), department],
    ),
  );
  const roster = new Map(
    enrollments.map((entry) => [String(entry.studentId), entry]),
  );
  const moves = [];
  for (const student of students) {
    const enrollment = roster.get(String(student._id));
    const promotion = enrollment?.promotion;
    const name = `${student.firstName} ${student.lastName}`;
    if (!enrollment || !promotion) {
      blockers.push(
        `${name}: ${enrollment ? "record a promotion or repeat decision" : "place this student in the current session"}.`,
      );
      continue;
    }
    const level = levels.get(String(promotion.levelId));
    const arm = arms.get(String(promotion.armId));
    const department = level?.usesDepartments
      ? departments.get(String(arm?.departmentId))
      : undefined;
    if (
      !level ||
      (promotion.armId
        ? !arm?.levelId.equals(level._id)
        : level.usesDepartments || levelsWithArms.has(String(level._id))) ||
      (level.usesDepartments &&
        !department?.levelIds.some((levelId) => levelId.equals(level._id)))
    ) {
      blockers.push(
        `${name}: the selected progression placement is unavailable.`,
      );
      continue;
    }
    moves.push({
      studentId: student._id,
      name,
      fromClass: enrollment.className,
      className: arm ? `${level.name} ${arm.name}` : level.name,
      departmentName: department ? department.name : "",
      levelId: level._id,
      armId: arm?._id ?? null,
      departmentId: department ? department._id : null,
      decision: promotion.decision,
    });
  }
  const preview = hashToken(JSON.stringify({ from, to, moves, blockers }));
  const studentsById = new Map(
    students.map((student) => [String(student._id), student]),
  );
  return {
    preview,
    blockers,
    moves: moves.map((move) => {
      const student = studentsById.get(String(move.studentId));
      return {
        ...move,
        studentCode: student?.StudentID ?? student?.studentID,
        email: student?.email,
      };
    }),
    termId: first._id,
    fromSessionId: fromId,
    toSessionId: toId,
  };
}

export const previewRollover: RequestHandler = async (req, res) => {
  fields(req.body, ["fromSessionId", "toSessionId"]);
  const fromId = recordId(req.body.fromSessionId);
  const toId = recordId(req.body.toSessionId);
  const plan = await mongoose.connection.transaction((session) =>
    rolloverPlan(fromId, toId, session),
  );
  res.json({ status: "success", data: plan });
};

export const executeRollover: RequestHandler = async (req, res) => {
  fields(req.body, ["fromSessionId", "toSessionId", "preview"]);
  const fromId = recordId(req.body.fromSessionId);
  const toId = recordId(req.body.toSessionId);
  const preview = text(req.body.preview, "Confirmation preview", 64);
  const result = await mongoose.connection.transaction(async (session) => {
    await writeAcademicContext(session);
    const prior = await SessionRollover.findOne({ fromSessionId: fromId })
      .session(session)
      .lean();
    if (prior) {
      check(
        prior.toSessionId.equals(toId) && prior.preview === preview,
        "This session has already been rolled over",
        409,
      );
      return prior;
    }
    const plan = await rolloverPlan(fromId, toId, session);
    check(
      plan.preview === preview,
      "The rollover plan changed. Preview it again.",
      409,
    );
    check(
      !plan.blockers.length,
      "Resolve the blockers in the rollover preview first",
      409,
    );
    if (plan.moves.length) {
      await Enrollment.insertMany(
        plan.moves.map(
          ({
            studentId,
            levelId,
            armId,
            departmentId,
            className,
            departmentName,
          }) => ({
            studentId,
            levelId,
            armId,
            departmentId,
            className,
            departmentName,
            sessionId: toId,
            termId: plan.termId,
          }),
        ),
        { session },
      );
      await Student.bulkWrite(
        plan.moves.map(
          ({ studentId, levelId, armId, className, departmentName }) => ({
            updateOne: {
              filter: { _id: studentId },
              update: {
                $set: {
                  class: className,
                  levelId,
                  armId,
                  department: departmentName,
                },
                $inc: { __v: 1 },
              },
            },
          }),
        ),
        { session },
      );
    }
    await AcademicSession.updateOne(
      { _id: fromId },
      { $set: { status: "closed" }, $inc: { revision: 1 } },
      { session },
    );
    await AcademicSession.updateOne(
      { _id: toId },
      { $set: { status: "active" }, $inc: { revision: 1 } },
      { session },
    );
    await School.updateOne(
      { _id: "school" },
      {
        $set: { activeSessionId: toId, activeTermId: plan.termId },
        $inc: { revision: 1 },
      },
      { session },
    );
    const feesAssessed = await assessTermFees(toId, plan.termId, session);
    const rollover = await new SessionRollover({
      fromSessionId: fromId,
      toSessionId: toId,
      preview,
      moved: plan.moves.length,
      actorId: req.admin!,
    }).save({ session });
    await audit(
      session,
      req.admin!,
      "academic session rolled over",
      "rollover",
      rollover._id,
      {
        before: { sessionId: fromId },
        after: { sessionId: toId, termId: plan.termId },
        moved: plan.moves.length,
        feesAssessed,
      },
    );
    return rollover;
  });
  const priorStudentIds = await Enrollment.distinct("studentId", { sessionId: fromId });
  const [parents, teacherIds] = await Promise.all([
    priorStudentIds.length
      ? Parent.find({ status: "active", children: { $in: priorStudentIds } }).select("_id").lean()
      : Promise.resolve([]),
    TeacherAssignment.distinct("teacherId", { sessionId: fromId }),
  ]);
  const event = { type: "class-context-changed" };
  for (const parent of parents) publishRealtime("parent", String(parent._id), event);
  for (const teacherId of teacherIds) publishRealtime("teacher", String(teacherId), event);
  res.json({ status: "success", data: result });
};
