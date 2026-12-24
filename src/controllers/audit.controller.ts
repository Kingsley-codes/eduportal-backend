import type { RequestHandler } from "express";
import AuditLog, { ensureAuditReference } from "../models/audit.log.model.js";
import Admin from "../models/admin.model.js";
import Teacher from "../models/teacher.model.js";
import { check, text } from "../helpers/platform.js";
import { escapeRegex, recordId } from "../services/family.service.js";
import { dateOnly } from "../services/academics.service.js";

const sensitive =
  /password|token|secret|credential|encrypted|cookie|hash|dateofbirth|guardian|emergency|phone|address|ipaddress|useragent|profilephoto/i;

function redact(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (typeof (value as { toJSON?: unknown }).toJSON === "function")
    return value;
  if (Array.isArray(value)) return value.map(redact);
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      sensitive.test(key) ? "[redacted]" : redact(child),
    ]),
  );
}

function auditDates(query: Record<string, unknown>) {
  if (!query.period || query.period === "custom") {
    return {
      from: query.from ? dateOnly(query.from, "Start date") : null,
      to: query.to ? dateOnly(query.to, "End date") : null,
    };
  }
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const monday = day - ((now.getUTCDay() + 6) % 7);
  const date = (month: number, day: number) =>
    new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
  switch (query.period) {
    case "today":
      return { from: date(month, day), to: date(month, day) };
    case "yesterday":
      return { from: date(month, day - 1), to: date(month, day - 1) };
    case "this-week":
      return { from: date(month, monday), to: date(month, monday + 6) };
    case "last-week":
      return { from: date(month, monday - 7), to: date(month, monday - 1) };
    case "this-month":
      return { from: date(month, 1), to: date(month + 1, 0) };
    case "last-month":
      return { from: date(month - 1, 1), to: date(month, 0) };
    default:
      check(false, "Invalid audit period");
  }
}

export const auditFilters: RequestHandler = async (_req, res) => {
  const [actions, records] = await Promise.all([
    AuditLog.distinct("action"),
    AuditLog.distinct("targetType"),
  ]);
  res.json({
    status: "success",
    data: {
      actions: actions.filter(Boolean).sort(),
      records: records.filter(Boolean).sort(),
    },
  });
};

export const listAudit: RequestHandler = async (req, res) => {
  const page = Number(req.query.page ?? 1);
  check(
    Number.isSafeInteger(page) && page > 0 && page <= 100000,
    "Invalid page",
  );
  const { from, to } = auditDates(req.query);
  check(
    !from || !to || from <= to,
    "The end date must be on or after the start date",
  );
  const search = req.query.q
    ? new RegExp(escapeRegex(text(req.query.q, "Search", 100)), "i")
    : null;
  const [admins, teachers] = search
    ? await Promise.all([
        Admin.find({
          $or: [
            { firstName: search },
            { lastName: search },
            { adminID: search },
          ],
        })
          .select("_id")
          .lean(),
        Teacher.find({
          $or: [
            { firstName: search },
            { lastName: search },
            { teacherID: search },
          ],
        })
          .select("_id")
          .lean(),
      ])
    : [[], []];
  const actor = req.query.actor ? recordId(req.query.actor) : null;
  const filter = {
    ...(req.query.targetType
      ? { targetType: text(req.query.targetType, "Record type", 60) }
      : {}),
    ...(req.query.action
      ? { action: text(req.query.action, "Action", 120) }
      : {}),
    ...(actor
      ? { $and: [{ $or: [{ admin: actor }, { teacher: actor }] }] }
      : {}),
    ...(req.query.target ? { targetId: recordId(req.query.target) } : {}),
    ...(search
      ? {
          $or: [
            { action: search },
            { customId: search },
            { targetType: search },
            { admin: { $in: admins.map(({ _id }) => _id) } },
            { teacher: { $in: teachers.map(({ _id }) => _id) } },
          ],
        }
      : {}),
    ...(from || to
      ? {
          timestamp: {
            ...(from ? { $gte: new Date(`${from}T00:00:00.000Z`) } : {}),
            ...(to ? { $lte: new Date(`${to}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
  };
  const [entries, total] = await Promise.all([
    AuditLog.find(filter)
      .select(
        "customId admin teacher userId action targetType targetId timestamp",
      )
      .sort({ timestamp: -1, _id: -1 })
      .skip((page - 1) * 25)
      .limit(25)
      .populate("admin", "firstName lastName adminID")
      .populate("teacher", "firstName lastName teacherID")
      .lean(),
    AuditLog.countDocuments(filter),
  ]);
  res.json({
    status: "success",
    data: {
      items: await Promise.all(
        entries.map(async (entry) => ({
          ...entry,
          customId: await ensureAuditReference(entry),
        })),
      ),
      page,
      total,
      pageSize: 25,
    },
  });
};

export const auditDetail: RequestHandler = async (req, res) => {
  const event = await AuditLog.findById(recordId(req.params.id))
    .select(
      "customId admin teacher userId action targetType targetId timestamp details",
    )
    .populate("admin", "firstName lastName adminID")
    .populate("teacher", "firstName lastName teacherID")
    .lean();
  check(event, "Audit event not found", 404);
  res.json({
    status: "success",
    data: {
      ...event,
      customId: await ensureAuditReference(event),
      details: redact(event.details),
    },
  });
};
