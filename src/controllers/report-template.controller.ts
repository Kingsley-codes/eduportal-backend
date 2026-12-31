import mongoose from "mongoose";
import type { RequestHandler } from "express";
import { check, fields } from "../helpers/platform.js";
import { audit } from "../services/academics.service.js";
import { School } from "../models/platform.model.js";

export const reportFieldKeys = ["subjects", "grades", "positions", "overallPosition", "attendance", "teacherComment", "principalComment", "promotion"] as const;
const defaultFields = [...reportFieldKeys];

export const readReportTemplate: RequestHandler = async (_req, res) => {
  const school = await School.findById("school").select("reportTemplate reportFields").lean();
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ status: "success", data: { template: school?.reportTemplate ?? "formal", fields: school?.reportFields?.length ? school.reportFields : defaultFields } });
};

export const saveReportTemplate: RequestHandler = async (req, res) => {
  fields(req.body, ["template", "fields"]);
  check(req.body.template === "formal" || req.body.template === "editorial", "Choose a report layout");
  check(Array.isArray(req.body.fields) && req.body.fields.length > 0 && req.body.fields.every((key: unknown) => reportFieldKeys.includes(key as typeof reportFieldKeys[number])), "Choose one or more supported report sections");
  const selected = req.body.fields as string[];
  check(new Set(selected).size === selected.length, "Select each report section once");
  const result = await mongoose.connection.transaction(async (session) => {
    const before = await School.findById("school").session(session).lean();
    check(before, "School settings are not available", 409);
    const after = await School.findByIdAndUpdate("school", { $set: { reportTemplate: req.body.template, reportFields: selected }, $inc: { revision: 1 } }, { session, returnDocument: "after" }).lean();
    check(after, "School settings are not available", 409);
    await audit(session, req.admin!, "report template settings updated", "school", undefined, { before: { template: before.reportTemplate, fields: before.reportFields }, after: { template: after.reportTemplate, fields: after.reportFields } });
    return after;
  });
  res.json({ status: "success", data: { template: result.reportTemplate, fields: result.reportFields } });
};
