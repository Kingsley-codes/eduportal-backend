import type { RequestHandler } from "express";
import { check } from "../helpers/platform.js";
import { Enrollment, Subject } from "../models/academics.model.js";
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
    const registers = await AttendanceRegister.find({ "entries.studentId": studentId }).sort({ date: 1 }).lean();
    const subjectIds = [...new Set(registers.flatMap((row) => row.subjectId ? [String(row.subjectId)] : []))];
    const subjects = await Subject.find({ _id: { $in: subjectIds } }).select("name").lean();
    const data = enrollments.map((enrollment) => {
      const relevant = registers.filter((row) => row.sessionId.equals(enrollment.sessionId) && row.termId.equals(enrollment.termId));
      const records = relevant.flatMap((row) => row.entries.filter((entry) => entry.studentId.equals(studentId)).map((entry) => ({ date: row.date, subjectId: row.subjectId, subjectName: subjects.find((subject) => row.subjectId && subject._id.equals(row.subjectId))?.name ?? (row.subjectId ? "Subject" : "Class register"), present: entry.present })));
      const classDays = records.filter((item) => item.subjectId === null);
      const present = classDays.filter((item) => item.present).length;
      return { enrollmentId: enrollment._id, sessionId: enrollment.sessionId, termId: enrollment.termId, className: enrollment.className, records, present, absent: classDays.length - present, eligibleDays: classDays.length, percentage: classDays.length ? Math.round(present / classDays.length * 10000) / 100 : null };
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
      const cohort = await TermReport.find({
        status: "published",
        sessionId: report.sessionId,
        termId: report.termId,
        armId: report.armId,
        "snapshot.average": { $type: "number" },
      }).select("snapshot.subjects").lean();
      const totalScore = (snapshot: unknown) => {
        const subjects = (snapshot as { subjects?: { total?: unknown }[] } | undefined)?.subjects;
        return Array.isArray(subjects)
          ? subjects.reduce((sum, subject) => sum + (typeof subject.total === "number" ? subject.total : 0), 0)
          : 0;
      };
      const total = totalScore(report.snapshot);
      const position = 1 + cohort.filter((candidate) => totalScore(candidate.snapshot) > total).length;
      const snapshot = report.snapshot && typeof report.snapshot === "object"
        ? report.snapshot as Record<string, unknown>
        : {};
      return { ...report, snapshot: { ...snapshot, position } };
    }));
    res.json({ status: "success", data: ranked });
  };
}

export const ownStudentRecords: RequestHandler = async (req, res, next) => {
  req.params.studentId = String(req.student);
  next();
};
