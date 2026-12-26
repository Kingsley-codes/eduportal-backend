import type { RequestHandler } from "express";
import { v2 as cloudinary } from "cloudinary";
import mongoose, { type ClientSession, type Types } from "mongoose";
import { check, fields, text } from "../helpers/platform.js";
import { Enrollment, TeacherAssignment } from "../models/academics.model.js";
import {
  ClassMessage,
  ClassNotice,
  TeacherNote,
} from "../models/class-communication.model.js";
import Parent from "../models/parent.model.js";
import { School } from "../models/platform.model.js";
import Student from "../models/student.model.js";
import Teacher from "../models/teacher.model.js";
import { AttendanceRegister } from "../models/teaching.model.js";
import { FeeAssessment, FeeLedgerEntry } from "../models/fees.model.js";
import { CourseworkScore, CourseworkSubmission, Scorebook } from "../models/coursework.model.js";
import { netPaidForAssessment } from "../services/fee-assessments.service.js";
import { configurePrivateMedia } from "../services/media.service.js";
import {
  resolveTerm,
  writeAcademicContext,
} from "../services/academics.service.js";
import { recordId } from "../services/family.service.js";
import { publishRealtime } from "../services/realtime.service.js";
import { PushSubscription } from "../models/push-subscription.model.js";
import { sendClassPush } from "../services/push.service.js";
import {
  classRoster,
  teacherAudit,
  teachingContext,
  teachingRoster,
} from "../services/teaching.service.js";

export const readTeacherNotes: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  const roster = await teachingRoster(context);
  const notes = await TeacherNote.find({
    ...context.scope,
    studentId: { $in: roster.map(({ studentId }) => studentId) },
    ...(context.subjectId
      ? { subjectId: context.subjectId, teacherId: req.teacher }
      : {}),
  })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  res.json({ status: "success", data: notes });
};

export const createTeacherNote: RequestHandler = async (req, res) => {
  fields(req.body, ["studentId", "body"]);
  const studentId = recordId(req.body.studentId);
  const body = text(req.body.body, "Note", 2000);
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session);
    check(context.subjectId, "Choose a subject teaching assignment", 403);
    const roster = await teachingRoster(context, session);
    check(
      roster.some((item) => item.studentId.equals(studentId)),
      "Student unavailable in this subject",
      404,
    );
    const [note] = await TeacherNote.create(
      [
        {
          ...context.scope,
          studentId,
          subjectId: context.subjectId,
          teacherId: req.teacher!,
          teacherName: context.assignment.teacherName,
          subjectName: context.assignment.subjectName ?? "Subject",
          body,
        },
      ],
      { session },
    );
    await teacherAudit(
      session,
      req.teacher!,
      "student note sent",
      "student note",
      note!._id,
      { studentId },
    );
  });
  res.status(201).json({ status: "success" });
};

export const replyTeacherNote: RequestHandler = async (req, res) => {
  fields(req.body, ["body"]);
  const body = text(req.body.body, "Message", 2000);
  const note = await TeacherNote.findById(recordId(req.params.noteId));
  check(note, "Teacher conversation not found", 404);
  const context = await teachingContext(req);
  check(context.scope.sessionId.equals(note.sessionId) && context.scope.termId.equals(note.termId) && context.scope.armId.equals(note.armId), "Teacher conversation unavailable", 404);
  const roster = await teachingRoster(context);
  check(roster.some(({ studentId }) => studentId.equals(note.studentId)), "Student unavailable in this class", 404);
  if (context.subjectId) check(context.subjectId.equals(note.subjectId) && String(req.teacher) === String(note.teacherId), "Teacher conversation unavailable", 404);
  else check(!context.subjectId, "Teacher conversation unavailable", 404);
  note.replies.push({ teacherId: req.teacher!, teacherName: context.assignment.teacherName, body, createdAt: new Date() });
  await note.save();
  const classTeacher = await TeacherAssignment.findOne({ ...context.scope, subjectId: null, current: true }).select("teacherId").lean();
  publishRealtime("teacher", String(note.teacherId), { type: "teacher-note", noteId: String(note._id) });
  if (classTeacher) publishRealtime("teacher", String(classTeacher.teacherId), { type: "teacher-note", noteId: String(note._id) });
  res.status(201).json({ status: "success", data: note });
};

