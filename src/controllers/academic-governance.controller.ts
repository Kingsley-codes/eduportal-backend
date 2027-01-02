import mongoose from "mongoose";
import type { RequestHandler } from "express";
import { check, fields, hashToken, text } from "../helpers/platform.js";
import { requireVersion } from "../services/academics.service.js";
import { recordId, escapeRegex } from "../services/family.service.js";
import { resolveTerm, audit } from "../services/academics.service.js";
import { teachingRoster, type RosterContext } from "../services/teaching.service.js";
import { reportSources } from "./term-reports.controller.js";
import { AcademicSession, ClassArm, ClassLevel, Enrollment, Subject } from "../models/academics.model.js";
import { AttendanceRegister, ClassOfferings, SubjectSelection } from "../models/teaching.model.js";
import { CourseworkScore, Scorebook, TermReport } from "../models/coursework.model.js";
import Student from "../models/student.model.js";
import AuditLog from "../models/audit.log.model.js";
import { marks } from "../services/coursework.service.js";

export const readAcademicOversight: RequestHandler = async (req, res) => {
  check(
    req.query.sessionId && req.query.termId && req.query.levelId && req.query.armId && req.query.subjectId,
    "Choose a session, term, class, arm, and subject before viewing score oversight",
  );
  const sessionId = recordId(req.query.sessionId);
  const termId = recordId(req.query.termId);
  const levelId = recordId(req.query.levelId);
  const armId = recordId(req.query.armId);
  const subjectId = recordId(req.query.subjectId);
  const academicSession = await AcademicSession.findById(sessionId).select("terms").lean();
  check(academicSession?.terms.some((term) => term._id.equals(termId)), "Choose a term in the selected session");
  const arm = await ClassArm.findById(armId).select("levelId").lean();
  check(arm?.levelId.equals(levelId), "Choose an arm in the selected class");
  const filter = { sessionId, termId, armId, subjectId };
  const books = await Scorebook.find(filter).sort({ sessionId: -1, termId: -1, armId: 1, subjectId: 1 }).lean();
  const [sessions, arms, levels, subjects, scores, events] = await Promise.all([
    AcademicSession.find({ _id: { $in: [...new Set(books.map((item) => String(item.sessionId)))].map(recordId) } }).select("name terms").lean(),
    ClassArm.find({ _id: { $in: books.map((item) => item.armId) } }).select("name levelId").lean(),
    ClassLevel.find().select("name").lean(),
    Subject.find({ _id: { $in: books.map((item) => item.subjectId) } }).select("name code").lean(),
    CourseworkScore.find({ bookId: { $in: books.map((item) => item._id) } }).select("bookId componentId enrollmentId units feedback").lean(),
    AuditLog.find({ targetType: "scorebook", targetId: { $in: books.map((item) => item._id) }, action: { $in: ["marks published", "marks unpublished", "published marks corrected", "student score corrected"] } }).select("targetId action timestamp details admin teacher").sort({ timestamp: -1 }).limit(1000).populate("admin", "firstName lastName").populate("teacher", "firstName lastName").lean(),
  ]);
  const sessionMap = new Map(sessions.map((item) => [String(item._id), item]));
  const armMap = new Map(arms.map((item) => [String(item._id), item]));
  const levelMap = new Map(levels.map((item) => [String(item._id), item.name]));
  const subjectMap = new Map(subjects.map((item) => [String(item._id), item]));
  const items = await Promise.all(books.map(async (book) => {
    const scope = { sessionId: book.sessionId, termId: book.termId, armId: book.armId };
    const enrollmentRows = await Enrollment.find({sessionId:scope.sessionId, $or:[{armId:scope.armId},{armId:null,levelId:scope.armId}]}).select("_id studentId departmentId").lean();
    const studentRows = await Student.find({ _id: { $in: enrollmentRows.map((row) => row.studentId) } }).select("firstName lastName StudentID studentID status").lean();
    const offerings = await ClassOfferings.findOne(scope).lean();
    const selections = await SubjectSelection.find(scope).select("enrollmentId optionalSubjectIds").lean();
    const selectedByEnrollment = new Map(selections.map((selection) => [String(selection.enrollmentId), selection.optionalSubjectIds.map(String)]));
    const eligible = enrollmentRows.filter((enrollment) => offerings && String(offerings.departmentId ?? "") === String(enrollment.departmentId ?? "") && offerings.subjects.some((offering) => offering.subjectId.equals(book.subjectId) && (offering.compulsory || selectedByEnrollment.get(String(enrollment._id))?.includes(String(book.subjectId)))));
    const componentRows = book.components.map((component) => {
      const scored = scores.filter((score) => score.bookId.equals(book._id) && score.componentId.equals(component._id) && eligible.some((row) => row._id.equals(score.enrollmentId)));
      return { _id: component._id, kind: component.kind, label: component.label, maxUnits: component.maxUnits, published: component.published, publishedBefore: component.publishedBefore, scoreCount: scored.length, eligibleCount: eligible.length, missingCount: Math.max(eligible.length - scored.length, 0), complete: scored.length === eligible.length && eligible.length > 0 };
    });
    const session = sessionMap.get(String(book.sessionId));
    const term = session?.terms.find((item) => item._id.equals(book.termId));
    const arm = armMap.get(String(book.armId));
    return {
      _id: book._id,
      sessionId: book.sessionId,
      termId: book.termId,
      armId: book.armId,
      subjectId: book.subjectId,
      sessionName: session?.name ?? "Session",
      termName: term?.name ?? "Term",
      className: `${levelMap.get(String(arm?.levelId ?? book.armId)) ?? "Class"} ${arm?.name ?? ""}`.trim(),
      subjectName: subjectMap.get(String(book.subjectId))?.name ?? "Subject",
      subjectCode: subjectMap.get(String(book.subjectId))?.code ?? "",
      version: book.version,
      invalidTotal: book.components.reduce((total, item) => total + item.maxUnits, 0) !== 10000,
      components: componentRows,
      studentScores: eligible.map((enrollment) => {
        const student = studentRows.find((item) => item._id.equals(enrollment.studentId));
        return { enrollmentId: enrollment._id, studentName: student ? `${student.lastName}, ${student.firstName}` : "Student", studentId: student?.StudentID ?? student?.studentID ?? "", status: student?.status ?? "unavailable", scores: book.components.map((component) => { const score = scores.find((item) => item.bookId.equals(book._id) && item.componentId.equals(component._id) && item.enrollmentId.equals(enrollment._id)); return { componentId: component._id, units: score?.units ?? null, feedback: score?.feedback ?? "" }; }) };
      }),
      history: events.filter((event) => event.targetId?.equals(book._id)).map((event) => {
        const admin = event.admin as unknown as { firstName?: string; lastName?: string } | null;
        const teacher = event.teacher as unknown as { firstName?: string; lastName?: string } | null;
        return { _id: event._id, action: event.action, timestamp: event.timestamp, reason: (event.details as { reason?: string } | undefined)?.reason, actor: admin?.firstName ? `${admin.firstName} ${admin.lastName ?? ""}`.trim() : teacher?.firstName ? `${teacher.firstName} ${teacher.lastName ?? ""}`.trim() : "Staff" };
      }),
    };
  }));
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ status: "success", data: { items } });
};

