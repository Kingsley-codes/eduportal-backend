import type { RequestHandler } from "express";
import { check } from "../helpers/platform.js";
import { schoolDate, schoolDay } from "../services/academics.service.js";
import { School } from "../models/platform.model.js";
import { AcademicSession, Enrollment, Subject } from "../models/academics.model.js";
import { CourseworkScore, CourseworkSubmission, Scorebook, TermReport } from "../models/coursework.model.js";
import { FeeAssessment, FeeLedgerEntry } from "../models/fees.model.js";
import { AttendanceRegister } from "../models/teaching.model.js";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import { recordId } from "../services/family.service.js";
import { netPaidForAssessment } from "../services/fee-assessments.service.js";
import { studentOffering } from "./student-subjects.controller.js";
import { publishedScoresForStudent } from "./student-scores.controller.js";

async function allowedStudent(studentId: ReturnType<typeof recordId>, parentId?: ReturnType<typeof recordId>) {
  if (parentId) check(await Parent.exists({ _id: parentId, status: "active", children: studentId }), "This child is not linked to your account", 403);
  const student = await Student.findOne({ _id: studentId, status: { $in: ["active", "suspended", "graduated", "transferred"] } }).select("firstName lastName email StudentID studentID dateOfBirth gender address phone class department profilePhoto status contact secondContact").lean();
  check(student, "Student unavailable", 404);
  return student;
}

export function childProfile(parent = false): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const studentId = recordId(req.params.studentId);
    const student = await allowedStudent(studentId, parent ? req.parent : undefined);
    const enrollments = await Enrollment.find({ studentId }).sort({ createdAt: -1 }).lean();
    res.json({ status: "success", data: { student, enrollments } });
  };
}

export function childAttendance(parent = false): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const studentId = recordId(req.params.studentId);
    await allowedStudent(studentId, parent ? req.parent : undefined);
    const enrollments = await Enrollment.find({ studentId }).lean();
    const registers = await AttendanceRegister.find({ $or: [{ "entries.studentId": studentId }, { "periods.entries.studentId": studentId }] }).sort({ date: 1 }).lean();
    const subjectIds = [...new Set(registers.flatMap((row) => row.subjectId ? [String(row.subjectId)] : []))];
    const subjects = await Subject.find({ _id: { $in: subjectIds } }).select("name").lean();
    const sessions = await AcademicSession.find({ _id: { $in: enrollments.map((row) => row.sessionId) } }).lean();
    const school = await School.findById("school").select("timezone weekendDays").lean();
    const timezone = school?.timezone ?? "Africa/Lagos";
    const today = schoolDate(timezone);
    const data = enrollments.flatMap((enrollment) => {
      const session = sessions.find((item) => item._id.equals(enrollment.sessionId));
      const joined = schoolDate(timezone, enrollment.createdAt);
      const sessionRecords = registers.filter((row) => row.sessionId.equals(enrollment.sessionId));
      const termIds = new Set([
        String(enrollment.termId),
        ...sessionRecords.map((row) => String(row.termId)),
        ...(session?.terms.filter((term) => term.end >= joined && term.start <= today).map((term) => String(term._id)) ?? []),
      ]);
      return [...termIds].map((termId) => {
        const term = session?.terms.find((item) => String(item._id) === termId);
        const records = sessionRecords.filter((row) => String(row.termId) === termId).flatMap((row) => {
          const entries = row.subjectId && row.periods?.length ? row.periods.flatMap((period) => period.entries) : row.entries;
          const subjectName = row.subjectId ? subjects.find((subject) => subject._id.equals(row.subjectId!))?.name ?? "Subject" : "Class register";
          return entries.filter((entry) => entry.studentId.equals(studentId)).map((entry) => ({
            date: row.date, subjectId: row.subjectId, subjectName, present: entry.present,
          }));
        });
        const days = new Map(records.filter((record) => !record.subjectId).map((record) => [record.date, record.present]));
        const present = [...days.values()].filter(Boolean).length;
        let eligibleDays = 0;
        if (term) {
          const first = joined > term.start ? joined : term.start;
          const last = today < term.end ? today : term.end;
          const day = new Date(first + "T00:00:00Z");
          while (day.toISOString().slice(0, 10) <= last) {
            if (schoolDay({ term, weekendDays: school?.weekendDays ?? [0, 6] }, day.toISOString().slice(0, 10))) eligibleDays++;
            day.setUTCDate(day.getUTCDate() + 1);
          }
        }
        return {
          enrollmentId: enrollment._id, sessionId: enrollment.sessionId, termId, termName: term?.name,
          className: enrollment.className, records, present, absent: days.size - present,
          eligibleDays, recordedDays: days.size, percentage: days.size ? Math.round(present / days.size * 10000) / 100 : null,
        };
      });
    });
    res.json({ status: "success", data });
  };
}

