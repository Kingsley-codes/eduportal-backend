import { modelFor } from "../services/accounts.service.js";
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
import { escapeRegex, recordId } from "../services/family.service.js";
import { publishRealtime } from "../services/realtime.service.js";
import { PushSubscription } from "../models/push-subscription.model.js";
import { sendClassPush } from "../services/push.service.js";
import { AccountNotification } from "../models/account-notification.model.js";
import { canEditChatMessage, chatContent } from "../services/chat-content.js";
import {
  classRoster,
  teacherAudit,
  teachingContext,
  teachingRoster,
} from "../services/teaching.service.js";

function checkTeacherThreadSize(messages: Array<{ _id?: unknown; imageData?: string | null }>, replacingId?: string, nextImage?: string, existingImage?: string | null) {
  const currentBytes = messages.reduce((total, message) => total + (String(message._id ?? "") === replacingId ? 0 : Buffer.byteLength(message.imageData ?? "")), 0);
  check(currentBytes + Buffer.byteLength(nextImage ?? "") + Buffer.byteLength(existingImage ?? "") <= 8 * 1024 * 1024, "This teacher conversation has reached its image storage limit", 413);
}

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
  res.json({ status: "success", data: notes.map((note) => ({
    ...note,
    canEdit: String(note.teacherId) === String(req.teacher) && !note.deletedAt && canEditChatMessage(note.createdAt),
    replies: note.replies.map((reply) => ({ ...reply, canEdit: String(reply.teacherId) === String(req.teacher) && !reply.deletedAt && canEditChatMessage(reply.createdAt) })),
  })) });
};

export const createTeacherNote: RequestHandler = async (req, res) => {
  fields(req.body, ["studentId", "body", "imageData"]);
  const studentId = recordId(req.body.studentId);
  const content = chatContent(req.body);
  const note = await mongoose.connection.transaction(async (session) => {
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
          ...content,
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
    return note!;
  });
  const context = await teachingContext(req);
  const classTeacher = await TeacherAssignment.findOne({ ...context.scope, subjectId: null, current: true }).select("teacherId").lean();
  const event = { type: "teacher-note", noteId: String(note._id) };
  publishRealtime("teacher", String(note.teacherId), event);
  if (classTeacher) publishRealtime("teacher", String(classTeacher.teacherId), event);
  res.status(201).json({ status: "success" });
};

export const listTeacherNoteContacts: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  if (context.subjectId) {
    const classTeacher = await TeacherAssignment.findOne({ ...context.scope, subjectId: null, current: true }).select("teacherId teacherName").lean();
    res.json({ status: "success", data: classTeacher ? [{ teacherId: String(classTeacher.teacherId), name: classTeacher.teacherName, role: "Class teacher" }] : [] });
    return;
  }
  const assignments = await TeacherAssignment.find({ ...context.scope, subjectId: { $ne: null }, current: true }).select("teacherId teacherName subjectName").lean();
  const unique = new Map<string, { teacherId: string; name: string; subjects: string[] }>();
  for (const assignment of assignments) {
    const teacherId = String(assignment.teacherId);
    const current = unique.get(teacherId) ?? { teacherId, name: assignment.teacherName, subjects: [] };
    if (assignment.subjectName && !current.subjects.includes(assignment.subjectName)) current.subjects.push(assignment.subjectName);
    unique.set(teacherId, current);
  }
  res.json({ status: "success", data: [...unique.values()].map((item) => ({ ...item, role: "Subject teacher" })) });
};