function reportContext(session: Awaited<ReturnType<typeof resolveTerm>>, sessionId: mongoose.Types.ObjectId, termId: mongoose.Types.ObjectId, armId: mongoose.Types.ObjectId): RosterContext {
  return { scope: { sessionId, termId, armId }, subjectId: null, termIds: session.academicSession.terms.filter(({ start }) => start <= session.term.start).map(({ _id }) => _id) };
}

export const correctAcademicScore: RequestHandler = async (req, res) => {
  fields(req.body, ["enrollmentId", "marks", "reason", "version", "feedback"]);
  const bookId = recordId(req.params.bookId);
  const componentId = recordId(req.params.componentId);
  const enrollmentId = recordId(req.body.enrollmentId);
  const units = marks(req.body.marks);
  const reason = text(req.body.reason, "Correction reason", 500);
  const feedback = req.body.feedback === undefined ? undefined : req.body.feedback === "" ? "" : text(req.body.feedback, "Feedback", 2000);
  const result = await mongoose.connection.transaction(async (session) => {
    const book = await Scorebook.findById(bookId).session(session).lean();
    check(book, "Scorebook unavailable", 404);
    requireVersion(req.body.version, book.version);
    const component = book.components.find((item) => item._id.equals(componentId));
    check(component, "Assessment component unavailable", 404);
    check(units <= component.maxUnits, `Marks exceed the maximum for ${component.label}`);
    const enrollment = await Enrollment.findOne({ _id: enrollmentId, sessionId: book.sessionId, termId: book.termId, armId: book.armId }).session(session).lean();
    check(enrollment, "Student is outside this scorebook's class and term", 404);
    const academicTerm = await resolveTerm(book.sessionId, book.termId, session);
    const context = reportContext(academicTerm, book.sessionId, book.termId, book.armId);
    const roster = await teachingRoster(context, session);
    check(roster.some((item) => item.enrollmentId.equals(enrollmentId) && item.subjectIds.some((id) => id.equals(book.subjectId))), "Student is not eligible for this subject", 409);
    const before = await CourseworkScore.findOne({ bookId, componentId, enrollmentId }).session(session).lean();
    check(before, "There is no existing score to correct", 404);
    const afterValues = { units, actorId: req.admin!, ...(feedback === undefined ? {} : { feedback }) };
    await CourseworkScore.updateOne({ _id: before._id }, { $set: afterValues }, { session, runValidators: true });
    await Scorebook.updateOne({ _id: bookId }, { $inc: { version: 1 } }, { session });
    const affected = await TermReport.find({ sessionId: book.sessionId, termId: book.termId, armId: book.armId, enrollmentId }).session(session);
    let revisedReport = false;
    for (const report of affected) {
      if (report.status === "published" && Array.isArray((report.snapshot as { subjects?: unknown[] } | undefined)?.subjects) && (report.snapshot as { subjects: { subjectId?: mongoose.Types.ObjectId }[] }).subjects.some((item) => item.subjectId?.equals(book.subjectId))) {
        const snapshot = await reportSources(context, enrollmentId, session);
        report.pendingRevision = { snapshot, sourceHash: hashToken(JSON.stringify(snapshot)), reason, createdBy: req.admin!, createdAt: new Date() };
        await report.save({ session });
        revisedReport = true;
      } else if (["submitted", "approved"].includes(report.status)) {
        report.status = "returned";
        report.reviewNote = `A source score was corrected: ${reason}`;
        await report.save({ session });
      }
    }
    await audit(session, req.admin!, "student score corrected", "scorebook", bookId, { componentId, enrollmentId, reason, before: { units: before.units, feedback: before.feedback }, after: { units, feedback: feedback ?? before.feedback }, revisedReport });
    return { revisedReport, score: { units, feedback: feedback ?? before.feedback } };
  });
  res.json({ status: "success", data: result });
};