export function childAssignments(parent = false): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const studentId = recordId(req.params.studentId);
    await allowedStudent(studentId, parent ? req.parent : undefined);
    const choice = await studentOffering(studentId);
    if (!choice) { res.json({ status: "success", data: [] }); return; }
    const { enrollmentId, ...scope } = choice.selector;
    const subjectIds = choice.offerings.subjects.filter(({ compulsory, subjectId }) => compulsory || choice.selected?.optionalSubjectIds.some((id) => id.equals(subjectId))).map(({ subjectId }) => subjectId);
    const books = await Scorebook.find({ ...scope, subjectId: { $in: subjectIds } }).lean();
    const tasks = books.flatMap((book) => book.components.filter((component) => component.task?.status === "published").map((component) => ({
      bookId: book._id, componentId: component._id, subject: choice.offerings.subjects.find(({ subjectId }) => subjectId.equals(book.subjectId))?.name,
      label: component.label, instructions: component.task!.instructions, deadline: component.task!.deadline, maxUnits: component.maxUnits, scorePublished: component.published,
      overdue: component.task!.deadline < choice.today,
    })));
    const [submissions, scores] = await Promise.all([
      CourseworkSubmission.find({ studentId, bookId: { $in: books.map(({ _id }) => _id) } }).select("bookId componentId createdAt").lean(),
      CourseworkScore.find({ enrollmentId, bookId: { $in: books.map(({ _id }) => _id) } }).select("bookId componentId units feedback").lean(),
    ]);
    res.json({ status: "success", data: tasks.map((task) => ({ ...task,
      submittedAt: submissions.find((x) => x.bookId.equals(task.bookId) && x.componentId.equals(task.componentId))?.createdAt ?? null,
      overdue: task.overdue,
      graded: task.scorePublished && scores.some((x) => x.bookId.equals(task.bookId) && x.componentId.equals(task.componentId)),
      score: task.scorePublished ? scores.find((x) => x.bookId.equals(task.bookId) && x.componentId.equals(task.componentId)) ?? null : null,
    })) });
  };
}

export function childScores(parent = false): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const studentId = recordId(req.params.studentId);
    await allowedStudent(studentId, parent ? req.parent : undefined);
    res.json({ status: "success", data: await publishedScoresForStudent(studentId) });
  };
}

export function childSubjects(parent = false): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const studentId = recordId(req.params.studentId);
    await allowedStudent(studentId, parent ? req.parent : undefined);
    const choice = await studentOffering(studentId);
    if (!choice) { res.json({ status: "success", data: [] }); return; }
    const selected = new Set((choice.selected?.optionalSubjectIds ?? []).map(String));
    const data = choice.offerings.subjects
      .filter((item) => item.compulsory || selected.has(String(item.subjectId)))
      .map((item) => ({ subjectId: String(item.subjectId), name: item.name, compulsory: item.compulsory }));
    res.json({ status: "success", data });
  };
}

export function childResults(parent = false): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const studentId = recordId(req.params.studentId);
    await allowedStudent(studentId, parent ? req.parent : undefined);
    const reports = await TermReport.find({ studentId, status: "published" }).select("_id sessionId termId armId comment principalComment snapshot history status version updatedAt").sort({ createdAt: -1 }).lean();
    const assessmentByTerm = new Map((await FeeAssessment.find({ studentId, status: "configured" }).lean()).map((fee) => [String(fee.termId), fee]));
    const ledger = await FeeLedgerEntry.find({ assessmentId: { $in: [...assessmentByTerm.values()].map(({ _id }) => _id) }, status: "successful" }).lean();
    const accessible = reports.filter((report) => {
      const fee = assessmentByTerm.get(String(report.termId));
      return fee && netPaidForAssessment(fee.totalKobo, ledger.filter((entry) => entry.assessmentId.equals(fee._id))) >= fee.totalKobo;
    });
    const ranked = await Promise.all(accessible.map(async (report) => {
      const snapshot = report.snapshot as {position?: number; average?: number} | undefined;
      if (snapshot?.position || typeof snapshot?.average !== "number") return report;
      const ahead = await TermReport.countDocuments({status:"published", sessionId:report.sessionId,
        termId:report.termId, armId:report.armId, "snapshot.average":{$gt:snapshot.average}});
      const position = 1 + ahead;
      return { ...report, snapshot: { ...snapshot, position } };
    }));
    res.json({ status: "success", data: ranked });
  };
}

export const ownStudentRecords: RequestHandler = async (req, res, next) => {
  req.params.studentId = String(req.student);
  next();
};
