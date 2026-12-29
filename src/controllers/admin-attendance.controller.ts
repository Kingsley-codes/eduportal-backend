import type { RequestHandler } from "express";
import { check, text } from "../helpers/platform.js";
import { recordId } from "../services/family.service.js";
import { AttendanceRegister } from "../models/teaching.model.js";
import { ClassArm, ClassLevel, Subject } from "../models/academics.model.js";
import AuditLog from "../models/audit.log.model.js";

export const listAdminAttendance: RequestHandler = async (req, res) => {
  const page = Number(req.query.page ?? 1);
  check(Number.isSafeInteger(page) && page > 0 && page <= 100000, "Invalid page");
  const filter: Record<string, unknown> = {};
  if (req.query.sessionId) filter.sessionId = recordId(req.query.sessionId);
  if (req.query.termId) filter.termId = recordId(req.query.termId);
  if (req.query.armId) filter.armId = recordId(req.query.armId);
  if (req.query.subjectId) filter.subjectId = recordId(req.query.subjectId);
  if (req.query.from || req.query.to) filter.date = { ...(req.query.from && { $gte: text(req.query.from, "Start date", 10) }), ...(req.query.to && { $lte: text(req.query.to, "End date", 10) }) };
  const [items, total] = await Promise.all([AttendanceRegister.find(filter).sort({ date: -1, _id: -1 }).skip((page - 1) * 100).limit(100).lean(), AttendanceRegister.countDocuments(filter)]);
  const [arms, subjects, levels, corrections] = await Promise.all([
    ClassArm.find({ _id: { $in: items.map((item) => item.armId) } }).select("name levelId").lean(),
    Subject.find({ _id: { $in: items.map((item) => item.subjectId).filter(Boolean) } }).select("name").lean(),
    ClassLevel.find().select("name").lean(),
    AuditLog.find({ targetType: "attendance register", targetId: { $in: items.map((item) => item._id) }, action: "attendance corrected" }).select("targetId timestamp details teacher admin").sort({ timestamp: -1 }).limit(1000).populate("teacher", "firstName lastName").populate("admin", "firstName lastName").lean(),
  ]);
  const armMap = new Map(arms.map((item) => [String(item._id), item]));
  const levelMap = new Map(levels.map((item) => [String(item._id), item.name]));
  const subjectMap = new Map(subjects.map((item) => [String(item._id), item.name]));
  const correctionMap = new Map<string, typeof corrections>();
  for (const event of corrections) correctionMap.set(String(event.targetId), [...(correctionMap.get(String(event.targetId)) ?? []), event]);
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ status: "success", data: { items: items.map((item) => ({ ...item, className: `${levelMap.get(String(armMap.get(String(item.armId))?.levelId)) ?? "Class"} ${armMap.get(String(item.armId))?.name ?? ""}`.trim(), subjectName: item.subjectId ? subjectMap.get(String(item.subjectId)) ?? "Subject" : "Class register", present: item.entries.filter((entry) => entry.present).length, absent: item.entries.filter((entry) => !entry.present).length, corrections: correctionMap.get(String(item._id)) ?? [] })), total, page, pageSize: 100 } });
};
