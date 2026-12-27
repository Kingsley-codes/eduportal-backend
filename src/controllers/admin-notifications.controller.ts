import type { RequestHandler } from "express";
import { check, fields, text, encrypt } from "../helpers/platform.js";
import Student from "../models/student.model.js";
import Parent from "../models/parent.model.js";
import Teacher from "../models/teacher.model.js";
import { EmailJob } from "../models/platform.model.js";

const categories = ["parents", "students", "teachers"] as const;

export const createAdminNotification: RequestHandler = async (req, res) => {
  fields(req.body, ["targets", "title", "body"]);
  check(Array.isArray(req.body.targets) && req.body.targets.length > 0 && req.body.targets.every((target: unknown) => categories.includes(target as typeof categories[number])), "Select at least one valid audience");
  const title = text(req.body.title, "Notification title", 120);
  const body = text(req.body.body, "Notification message", 5000);
  const jobs: Array<{ accountId: unknown; category: string; to: string; subject: string; encryptedBody: string }> = [];
  for (const target of new Set(req.body.targets as typeof categories[number][])) {
    const accounts = target === "parents"
      ? await Parent.find({ status: "active", email: { $type: "string" } }).select("_id email").lean()
      : target === "students"
        ? await Student.find({ status: "active", email: { $type: "string" } }).select("_id email").lean()
        : await Teacher.find({ status: "active", email: { $type: "string" } }).select("_id email").lean();
    for (const account of accounts) jobs.push({ accountId: account._id, category: target.slice(0, -1), to: account.email, subject: title, encryptedBody: encrypt(body) });
  }
  check(jobs.length > 0, "No active accounts were found for the selected audience", 404);
  await EmailJob.insertMany(jobs, { ordered: false });
  res.status(202).json({ status: "success", data: { recipients: jobs.length }, message: "Notification queued for email delivery." });
};
