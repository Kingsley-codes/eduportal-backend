import type { ClientSession, Types } from "mongoose";
import { check } from "../helpers/platform.js";
import { TeacherAssignment } from "../models/academics.model.js";
import {
  ClassOfferings,
  SubjectMeetings,
  TimetableStructure,
} from "../models/teaching.model.js";

export type Interval = { start: string; end: string };
export type Slot = Interval & { day: number };
export type SchoolDay = {
  day: number;
  opens: string;
  starts: string;
  closes: string;
  breaks: Interval[];
};
type Term = { sessionId: Types.ObjectId; termId: Types.ObjectId };

export function validTime(time: unknown): time is string {
  return (
    typeof time === "string" && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)
  );
}
export function overlaps(a: Interval, b: Interval) {
  return a.start < b.end && b.start < a.end;
}

export async function timetableRows(
  { sessionId, termId }: Term,
  session?: ClientSession,
) {
  const term = { sessionId, termId };
  const assignments = await TeacherAssignment.find({
    ...term,
    current: true,
    subjectId: { $ne: null },
  })
    .session(session ?? null)
    .lean();
  const meetings = await SubjectMeetings.find(term)
    .session(session ?? null)
    .lean();
  const offerings = await ClassOfferings.find(term)
    .session(session ?? null)
    .lean();
  return assignments.flatMap((assignment) => {
    const matches = (row: {
      armId: Types.ObjectId;
      subjectId: Types.ObjectId;
    }) =>
      assignment.armId.equals(row.armId) &&
      assignment.subjectId?.equals(row.subjectId);
    const meeting = meetings.find(matches);
    const offering = offerings
      .find((row) => assignment.armId.equals(row.armId))
      ?.subjects.find((s) => assignment.subjectId?.equals(s.subjectId));
    return (meeting?.weekly ?? []).map((slot) => ({
      ...slot,
      armId: assignment.armId,
      subjectId: assignment.subjectId!,
      teacherId: assignment.teacherId,
      teacherName: assignment.teacherName,
      className: assignment.className,
      subjectName: assignment.subjectName,
      compulsory: offering?.compulsory,
      assignmentId: assignment._id,
    }));
  });
}

export async function validateTimetable(term: Term, session: ClientSession) {
  const rows = await timetableRows(term, session);
  const structure = await TimetableStructure.findById("school")
    .session(session)
    .lean();
  for (const [index, row] of rows.entries()) {
    const day = structure?.days.find((day) => day.day === row.day);
    check(
      day &&
        row.start >= day.starts &&
        row.end <= day.closes &&
        !day.breaks.some((b) => overlaps(row, b)),
      "A lesson falls outside class hours or overlaps a break",
      409,
    );
    check(
      typeof row.compulsory === "boolean",
      "Configure the subject offering before scheduling lessons",
      409,
    );
    for (const other of rows.slice(0, index)) {
      if (row.day !== other.day || !overlaps(row, other)) continue;
      check(
        !row.teacherId.equals(other.teacherId),
        "The teacher already has a lesson at this time",
        409,
      );
      check(
        !row.armId.equals(other.armId) ||
          (!row.compulsory && !other.compulsory),
        "A compulsory subject overlaps another lesson in this class",
        409,
      );
    }
  }
}
