import type { RequestHandler } from "express";
import Admin from "../models/admin.model.js";
import Student from "../models/student.model.js";
import Teacher from "../models/teacher.model.js";
import Parent from "../models/parent.model.js";
import { TermReport } from "../models/coursework.model.js";
import { AttendanceRegister } from "../models/teaching.model.js";
import { FeeLedgerEntry, FeeStructure } from "../models/fees.model.js";
import { check } from "../helpers/platform.js";

export const adminOverview: RequestHandler = async (req, res) => {
  const admin = await Admin.findById(req.admin).select("role").lean();
  check(admin, "Administrator unavailable", 401);
  const role = admin.role;
  const metrics: { label: string; value: number; href: string; detail: string }[] = [];
  if (role === "superadmin") {
    const [students, teachers, applicants, reports, fees] = await Promise.all([
      Student.countDocuments({ status: "active" }), Teacher.countDocuments({ status: "active" }),
      Student.countDocuments({ status: "pending" }), TermReport.countDocuments({ status: "submitted" }),
      FeeStructure.countDocuments({ status: "submitted" }),
    ]);
    metrics.push(
      { label: "Active students", value: students, href: "/admin/students", detail: "Enrolled accounts" },
      { label: "Active teachers", value: teachers, href: "/admin/staff", detail: "Teaching accounts" },
      { label: "Applications", value: applicants, href: "/admin/students", detail: "Awaiting admission review" },
      { label: "Reports to review", value: reports, href: "/admin/reports", detail: "Submitted this term" },
      { label: "Fee proposals", value: fees, href: "/admin/fees", detail: "Awaiting approval" },
    );
  } else if (role === "admissions") {
    const [applicants, familyReviews] = await Promise.all([
      Student.countDocuments({ status: "pending" }), Parent.countDocuments({ "pendingChildren.0": { $exists: true } }),
    ]);
    metrics.push(
      { label: "Applications", value: applicants, href: "/admin/students", detail: "Awaiting admission review" },
      { label: "Family link reviews", value: familyReviews, href: "/admin/parents", detail: "Accounts with pending requests" },
    );
  } else if (role === "records") {
    const [reports, attendance] = await Promise.all([
      TermReport.countDocuments({ status: "submitted" }), AttendanceRegister.countDocuments(),
    ]);
    metrics.push(
      { label: "Reports to review", value: reports, href: "/admin/reports", detail: "Submitted this term" },
      { label: "Attendance registers", value: attendance, href: "/admin/attendance", detail: "Saved school records" },
    );
  } else if (role === "finance") {
    const [payments, proposals] = await Promise.all([
      FeeLedgerEntry.countDocuments({ status: "pending" }), FeeStructure.countDocuments({ status: "submitted" }),
    ]);
    metrics.push(
      { label: "Payments to verify", value: payments, href: "/admin/transactions", detail: "Pending ledger entries" },
      { label: "Fee proposals", value: proposals, href: "/admin/fees", detail: "Submitted for approval" },
    );
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ status: "success", data: { role, metrics } });
};