export const openScopedStudent: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  const id = recordId(req.params.studentId);
  const roster = await teachingRoster(context);
  const rosterStudent = roster.find(({ studentId }) =>
    studentId.equals(id),
  );
  check(rosterStudent, "Student unavailable in this class", 404);
  const [student, enrollment, attendance, assessment, family] = await Promise.all([
    Student.findById(id).select("firstName lastName email StudentID studentID profilePhoto contact secondContact").lean(),
    Enrollment.findById(rosterStudent.enrollmentId).select("departmentName className").lean(),
    AttendanceRegister.find({ ...context.scope, subjectId: context.subjectId ?? null, "entries.studentId": id }).select("date entries").lean(),
    FeeAssessment.findOne({ studentId: id, sessionId: context.scope.sessionId, termId: context.scope.termId, status: "configured" }).lean(),
    Parent.find({ status: "active", children: id }).select("firstName lastName email phone").lean(),
  ]);
  const ledger = assessment ? await FeeLedgerEntry.find({ assessmentId: assessment._id, status: "successful" }).select("kind amountKobo status").lean() : [];
  const feePaidKobo = assessment ? netPaidForAssessment(assessment.totalKobo, ledger) : 0;
  const subjectBooks = context.subjectId ? await Scorebook.find({ ...context.scope, subjectId: context.subjectId }).select("_id components").lean() : [];
  const bookIds = subjectBooks.map(({ _id }) => _id);
  const [submissions, scores] = bookIds.length ? await Promise.all([
    CourseworkSubmission.countDocuments({ studentId: id, bookId: { $in: bookIds } }),
    CourseworkScore.countDocuments({ enrollmentId: rosterStudent.enrollmentId, bookId: { $in: bookIds } }),
  ]) : [0, 0];
  const classTeacher = context.subjectId ? await TeacherAssignment.findOne({ ...context.scope, subjectId: null, current: true }).select("teacherId teacherName").lean() : null;
  const classTeacherAccount = classTeacher ? await Teacher.findById(classTeacher.teacherId).select("email").lean() : null;
  const attendanceCount = attendance.reduce((result, register) => {
    const entry = register.entries.find((item) => item.studentId.equals(id));
    return { total: result.total + (entry ? 1 : 0), present: result.present + (entry?.present ? 1 : 0) };
  }, { total: 0, present: 0 });
  const familyContacts = family.map((parent) => ({ parentId: String(parent._id), name: `${parent.firstName} ${parent.lastName}`, email: parent.email, phone: parent.phone }));
  let photoUrl: string | undefined;
  if (student?.profilePhoto?.publicId) {
    configurePrivateMedia();
    photoUrl = cloudinary.utils.private_download_url(
      student.profilePhoto.publicId,
      student.profilePhoto.format ?? "jpg",
      { type: "authenticated", resource_type: "image", expires_at: Math.floor(Date.now() / 1000) + 60 },
    );
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    status: "success",
    data: {
      studentId: String(id),
      name: student ? `${student.firstName} ${student.lastName}` : rosterStudent.name,
      email: student?.email ?? rosterStudent.email,
      admissionNumber: student?.StudentID ?? student?.studentID ?? rosterStudent.admissionNumber,
      className: enrollment?.className,
      department: enrollment?.departmentName,
      photoUrl,
      attendance: attendanceCount,
      fee: assessment ? { paidKobo: feePaidKobo, totalKobo: assessment.totalKobo, status: feePaidKobo >= assessment.totalKobo ? "paid" : feePaidKobo > 0 ? "partial" : "unpaid" } : null,
      family: familyContacts,
      work: context.subjectId ? { submitted: submissions, scored: scores } : undefined,
      classTeacher: classTeacher ? { id: String(classTeacher.teacherId), name: classTeacher.teacherName, email: classTeacherAccount?.email } : undefined,
    },
  });
};

export const listClassContacts: RequestHandler = async (req, res) => {
  const context = await teachingContext(req, undefined, true);
  const roster = await classRoster(context);
  const parents = await Parent.find({
    status: "active",
    children: { $in: roster.map(({ studentId }) => studentId) },
  })
    .select("firstName lastName children")
    .lean();
  res.json({
    status: "success",
    data: parents.flatMap((parent) =>
      roster
        .filter(({ studentId }) =>
          parent.children.some((id) => id.equals(studentId)),
        )
        .map((student) => ({
          parentId: parent._id,
          studentId: student.studentId,
          student: student.name,
          name: `${parent.firstName} ${parent.lastName}`,
        })),
    ),
  });
};