export const replyTeacherNote: RequestHandler = async (req, res) => {
  fields(req.body, ["body", "imageData"]);
  const content = chatContent(req.body);
  const note = await TeacherNote.findById(recordId(req.params.noteId));
  check(note, "Teacher conversation not found", 404);
  const context = await teachingContext(req);
  check(context.scope.sessionId.equals(note.sessionId) && context.scope.termId.equals(note.termId) && context.scope.armId.equals(note.armId), "Teacher conversation unavailable", 404);
  const roster = await teachingRoster(context);
  check(roster.some(({ studentId }) => studentId.equals(note.studentId)), "Student unavailable in this class", 404);
  if (context.subjectId) check(context.subjectId.equals(note.subjectId) && String(req.teacher) === String(note.teacherId), "Teacher conversation unavailable", 404);
  else check(!context.subjectId, "Teacher conversation unavailable", 404);
  check(note.replies.length < 200, "This teacher conversation has reached its message limit", 409);
  checkTeacherThreadSize(note.replies, undefined, content.imageData);
  note.replies.push({ teacherId: req.teacher!, teacherName: context.assignment.teacherName, ...content, createdAt: new Date() });
  await note.save();
  const classTeacher = await TeacherAssignment.findOne({ ...context.scope, subjectId: null, current: true }).select("teacherId").lean();
  const event = { type: "teacher-note", noteId: String(note._id) };
  publishRealtime("teacher", String(note.teacherId), event);
  if (classTeacher) publishRealtime("teacher", String(classTeacher.teacherId), event);
  res.status(201).json({ status: "success", data: note });
};

export function changeTeacherNote(remove = false): RequestHandler {
  return async (req, res) => {
    const note = await TeacherNote.findById(recordId(req.params.noteId));
    check(note, "Teacher conversation not found", 404);
    const context = await teachingContext(req);
    check(context.scope.sessionId.equals(note.sessionId) && context.scope.termId.equals(note.termId) && context.scope.armId.equals(note.armId), "Teacher conversation unavailable", 404);
    check(context.subjectId && context.subjectId.equals(note.subjectId) && String(req.teacher) === String(note.teacherId), "Only the original sender can change this message", 403);
    check(!note.deletedAt && canEditChatMessage(note.createdAt), "Messages can only be changed within two hours", 409);
    if (remove) {
      fields(req.body, []);
      note.body = "Message deleted";
      note.imageData = null;
      note.deletedAt = new Date();
    } else {
      fields(req.body, ["body", "imageData"]);
      const content = chatContent(req.body);
      checkTeacherThreadSize(note.replies, undefined, content.imageData);
      note.body = content.body;
      note.imageData = content.imageData ?? null;
      note.editedAt = new Date();
    }
    await note.save();
    const classTeacher = await TeacherAssignment.findOne({ ...context.scope, subjectId: null, current: true }).select("teacherId").lean();
    const event = { type: "teacher-note", noteId: String(note._id) };
    publishRealtime("teacher", String(note.teacherId), event);
    if (classTeacher) publishRealtime("teacher", String(classTeacher.teacherId), event);
    res.json({ status: "success", data: note });
  };
}

