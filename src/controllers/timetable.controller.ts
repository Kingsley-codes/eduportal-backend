import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { check, fields } from "../helpers/platform.js";
import { Enrollment, TeacherAssignment } from "../models/academics.model.js";
import Student from "../models/student.model.js";
import { recordId, linkedStudentStatuses } from "../services/family.service.js";
import Parent from "../models/parent.model.js";
import { School } from "../models/platform.model.js";
import {
  SubjectSelection,
  TimetableStructure,
} from "../models/teaching.model.js";
import {
  requireVersion,
  writeAcademicContext,
} from "../services/academics.service.js";
import {
  overlaps,
  timetableRows,
  validTime,
  validateTimetable,
  type SchoolDay,
} from "../services/timetable.service.js";

export const saveStructure: RequestHandler = async (req, res) => {
  fields(req.body, ["days", "version"]);
  const days: SchoolDay[] = req.body.days;
  check(
    Array.isArray(days) && days.length > 0 && days.length <= 7,
    "Choose school days",
  );
  for (const day of days) {
    fields(day, ["day", "opens", "starts", "closes", "breaks"]);
    check(
      Number.isInteger(day.day) &&
        day.day >= 0 &&
        day.day <= 6 &&
        [day.opens, day.starts, day.closes].every(validTime) &&
        day.opens <= day.starts &&
        day.starts < day.closes,
      "Check the daily resumption, class start and closing times",
    );
    check(
      Array.isArray(day.breaks) && day.breaks.length <= 24,
      "Enter valid daily breaks",
    );
    for (const [index, b] of day.breaks.entries()) {
      fields(b, ["start", "end"]);
      check(
        validTime(b.start) &&
          validTime(b.end) &&
          b.start >= day.opens &&
          b.end <= day.closes &&
          b.start < b.end &&
          !day.breaks.slice(0, index).some((a) => overlaps(a, b)),
        "Breaks must fit inside the school day and cannot overlap",
      );
    }
  }
  check(
    new Set(days.map((d) => d.day)).size === days.length,
    "Choose each day once",
  );
  await mongoose.connection.transaction(async (session) => {
    const school = await writeAcademicContext(session);
    const before = await TimetableStructure.findById("school").session(session);
    requireVersion(req.body.version, before?.version ?? 0);
    await TimetableStructure.updateOne(
      { _id: "school" },
      { $set: { days }, $inc: { version: 1 } },
      { session, upsert: true },
    );
    if (school.activeSessionId && school.activeTermId)
      await validateTimetable(
        { sessionId: school.activeSessionId, termId: school.activeTermId },
        session,
      );
  });
  res.json({ status: "success" });
};

export const readTimetable: RequestHandler = async (req, res) => {
  const school = await School.findById("school")
    .select("activeSessionId activeTermId timezone weekendDays")
    .lean();
  const structure = await TimetableStructure.findById("school").lean();
  const { activeSessionId: sessionId, activeTermId: termId } = school ?? {};
  let children: { id: string; name: string }[] = [];
  let rows =
    sessionId && termId ? await timetableRows({ sessionId, termId }) : [];
  if (sessionId && termId && req.teacher) {
    const classes = await TeacherAssignment.distinct("armId", {
      sessionId,
      termId,
      current: true,
      subjectId: null,
      teacherId: req.teacher,
    });
    rows = rows.filter(
      (row) =>
        row.teacherId.equals(req.teacher!) ||
        classes.some((id) => id.equals(row.armId)),
    );
  } else if (sessionId && termId && !req.admin) {
    const ids = req.parent
      ? ((await Parent.findById(req.parent).select("children").lean())
          ?.children ?? [])
      : [req.student!];
    const students = await Student.find({
      _id: { $in: ids },
      status: { $in: linkedStudentStatuses },
    })
      .select("firstName lastName")
      .lean();
    children = students.map((s) => ({
      id: String(s._id),
      name: s.firstName + " " + s.lastName,
    }));
    const requested = req.query.studentId
      ? recordId(req.query.studentId)
      : null;
    if (requested)
      check(
        students.some((s) => s._id.equals(requested)),
        "Student timetable unavailable",
        404,
      );
    const enrollments = await Enrollment.find({
      sessionId,
      studentId: { $in: requested ? [requested] : students.map((s) => s._id) },
    }).lean();
    const selections = await SubjectSelection.find({
      sessionId,
      termId,
      enrollmentId: { $in: enrollments.map((e) => e._id) },
    }).lean();
    rows = rows.filter((row) =>
      enrollments.some(
        (e) =>
          (e.armId ?? e.levelId).equals(row.armId) &&
          (row.compulsory ||
            selections.some(
              (selection) =>
                selection.enrollmentId.equals(e._id) &&
                selection.armId.equals(row.armId) &&
                selection.optionalSubjectIds.some((id) =>
                  id.equals(row.subjectId),
                ),
            )),
      ),
    );
  }
  res.json({
    status: "success",
    data: {
      children,
      days: structure?.days ?? [],
      version: structure?.version ?? 0,
      weekendDays: school?.weekendDays ?? [0, 6],
      timezone: school?.timezone ?? "Africa/Lagos",
      rows,
    },
  });
};
