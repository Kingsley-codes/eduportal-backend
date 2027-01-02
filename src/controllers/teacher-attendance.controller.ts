import { validTime, validateTimetable, type Slot } from "../services/timetable.service.js";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { check, fields, text } from "../helpers/platform.js";
import {
  AttendanceRegister,
  SubjectMeetings,
} from "../models/teaching.model.js";
import {
  dateOnly,
  requireVersion,
  schoolDate,
} from "../services/academics.service.js";
import {
  idList,
  teacherAudit,
  teachingContext,
  teachingRoster,
  type TeachingContext,
} from "../services/teaching.service.js";

function schoolDay(context: TeachingContext, date: string) {
  return (
    date >= context.term.start &&
    date <= context.term.end &&
    !context.weekendDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) &&
    !(context.term.calendar ?? []).some(
      ({ kind, start, end }) =>
        kind === "holiday" && start <= date && date <= end,
    )
  );
}

function registerScope(context: TeachingContext) {
  return { ...context.scope, subjectId: context.subjectId ?? null };
}

function scheduledDays(context: TeachingContext, meetings: string[]) {
  if (context.subjectId)
    return meetings.filter(
      (date) => date <= context.today && schoolDay(context, date),
    );
  const days: string[] = [];
  const last =
    context.today < context.term.end ? context.today : context.term.end;
  for (
    const day = new Date(`${context.term.start}T00:00:00Z`);
    ;
    day.setUTCDate(day.getUTCDate() + 1)
  ) {
    const date = day.toISOString().slice(0, 10);
    if (date > last) break;
    if (schoolDay(context, date)) days.push(date);
  }
  return days;
}

export const readAttendance: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  const scope = registerScope(context);
  const date = dateOnly(req.query.date ?? context.today, "Attendance date");
  const [meetings, registers, roster] = await Promise.all([
    context.subjectId ? SubjectMeetings.findOne(scope).lean() : null,
    AttendanceRegister.find(scope).sort({ date: 1 }).lean(),
    teachingRoster(context),
  ]);
  const days = scheduledDays(context, meetings?.dates ?? []);
  const register = registers.find((item) => item.date === date);
  const periods = new Map((register?.periods ?? []).map((period) => [period.start, {start:period.start,end:period.end}]));
  if (meetings?.dates.includes(date) && !(register && !register.periods?.length))
    for (const slot of meetings.weekly ?? []) if (slot.day === new Date(date+"T00:00:00Z").getUTCDay()) periods.set(slot.start,slot);
  const periodStart = typeof req.query.period === "string" && periods.has(req.query.period) ? req.query.period : [...periods.keys()].sort()[0];
  const savedPeriod = register?.periods?.find((p) => p.start === periodStart);
  const students = new Map(
    roster.map(({ studentId, name }) => [
      String(studentId),
      { name, present: 0, absent: 0 },
    ]),
  );
  for (const saved of registers) {
    for (const entry of (saved.periods?.length ? saved.periods.flatMap((p) => p.entries) : saved.entries)) {
      const key = String(entry.studentId);
      const total = students.get(key) ?? {
        name: entry.name,
        present: 0,
        absent: 0,
      };
      total[entry.present ? "present" : "absent"]++;
      students.set(key, total);
    }
  }
  const recordedDates = registers.map((item) => item.date);
  const missing = days.reduce((count, day) => {
    const saved = registers.find((r) => r.date === day);
    if (saved && !saved.periods?.length) return count;
    const scheduled = meetings?.weekly?.filter((p) => p.day === new Date(day+"T00:00:00Z").getUTCDay()) ?? [];
    return count + (scheduled.length ? scheduled.filter((p) => !saved?.periods?.some((record) => record.start === p.start)).length : Number(!saved));
  },0);
  res.json({
    status: "success",
    data: {
      date,
      eligible: days.includes(date),
      version: register?.version ?? 0,
      recorded: periodStart ? !!savedPeriod : !!register,
      periods: [...periods.values()].sort((a,b) => a.start.localeCompare(b.start)),
      periodStart,
      entries:
        (periodStart ? savedPeriod?.entries : register?.entries) ??
        roster
          .filter(
            ({ joinedAt }) =>
              !joinedAt || schoolDate(context.timezone, joinedAt) <= date,
          )
          .map(({ enrollmentId, studentId, name, admissionNumber }) => ({
            enrollmentId,
            studentId,
            name,
            admissionNumber,
            present: false,
          })),
      meetings: meetings?.dates ?? [],
      weekly: meetings?.weekly ?? [],
      meetingVersion: meetings?.version ?? 0,
      recordedDates,
      missing,
      summary: [...students.entries()].map(([id, total]) => ({ id, ...total })),
    },
  });
};