export function changeTeacherReply(remove = false): RequestHandler {
  return async (req, res) => {
    const note = await TeacherNote.findById(recordId(req.params.noteId));
    check(note, "Teacher conversation not found", 404);
    const context = await teachingContext(req);
    check(context.scope.sessionId.equals(note.sessionId) && context.scope.termId.equals(note.termId) && context.scope.armId.equals(note.armId), "Teacher conversation unavailable", 404);
    check((await teachingRoster(context)).some(({ studentId }) => studentId.equals(note.studentId)), "Student unavailable in this class", 404);
    const reply = note.replies.id(recordId(req.params.replyId));
    check(reply && String(reply.teacherId) === String(req.teacher), "Message not found", 404);
    check(!reply.deletedAt && canEditChatMessage(reply.createdAt), "Messages can only be changed within two hours", 409);
    if (remove) {
      fields(req.body, []);
      reply.body = "Message deleted";
      reply.imageData = null;
      reply.deletedAt = new Date();
    } else {
      fields(req.body, ["body", "imageData"]);
      const content = chatContent(req.body);
      checkTeacherThreadSize(note.replies, String(reply._id), content.imageData, note.imageData);
      reply.body = content.body;
      reply.imageData = content.imageData ?? null;
      reply.editedAt = new Date();
    }
    await note.save();
    const classTeacher = await TeacherAssignment.findOne({ ...context.scope, subjectId: null, current: true }).select("teacherId").lean();
    const event = { type: "teacher-note", noteId: String(note._id) };
    publishRealtime("teacher", String(note.teacherId), event);
    if (classTeacher) publishRealtime("teacher", String(classTeacher.teacherId), event);
    res.json({ status: "success", data: note });
  };
}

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
      fields(req.body, ["body", "imageData"]);
      const content = chatContent(req.body);
      const saved = await mongoose.connection.transaction(async (session) => {
        const scope = await thread(req, session);
        const [message] = await ClassMessage.create(
          [{ ...scope, sender: side, ...content }],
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
      const push = side === "teacher"
        ? sendClassPush("parent",[String(saved.scope.parentId)],"/parent/communication")
        : sendClassPush("teacher",saved.teacherId ? [String(saved.teacherId)] : [],"/teacher/class/communication");
      void push.catch(() => console.warn("School message push delivery unavailable"));
      res.status(201).json({ status: "success" });
      return;
    }
    const scope = await thread(req);
    const items = await ClassMessage.find(scope)
      .sort({ createdAt: -1, _id: -1 })
      .limit(100)
      .select("sender body imageData createdAt editedAt deletedAt")
      .lean();
    res.json({ status: "success", data: items.reverse().map((item) => ({ ...item, canEdit: item.sender === side && !item.deletedAt && canEditChatMessage(item.createdAt) })) });
  };
}