async function teacherThread(
  req: Parameters<RequestHandler>[0],
  session?: ClientSession,
) {
  const context = await teachingContext(req, session, true);
  const studentId = recordId(req.params.studentId);
  const parentId = recordId(req.params.parentId);
  const roster = await classRoster(context, session);
  check(
    roster.some((item) => item.studentId.equals(studentId)) &&
      (await Parent.exists({
        _id: parentId,
        status: "active",
        children: studentId,
      }).session(session ?? null)),
    "Conversation unavailable",
    404,
  );
  return {
    ...context.scope,
    assignmentId: context.assignment._id,
    studentId,
    parentId,
  };
}

async function parentChildren(
  parentId: Types.ObjectId,
  session?: ClientSession,
) {
  const parent = await Parent.findOne({ _id: parentId, status: "active" })
    .select("children")
    .session(session ?? null)
    .lean();
  check(parent, "Parent account unavailable", 403);
  const students = await Student.find({
    _id: { $in: parent.children },
    status: { $in: ["active", "suspended"] },
  })
    .select("firstName lastName")
    .session(session ?? null)
    .lean();
  return students;
}

async function parentContacts(
  parentId: Types.ObjectId,
  session?: ClientSession,
) {
  const school = session
    ? await writeAcademicContext(session)
    : await School.findById("school").lean();
  if (!school?.activeSessionId || !school.activeTermId) return [];
  const { activeSessionId: sessionId, activeTermId: termId } = school;
  const { academicSession, term } = await resolveTerm(
    sessionId,
    termId,
    session,
  );
  const eligibleTerms = academicSession.terms
    .filter(({ start }) => start <= term.start)
    .map(({ _id }) => _id);
  const students = await parentChildren(parentId, session);
  const enrollments = await Enrollment.find({
    sessionId,
    termId: { $in: eligibleTerms },
    studentId: { $in: students.map(({ _id }) => _id) },
  })
    .session(session ?? null)
    .lean();
  const assignments = await TeacherAssignment.find({
    sessionId,
    termId,
    current: true,
    subjectId: null,
    armId: { $in: enrollments.flatMap(({ armId }) => (armId ? [armId] : [])) },
  })
    .session(session ?? null)
    .lean();
  const active = await Teacher.find({
    _id: { $in: assignments.map(({ teacherId }) => teacherId) },
    status: "active",
  })
    .select("_id")
    .session(session ?? null)
    .lean();
  return enrollments.flatMap(({ armId, studentId }) => {
    const teacher = assignments.find(
      (item) =>
        item.armId.equals(armId) &&
        active.some(({ _id }) => _id.equals(item.teacherId)),
    );
    const student = students.find(({ _id }) => _id.equals(studentId))!;
    return teacher
      ? [
          {
            sessionId,
            termId,
            armId: teacher.armId,
            studentId,
            parentId,
            assignmentId: teacher._id,
            name: teacher.teacherName,
            student: `${student.firstName} ${student.lastName}`,
          },
        ]
      : [];
  });
}

async function parentThread(
  req: Parameters<RequestHandler>[0],
  session?: ClientSession,
) {
  const student = recordId(req.params.studentId);
  const contact = (await parentContacts(req.parent!, session)).find(
    ({ studentId }) => studentId.equals(student),
  );
  check(contact, "Conversation unavailable", 404);
  const { sessionId, termId, armId, assignmentId, studentId, parentId } =
    contact;
  return { sessionId, termId, armId, assignmentId, studentId, parentId };
}

export const listParentContacts: RequestHandler = async (req, res) => {
  const data = await parentContacts(req.parent!);
  res.json({
    status: "success",
    data: data.map(({ studentId, name, student }) => ({
      studentId,
      name,
      student,
    })),
  });
};

export function classConversation(
  side: "teacher" | "parent",
  write = false,
): RequestHandler {
  const thread = side === "teacher" ? teacherThread : parentThread;
  return async (req, res) => {
    if (write) {
      fields(req.body, ["body"]);
      const body = text(req.body.body, "Message", 2000);
      const saved = await mongoose.connection.transaction(async (session) => {
        const scope = await thread(req, session);
        const [message] = await ClassMessage.create(
          [{ ...scope, sender: side, body }],
          { session },
        );
        if (side === "teacher")
          await teacherAudit(
            session,
            req.teacher!,
            "class message sent",
            "class message",
            message!._id,
            { studentId: scope.studentId, parentId: scope.parentId },
          );
        const assignment = await TeacherAssignment.findById(scope.assignmentId).select("teacherId").session(session).lean();
        return { message: message!, scope, teacherId: assignment?.teacherId };
      });
      const event = { type: "class-message", thread: `${saved.scope.studentId}:${saved.scope.parentId}`, message: saved.message };
      publishRealtime("parent", String(saved.scope.parentId), event);
      if (saved.teacherId) publishRealtime("teacher", String(saved.teacherId), event);
      res.status(201).json({ status: "success" });
      return;
    }
    const scope = await thread(req);
    const items = await ClassMessage.find(scope)
      .sort({ createdAt: -1, _id: -1 })
      .limit(100)
      .select("sender body createdAt")
      .lean();
    res.json({ status: "success", data: items.reverse() });
  };
}