export const saveAttendance: RequestHandler = async (req, res) => {
  fields(req.body, ["date", "rosterIds", "presentIds", "version", "reason", "period"]);
  const date = dateOnly(req.body.date, "Attendance date");
  const rosterIds = new Set(
    idList(req.body.rosterIds, "students", 500).map(String),
  );
  const present = new Set(
    idList(req.body.presentIds, "present students", 500).map(String),
  );
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session);
    check(
      date <= context.today && schoolDay(context, date),
      "Choose a school day on or before today",
      409,
    );
    const scope = registerScope(context);
    const meetings = context.subjectId ? await SubjectMeetings.findOne(scope).session(session).lean() : null;
    if (context.subjectId) check(meetings?.dates.includes(date), "Choose a scheduled lesson date", 409);
    const before = await AttendanceRegister.findOne({ ...scope, date })
      .session(session)
      .lean();
    requireVersion(req.body.version, before?.version ?? 0);
    const scheduled = meetings?.weekly?.filter((slot) => slot.day === new Date(date+"T00:00:00Z").getUTCDay()) ?? [];
    const savedPeriod = before?.periods?.find((p) => p.start === req.body.period);
    const period = savedPeriod ?? scheduled.find((slot) => slot.start === req.body.period);
    const legacy = before && !before.periods?.length;
    check(legacy ? !req.body.period : (scheduled.length || before?.periods?.length || req.body.period) ? !!period : true, "Choose a scheduled lesson period", 409);
    const correcting = period ? !!savedPeriod : !!before;
    const reason = correcting
      ? text(req.body.reason, "Correction reason", 500)
      : undefined;
    const roster =
      (period ? savedPeriod?.entries : before?.entries) ??
      (await teachingRoster(context, session)).filter(
        ({ joinedAt }) =>
          !joinedAt || schoolDate(context.timezone, joinedAt) <= date,
      );
    check(
      roster.length,
      "There are no eligible students for this register",
      409,
    );
    const known = new Set(
      roster.map(({ enrollmentId }) => String(enrollmentId)),
    );
    check(
      known.size === rosterIds.size &&
        [...known].every((id) => rosterIds.has(id)),
      "The roster changed. Reload the register and try again.",
      409,
    );
    check(
      [...present].every((id) => known.has(id)),
      "Only students on this register can be marked present",
    );
    const entries = roster.map(
      ({ enrollmentId, studentId, name, admissionNumber }) => ({
        enrollmentId,
        studentId,
        name,
        admissionNumber,
        present: present.has(String(enrollmentId)),
      }),
    );
    const periods = [...(before?.periods ?? []).filter((p) => p.start !== period?.start),
      ...(period ? [{ start:period.start, end:period.end, entries }] : [])];
    const daily = new Map(entries.map((entry) => [String(entry.enrollmentId), {...entry}]));
    for (const saved of periods) for (const entry of saved.entries) {
      const key = String(entry.enrollmentId);
      if (!daily.has(key) || entry.present) daily.set(key,{...entry,admissionNumber:entry.admissionNumber});
    }
    const after = await AttendanceRegister.findOneAndUpdate(
      { ...scope, date },
      { $set: { periods, entries:[...daily.values()], version: (before?.version ?? 0) + 1 } },
      { upsert: true, returnDocument: "after", runValidators: true, session },
    ).lean();
    await teacherAudit(
      session,
      req.teacher!,
      correcting ? "attendance corrected" : "attendance recorded",
      "attendance register",
      after._id,
      { reason, period:period?.start, before, after },
    );
  });
  res.json({ status: "success" });
};

export const saveSubjectMeetings: RequestHandler = async (req, res) => {
  fields(req.body, ["dates", "weekly", "version"]);
  const weekly: Slot[] | undefined = req.body.weekly;
  check(weekly === undefined || (Array.isArray(weekly) && weekly.length <= 70 && req.body.dates === undefined), "Choose weekly lesson periods");
  for (const slot of weekly ?? []) {
    fields(slot, ["day","start","end"]);
    check(Number.isInteger(slot.day) && slot.day >= 0 && slot.day <= 6 && validTime(slot.start) && validTime(slot.end) && slot.start < slot.end, "Enter a valid lesson day and time");
  }
  const values: unknown = req.body.dates ?? (weekly ? [] : undefined);
  check(Array.isArray(values) && values.length <= 366, "Enter up to 366 subject meeting dates");
  const dates = values.map((value) => dateOnly(value, "Meeting date")).sort();
  check(new Set(dates).size === dates.length, "Choose each meeting date only once");
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session);
    check(context.subjectId, "Choose a subject teaching assignment", 404);
    const scope = registerScope(context);
    check(
      dates.every((date) => schoolDay(context, date)),
      "Meeting dates must be eligible school days in this term",
      409,
    );
    const before = await SubjectMeetings.findOne(scope).session(session).lean();
    requireVersion(req.body.version, before?.version ?? 0);
    check(weekly || !before?.weekly?.length, "Edit the weekly timetable for this subject", 409);
    if (weekly) {
      check(weekly.every((slot) => !context.weekendDays.includes(slot.day)), "Choose a school day");
      for (const day = new Date(context.term.start + "T00:00:00Z"); day.toISOString().slice(0,10) <= context.term.end; day.setUTCDate(day.getUTCDate()+1)) {
        const date = day.toISOString().slice(0,10);
        if (schoolDay(context,date) && weekly.some((slot) => slot.day === day.getUTCDay())) dates.push(date);
      }
      for (const register of await AttendanceRegister.find(scope).select("date").session(session).lean()) {
        if (!dates.includes(register.date)) dates.push(register.date);
      }
      dates.sort();
    }
    check(
      !(await AttendanceRegister.exists({
        ...scope,
        date: { $nin: dates },
      }).session(session)),
      "A meeting with saved attendance cannot be removed",
      409,
    );
    const after = await SubjectMeetings.findOneAndUpdate(
      scope,
      { $set: { dates, ...(weekly ? {weekly} : {}), version: (before?.version ?? 0) + 1 } },
      { upsert: true, returnDocument: "after", session, runValidators: true },
    ).lean();
    if (weekly) await validateTimetable(context.scope, session);
    await teacherAudit(
      session,
      req.teacher!,
      "subject meeting dates saved",
      "subject meetings",
      after._id,
      { before, after },
    );
  });
  res.json({ status: "success" });
};
