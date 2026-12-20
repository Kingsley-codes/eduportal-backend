import type { RequestHandler } from "express";
import AuditLog from "../models/audit.log.model.js";
import Admin from "../models/admin.model.js";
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

export const listAudit: RequestHandler = async (req, res) => {
  const page = Number(req.query.page ?? 1);
  check(
    Number.isSafeInteger(page) && page > 0 && page <= 100000,
    "Invalid page",
  );
  const from = req.query.from ? dateOnly(req.query.from, "Start date") : null;
  const to = req.query.to ? dateOnly(req.query.to, "End date") : null;
  check(
    !from || !to || from <= to,
    "The end date must be on or after the start date",
  );
  const search = req.query.q
    ? new RegExp(escapeRegex(text(req.query.q, "Search", 100)), "i")
    : null;
  const actors = search
    ? await Admin.find({
        $or: [{ firstName: search }, { lastName: search }, { adminID: search }],
      })
        .select("_id")
        .lean()
    : [];
  const filter = {
    ...(req.query.targetType
      ? { targetType: text(req.query.targetType, "Record type", 60) }
      : {}),
    ...(req.query.actor ? { admin: recordId(req.query.actor) } : {}),
    ...(req.query.target ? { targetId: recordId(req.query.target) } : {}),
    ...(search
      ? {
          $or: [
            { action: search },
            { targetType: search },
            { admin: { $in: actors.map(({ _id }) => _id) } },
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
      .select("admin userId action targetType targetId timestamp")
      .sort({ timestamp: -1, _id: -1 })
      .skip((page - 1) * 25)
      .limit(25)
      .populate("admin", "firstName lastName adminID")
      .lean(),
    AuditLog.countDocuments(filter),
  ]);
  res.json({
    status: "success",
    data: { items: entries, page, total, pageSize: 25 },
  });
};

export const auditDetail: RequestHandler = async (req, res) => {
  const event = await AuditLog.findById(recordId(req.params.id))
    .select("admin userId action targetType targetId timestamp details")
    .populate("admin", "firstName lastName adminID")
    .lean();
  check(event, "Audit event not found", 404);
  res.json({
    status: "success",
    data: { ...event, details: redact(event.details) },
  });
};