export const createClassNotice: RequestHandler = async (req, res) => {
  fields(req.body, ["title", "body", "audience"]);
  const title = text(req.body.title, "Title", 100);
  const body = text(req.body.body, "Notification", 2000);
  const audience: unknown = req.body.audience;
  check(
    audience === "students" || audience === "parents" || audience === "both",
    "Choose who receives the notification",
  );
  const recipients = await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session, true);
    const studentIds = (await classRoster(context, session)).map(
      ({ studentId }) => studentId,
    );
    const parentIds =
      audience === "students"
        ? []
        : await Parent.find({
            status: "active",
            children: { $in: studentIds },
          })
            .select("_id")
            .session(session)
            .lean();
    check(
      studentIds.length && (audience !== "parents" || parentIds.length),
      "No eligible recipients in this class",
      409,
    );
    const [notice] = await ClassNotice.create(
      [
        {
          ...context.scope,
          teacherId: req.teacher!,
          className: context.assignment.className,
          title,
          body,
          audience,
          studentIds,
          parentIds: parentIds.map(({ _id }) => _id),
        },
      ],
      { session },
    );
    await teacherAudit(
      session,
      req.teacher!,
      "class notification sent",
      "class notification",
      notice!._id,
      {
        audience,
        studentCount: studentIds.length,
        parentCount: parentIds.length,
      },
    );
    return { studentIds: studentIds.map(String), parentIds: parentIds.map(({ _id }) => String(_id)) };
  });
  if (audience !== "parents") void sendClassPush("student", recipients.studentIds);
  if (audience !== "students") void sendClassPush("parent", recipients.parentIds);
  res.status(201).json({ status: "success" });
};

export function savePushSubscription(side: "student" | "parent", remove = false): RequestHandler {
  return async (req, res) => {
    const accountId = side === "student" ? req.student! : req.parent!;
    if (remove) {
      fields(req.body, ["endpoint"]);
      const endpoint = text(req.body.endpoint, "Push endpoint", 2000);
      await PushSubscription.deleteOne({ principal: side, accountId, endpoint });
      res.status(204).end();
      return;
    }
    fields(req.body, ["endpoint", "keys"]);
    const endpoint = text(req.body.endpoint, "Push endpoint", 2000);
    const keys = req.body.keys as Record<string, unknown> | undefined;
    check(keys && typeof keys.p256dh === "string" && typeof keys.auth === "string", "Invalid push subscription");
    await PushSubscription.findOneAndUpdate(
      { endpoint },
      { $set: { principal: side, accountId, endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } } },
      { upsert: true, new: true },
    );
    res.status(204).end();
  };
}

export function readClassNotices(
  side: "teacher" | "student" | "parent",
): RequestHandler {
  return async (req, res) => {
    if (side === "teacher") {
      const { scope } = await teachingContext(req, undefined, true);
      const data = await ClassNotice.find(scope)
        .sort({ createdAt: -1 })
        .limit(100)
        .select("className title body audience createdAt")
        .lean();
      res.json({ status: "success", data });
      return;
    }
    const school = await School.findById("school").lean();
    if (!school?.activeSessionId || !school.activeTermId) {
      res.json({ status: "success", data: [] });
      return;
    }
    const studentIds =
      side === "student"
        ? [req.student!]
        : (await parentChildren(req.parent!)).map(({ _id }) => _id);
    const enrollments = await Enrollment.find({
      sessionId: school.activeSessionId,
      studentId: { $in: studentIds },
    }).lean();
    const notices = await ClassNotice.find({
      sessionId: school.activeSessionId,
      termId: school.activeTermId,
      studentIds: { $in: studentIds },
      ...(side === "parent"
        ? { audience: { $in: ["parents", "both"] }, parentIds: req.parent! }
        : { audience: { $in: ["students", "both"] } }),
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const data = notices
      .filter(({ armId, studentIds: recipients }) =>
        enrollments.some(
          (item) =>
            armId.equals(item.armId) &&
            recipients.some((id) => id.equals(item.studentId)),
        ),
      )
      .map(({ _id, className, title, body, createdAt }) => ({
        _id,
        className,
        title,
        body,
        createdAt,
      }));
    res.json({ status: "success", data });
  };
}
