import type { ClientSession, Types } from "mongoose";
import AuditLog from "../models/audit.log.model.js";
import {
  AcademicRevision,
  AcademicSession,
  ClassArm,
  ClassLevel,
  Department,
} from "../models/academics.model.js";
import { School } from "../models/platform.model.js";
import { check, fields, text } from "../helpers/platform.js";
import { recordId } from "./family.service.js";

export function dateOnly(value: unknown, label: string) {
  const date = text(value, label, 10);
  const parsed = new Date(`${date}T00:00:00Z`);
  check(
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(parsed.valueOf()) &&
      parsed.toISOString().slice(0, 10) === date,
    `${label} must be a valid calendar date`,
  );
  return date;
}

export function schoolDate(timezone: string, date = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return ["year", "month", "day"]
    .map((part) => parts.find(({ type }) => type === part)?.value)
    .join("-");
}

export async function audit(
  session: ClientSession,
  actor: Types.ObjectId,
  action: string,
  targetType: string,
  targetId: Types.ObjectId | undefined,
  details: object,
) {
  await AuditLog.create(
    [
      {
        admin: actor,
        action,
        targetType,
        ...(targetId ? { targetId } : {}),
        details,
      },
    ],
    { session },
  );
}

export async function writeAcademicContext(session: ClientSession) {
  await AcademicRevision.updateOne(
    { _id: "placement" },
    { $inc: { revision: 1 } },
    { session, upsert: true },
  );
  const school = await School.findById("school").session(session).lean();
  check(
    school,
    "Provision the school before changing its academic session",
    409,
  );
  return school;
}

export async function resolveTerm(
  sessionId: Types.ObjectId,
  termId: Types.ObjectId,
  transaction?: ClientSession,
) {
  const academicSession = await AcademicSession.findById(sessionId)
    .session(transaction ?? null)
    .lean();
  const term = academicSession?.terms.find((entry) => entry._id.equals(termId));
  check(
    academicSession && term,
    "The selected term does not belong to that session",
    409,
  );
  return { academicSession, term };
}

export function placementInput(body: Record<string, unknown>) {
  return {
    levelId: recordId(body.levelId),
    armId: body.armId ? recordId(body.armId) : null,
    departmentId: body.departmentId ? recordId(body.departmentId) : null,
  };
}

export async function validatePlacement(
  placement: ReturnType<typeof placementInput>,
  session: ClientSession | null,
  allowGeneralLevelOnly = false,
) {
  const { levelId, armId } = placement;
  const level = await ClassLevel.findOne({ _id: levelId, active: true })
    .session(session)
    .lean();
  check(level, "Select an active class level", 409);
  const arm = armId
    ? await ClassArm.findOne({ _id: armId, active: true, levelId })
        .session(session)
        .lean()
    : null;
  if (armId) {
    check(arm, "Select an active class arm in the chosen level", 409);
  } else {
    check(
      !level.usesDepartments &&
        (allowGeneralLevelOnly ||
          !(await ClassArm.exists({ active: true, levelId }).session(session))),
      "Select a class arm for this level",
      409,
    );
  }
  const departmentId = level.usesDepartments ? arm?.departmentId : null;
  const department = departmentId
    ? await Department.findOne({
        _id: departmentId,
        levelIds: levelId,
        active: true,
      })
        .session(session)
        .lean()
    : null;
  check(
    !level.usesDepartments || department,
    "The selected class needs an active department for this level",
    409,
  );
  check(
    !placement.departmentId || departmentId?.equals(placement.departmentId),
    "The department must match the selected class",
    409,
  );
  return {
    levelId,
    armId,
    departmentId: department?._id ?? null,
    className: arm ? `${level.name} ${arm.name}` : level.name,
    departmentName: department?.name ?? "",
  };
}

export function requireVersion(received: unknown, current: number) {
  check(Number.isSafeInteger(received), "A record version is required");
  check(
    received === current,
    "This record changed. Reload and try again.",
    409,
  );
}

export function parseTerms(input: unknown, start: string, end: string) {
  check(
    Array.isArray(input) && input.length > 0 && input.length <= 8,
    "Enter between one and eight terms",
  );
  const terms = input
    .map((value: unknown) => {
      fields(value, ["id", "name", "start", "end", "calendar"]);
      const item = value as Record<string, unknown>;
      const term = {
        name: text(item.name, "Term name"),
        start: dateOnly(item.start, "Term start"),
        end: dateOnly(item.end, "Term end"),
      };
      check(
        term.start >= start && term.end <= end && term.start <= term.end,
        "Each term must fit within the session",
      );
      const days = item.calendar;
      check(
        days === undefined || (Array.isArray(days) && days.length <= 50),
        "A term can contain up to 50 calendar entries",
      );
      const calendar = (days ?? []).map((value: unknown) => {
        fields(value, ["kind", "name", "start", "end"]);
        const entry = value as Record<string, unknown>;
        const kind = text(entry.kind, "Calendar entry type", 20);
        check(
          [
            "resumption",
            "instruction",
            "revision",
            "exam",
            "holiday",
            "closing",
            "extension",
            "event",
          ].includes(kind),
          "Unknown calendar entry type",
        );
        const first = dateOnly(entry.start, "Calendar start");
        const last = dateOnly(entry.end, "Calendar end");
        check(
          first >= term.start && last <= term.end && first <= last,
          "Calendar entries must fit within their term",
        );
        return {
          kind,
          name: text(entry.name, "Calendar entry name"),
          start: first,
          end: last,
        };
      });
      return {
        ...term,
        calendar,
        ...(item.id ? { _id: recordId(item.id) } : {}),
      };
    })
    .sort((a, b) => a.start.localeCompare(b.start));
  check(
    new Set(terms.map(({ name }) => name.toLowerCase())).size === terms.length,
    "Term names must be unique",
  );
  const ids = terms.flatMap((term) => (term._id ? [String(term._id)] : []));
  check(ids.length === new Set(ids).size, "A term cannot be entered twice");
  terms.forEach((term, index) => {
    if (index > 0)
      check(terms[index - 1]!.end < term.start, "Terms cannot overlap");
  });
  return terms;
}

type TermCalendar = Awaited<ReturnType<typeof resolveTerm>>["term"];

export function schoolDay(context: { term: TermCalendar; weekendDays: number[] }, date: string) {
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