export function changeClassMessage(side: "teacher" | "parent", remove = false): RequestHandler {
  const thread = side === "teacher" ? teacherThread : parentThread;
  return async (req, res) => {
    const scope = await thread(req);
    const message = await ClassMessage.findOne({ _id: recordId(req.params.messageId), ...scope, sender: side });
    check(message, "Message not found", 404);
    check(!message.deletedAt && canEditChatMessage(message.createdAt), "Messages can only be changed within two hours", 409);
    if (remove) {
      fields(req.body, []);
      message.body = "Message deleted";
      message.imageData = null;
      message.deletedAt = new Date();
    } else {
      fields(req.body, ["body", "imageData"]);
      const content = chatContent(req.body);
      message.body = content.body;
      message.imageData = content.imageData ?? null;
      message.editedAt = new Date();
    }
    await message.save();
    const event = { type: "class-message", thread: `${scope.studentId}:${scope.parentId}`, message };
    publishRealtime("parent", String(scope.parentId), event);
    const assignment = await TeacherAssignment.findById(scope.assignmentId).select("teacherId").lean();
    if (assignment) publishRealtime("teacher", String(assignment.teacherId), event);
    res.json({ status: "success", data: message });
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

export function notificationPreferences(side: "student" | "parent" | "teacher"): RequestHandler {
  return async (req, res) => {
    const model = modelFor(side);
    const id = req[side]!;
    if (req.method === "PATCH") {
      fields(req.body, ["email", "push"]);
      const changes: Record<string, boolean> = {};
      for (const [key, value] of Object.entries(req.body)) {
        check(typeof value === "boolean", "Choose an enabled or disabled channel");
        changes["notificationPreferences." + key] = value;
      }
      await model.updateOne({ _id: id }, { $set: changes });
    }
    const account = await model.findById(id).select("notificationPreferences");
    check(account, "Account unavailable", 404);
    res.json({ status: "success", data: { email: account.get("notificationPreferences.email") ?? true, push: account.get("notificationPreferences.push") ?? true } });
  };
}

export function savePushSubscription(side: "student" | "parent" | "teacher", remove = false): RequestHandler {
  return async (req, res) => {
    const accountId = req[side]!;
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
      { upsert: true, returnDocument: "after" },
    );
    res.status(204).end();
  };
}

export function changeClassNotice(side: "student" | "parent", remove = false): RequestHandler {
  return async (req, res) => {
    const id = recordId(req.params.id);
    const actorId = side === "student" ? req.student! : req.parent!;
    const direct = await AccountNotification.findOne({ _id: id, accountId: actorId, category: side, deletedAt: null });
    if (direct) {
      if (remove) await AccountNotification.updateOne({ _id: id }, { $set: { deletedAt: new Date() } });
      else {
        fields(req.body, []);
        await AccountNotification.updateOne({ _id: id }, { $set: { readAt: new Date() } });
      }
      if (remove) res.status(204).end();
      else res.json({ status: "success" });
      return;
    }
    const notice = await ClassNotice.findOne({
      _id: id,
      ...(side === "student" ? { studentIds: actorId, audience: { $in: ["students", "both"] } } : { parentIds: actorId, audience: { $in: ["parents", "both"] } }),
    });
    check(notice, "Notification not found", 404);
    if (remove) {
      const field = side === "student" ? "deletedByStudentIds" : "deletedByParentIds";
      await ClassNotice.updateOne({ _id: id }, { $addToSet: { [field]: actorId } });
      res.status(204).end();
      return;
    }
    fields(req.body, []);
    const field = side === "student" ? "readByStudentIds" : "readByParentIds";
    await ClassNotice.updateOne({ _id: id }, { $addToSet: { [field]: actorId } });
    res.json({ status: "success" });
  };
}

export function readClassNotices(
  side: "teacher" | "student" | "parent",
): RequestHandler {
  return async (req, res) => {
    if (side === "teacher") {
      const { scope } = await teachingContext(req, undefined, true);
      const [classNotices, directNotices] = await Promise.all([ClassNotice.find(scope)
        .sort({ createdAt: -1 })
        .limit(100)
        .select("className title body audience createdAt")
        .lean(), AccountNotification.find({ accountId: req.teacher!, category: "teacher", deletedAt: null }).sort({ createdAt: -1 }).limit(100).lean()]);
      const data = [...classNotices, ...directNotices.map((notice) => ({ ...notice, className: "School", audience: "Direct", isRead: Boolean(notice.readAt) }))].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 100);
      res.json({ status: "success", data });
      return;
    }
    const school = await School.findById("school").lean();
    const actorId = req[side]!;
    const read = req.query.read;
    check(read === undefined || read === "read" || read === "unread", "Invalid notice read filter");
    const search = req.query.q ? new RegExp(escapeRegex(text(req.query.q, "Notice search", 100)), "i") : null;
    const directSearch = search && !search.test("School") ? { $or: [{ title: search }, { body: search }] } : {};
    const directNotices = await AccountNotification.find({ accountId: actorId, category: side, deletedAt: null,
      ...directSearch, ...(read && { readAt: read === "read" ? { $ne: null } : null }),
    }).sort({ createdAt: -1 }).limit(100).lean();
    if (!school?.activeSessionId || !school.activeTermId) {
      res.json({ status: "success", data: directNotices.map((notice) => ({ ...notice, className: "School", audience: "Direct", isRead: Boolean(notice.readAt) })) });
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
    const readField = side === "parent" ? "readByParentIds" : "readByStudentIds";
    const notices = await ClassNotice.find({
      ...(read && { [readField]: read === "read" ? actorId : { $ne: actorId } }),
      ...(search && { $or: [{ title: search }, { body: search }, { className: search }] }),
      sessionId: school.activeSessionId,
      termId: school.activeTermId,
      studentIds: { $in: studentIds },
      ...(side === "parent"
        ? { audience: { $in: ["parents", "both"] }, parentIds: req.parent!, deletedByParentIds: { $ne: req.parent! } }
        : { audience: { $in: ["students", "both"] }, deletedByStudentIds: { $ne: req.student! } }),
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
        isRead: notices.find((item) => item._id.equals(_id))?.[side === "student" ? "readByStudentIds" : "readByParentIds"].some((id) => id.equals(side === "student" ? req.student! : req.parent!)) ?? false,
      }));
    const direct = directNotices.map((notice) => ({ ...notice, className: "School", audience: "Direct", isRead: Boolean(notice.readAt) }));
    res.json({ status: "success", data: [...data, ...direct].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 100) });
  };
}