export const publishCorrectedReport: RequestHandler = async (req, res) => {
  fields(req.body, ["version", "reason"]);
  const id = recordId(req.params.id);
  const reason = text(req.body.reason, "Revision publication reason", 500);
  await mongoose.connection.transaction(async (session) => {
    const report = await TermReport.findById(id).session(session);
    check(report && report.status === "published", "Published report unavailable", 404);
    requireVersion(req.body.version, report.version);
    check(report.pendingRevision, "There is no revised report to publish", 409);
    report.history.push({ snapshot: report.snapshot, sourceHash: report.sourceHash, comment: report.comment, principalComment: report.principalComment, status: report.status, version: report.version, changedBy: req.admin!, changedAt: new Date(), reason });
    report.snapshot = report.pendingRevision.snapshot;
    report.sourceHash = report.pendingRevision.sourceHash;
    report.pendingRevision = null;
    report.version += 1;
    await report.save({ session });
    await audit(session, req.admin!, "corrected report published", "term report", id, { reason, version: report.version, after: report.snapshot });
  });
  res.json({ status: "success" });
};

export const savePrincipalComments: RequestHandler = async (req, res) => {
  fields(req.body, ["reportIds", "comment"]);
  check(Array.isArray(req.body.reportIds) && req.body.reportIds.length > 0 && req.body.reportIds.length <= 200, "Select 1 to 200 report cards");
  const ids = req.body.reportIds.map(recordId);
  check(new Set(ids.map(String)).size === ids.length, "Select each report only once");
  const comment = text(req.body.comment, "Principal comment", 2000);
  const updated = await mongoose.connection.transaction(async (session) => {
    const reports = await TermReport.find({ _id: { $in: ids }, status: { $in: ["submitted", "approved"] } }).session(session);
    check(reports.length === ids.length, "One or more reports are published or unavailable", 409);
    const before = new Map(reports.map((report) => [String(report._id), report.principalComment]));
    for (const report of reports) {
      report.principalComment = comment;
      report.principalCommentBy = req.admin!;
      report.principalCommentAt = new Date();
      report.version += 1;
      await report.save({ session });
      await audit(session, req.admin!, "principal comment saved", "term report", report._id, { before: before.get(String(report._id)), after: comment, reason: "Super Admin principal comment" });
    }
    return reports.length;
  });
  res.json({ status: "success", data: { updated } });
};

