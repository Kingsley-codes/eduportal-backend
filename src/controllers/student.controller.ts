import type { RequestHandler } from "express";
import { updateOwnProfile } from "../services/profile.service.js";
import { check } from "../helpers/platform.js";
import { feeAssessmentsForStudents } from "../services/fee-assessments.service.js";
import { createAuthHandlers } from "./auth.controller.js";

export const auth = createAuthHandlers("student");

export const updateProfile: RequestHandler = async (req, res) => {
  await updateOwnProfile("student", req.student, req.body);
  res.json({ status: "success", message: "Profile updated" });
};

export const listOwnFeeAssessments: RequestHandler = async (req, res) => {
  check(req.student, "Authentication required", 401);
  const data = await feeAssessmentsForStudents([req.student]);
  res.json({ status: "success", data });
};