export const listAcademicStudents: RequestHandler = async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  check(Number.isSafeInteger(page) && page > 0 && page <= 100000 && [10, 20, 50, 100].includes(pageSize), "Invalid pagination settings");
  const filter: Record<string, unknown> = { status: { $in: ["active", "suspended", "graduated", "transferred", "expelled"] } };
  if (req.query.q) {
    const search = new RegExp(escapeRegex(text(req.query.q, "Search", 100)), "i");
    filter.$or = [{ firstName: search }, { lastName: search }, { StudentID: search }, { studentID: search }];
  }
  if (req.query.sessionId || req.query.armId) {
    const enrollmentFilter = { ...(req.query.sessionId ? { sessionId: recordId(req.query.sessionId) } : {}), ...(req.query.armId ? { armId: recordId(req.query.armId) } : {}) };
    const studentIds = await Enrollment.distinct("studentId", enrollmentFilter);
    filter._id = { $in: studentIds };
  }
  const [students, total] = await Promise.all([
    Student.find(filter).select("firstName lastName StudentID studentID status class department").sort({ lastName: 1, firstName: 1, _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
    Student.countDocuments(filter),
  ]);
  const enrollments = await Enrollment.find({ studentId: { $in: students.map((student) => student._id) } }).sort({ createdAt: -1 }).lean();
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ status: "success", data: { items: students.map((student) => ({ ...student, currentEnrollment: enrollments.find((item) => item.studentId.equals(student._id)) ?? null })), total, page, pageSize } });
};

export const readAcademicStudent: RequestHandler = async (req, res) => {
  const id = recordId(req.params.id);
  const student = await Student.findById(id).select("firstName lastName email StudentID studentID status class department").lean();
  check(student, "Student record unavailable", 404);
  const enrollments = await Enrollment.find({ studentId: id }).sort({ createdAt: -1 }).lean();
  const [reports, attendance, books, subjects, sessions, arms] = await Promise.all([
    TermReport.find({ studentId: id }).sort({ createdAt: -1 }).lean(),
    AttendanceRegister.find({ "entries.studentId": id }).sort({ date: -1 }).lean(),
    enrollments.length ? Scorebook.find({ $or: enrollments.map((item) => ({sessionId:item.sessionId,armId:{$in:[item.armId ?? item.levelId,...(item.placementHistory ?? []).map((p) => p.armId ?? p.levelId)]}})) }).lean() : Promise.resolve([]),
    Subject.find().select("name code").lean(),
    AcademicSession.find({ _id: { $in: enrollments.map((item) => item.sessionId) } }).select("name terms").lean(),
    ClassArm.find({ _id: { $in: enrollments.map((item) => item.armId) } }).select("name levelId").lean(),
  ]);
  const scoreRows = await CourseworkScore.find({ bookId: { $in: books.map((book) => book._id) }, enrollmentId: { $in: enrollments.map((item) => item._id) } }).lean();
  const [levels, actors] = await Promise.all([
    ClassLevel.find({ _id: { $in: [...arms.map((arm) => arm.levelId),...enrollments.map((e) => e.levelId)] } }).select("name").lean(),
    AuditLog.find({ targetType: "attendance register", targetId: { $in: attendance.map((item) => item._id) }, action: "attendance corrected" }).select("targetId timestamp details teacher admin").sort({ timestamp: -1 }).limit(500).populate("teacher", "firstName lastName").populate("admin", "firstName lastName").lean(),
  ]);
  const subjectMap = new Map(subjects.map((item) => [String(item._id), item]));
  const sessionMap = new Map(sessions.map((item) => [String(item._id), item]));
  const armMap = new Map(arms.map((item) => [String(item._id), item]));
  const levelMap = new Map(levels.map((item) => [String(item._id), item.name]));
  const attendanceHistory = new Map<string, typeof actors>();
  for (const actor of actors) attendanceHistory.set(String(actor.targetId), [...(attendanceHistory.get(String(actor.targetId)) ?? []), actor]);
  const data = {
    student,
    enrollments: enrollments.map((item) => ({ ...item, sessionName: sessionMap.get(String(item.sessionId))?.name ?? "Session", termName: sessionMap.get(String(item.sessionId))?.terms.find((term) => term._id.equals(item.termId))?.name ?? "Term", levelName: levelMap.get(String(item.levelId)) ?? "Class", armName: armMap.get(String(item.armId))?.name ?? "" })),
    reports,
    scores: scoreRows.map((score) => ({ ...score, book: books.find((book) => book._id.equals(score.bookId)), subject: subjectMap.get(String(books.find((book) => book._id.equals(score.bookId))?.subjectId)) })),
    attendance: attendance.map((register) => ({ ...register, className: `${levelMap.get(String(armMap.get(String(register.armId))?.levelId)) ?? "Class"} ${armMap.get(String(register.armId))?.name ?? ""}`.trim(), subjectName: register.subjectId ? subjectMap.get(String(register.subjectId))?.name ?? "Subject" : "Class register", entry: register.entries.find((entry) => entry.studentId.equals(id)), corrections: attendanceHistory.get(String(register._id)) ?? [] })),
  };
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ status: "success", data });
};
