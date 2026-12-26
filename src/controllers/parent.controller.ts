import type { RequestHandler } from "express";
import bcrypt from "bcrypt";
import mongoose from "mongoose";
import { AcademicSession } from "../models/academics.model.js";
import { School } from "../models/platform.model.js";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import AuditLog from "../models/audit.log.model.js";
import { check, fields, password } from "../helpers/platform.js";
import {
  checkUniqueEmail,
  familyIdentity,
  familyPhone,
  linkedStudentStatuses,
  lookupStudent,
  studentSummary,
} from "../services/family.service.js";
import { updateOwnProfile } from "../services/profile.service.js";
import { feeAssessmentsForStudents } from "../services/fee-assessments.service.js";
import { recordId } from "../services/family.service.js";
import { createAuthHandlers } from "./auth.controller.js";

export const auth = createAuthHandlers("parent");

export const updateProfile: RequestHandler = async (req, res) => {
  await updateOwnProfile("parent", req.parent, req.body);
  res.json({ status: "success", message: "Profile updated" });
};

export const listOwnFeeAssessments: RequestHandler = async (req, res) => {
  check(req.parent, "Authentication required", 401);
  const parent = await Parent.findById(req.parent).select("children").lean();
  check(parent, "Parent account not found", 404);
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  check(Number.isSafeInteger(page) && page > 0 && [10, 20, 50, 100].includes(pageSize), "Invalid pagination settings");
  const school = await School.findById("school").select("activeSessionId activeTermId").lean();
  const sessionWasSelected = Object.hasOwn(req.query, "sessionId");
  const termWasSelected = Object.hasOwn(req.query, "termId");
  const sessionId = sessionWasSelected
    ? (req.query.sessionId ? recordId(req.query.sessionId) : undefined)
    : school?.activeSessionId;
  const activeSessionSelected = Boolean(
    sessionId && school?.activeSessionId?.equals(sessionId),
  );
  const termId = termWasSelected
    ? (req.query.termId ? recordId(req.query.termId) : undefined)
    : (activeSessionSelected ? school?.activeTermId : undefined);
  const data = await feeAssessmentsForStudents(parent.children, {
    ...(sessionId ? { sessionId } : {}),
    ...(termId ? { termId } : {}),
    page,
    pageSize,
  });
  const sessions = await AcademicSession.find().select("name terms.name").sort({ createdAt: -1 }).lean();
  res.json({ status: "success", data: { ...data, sessions, activeSessionId: school?.activeSessionId, activeTermId: school?.activeTermId } });
};

export const registerParent: RequestHandler = async (req, res) => {
  fields(req.body, ["firstName", "lastName", "email", "password", "phone"]);
  const person = familyIdentity(req.body);
  const parentPhone = req.body.phone
    ? familyPhone(req.body.phone, "Phone number")
    : undefined;
  const hash = await bcrypt.hash(password(req.body.password), 12);
  try {
    await mongoose.connection.transaction(async (session) => {
      const [parent] = await Parent.create(
        [
          {
            ...person,
            ...(parentPhone ? { phone: parentPhone } : {}),
            password: hash,
            status: "active",
          },
        ],
        { session },
      );
      check(parent, "Unable to create parent account", 500);
      await AuditLog.create(
        [
          {
            userId: parent._id,
            action: "parent registered",
            targetId: parent._id,
            targetType: "parent",
          },
        ],
        { session },
      );
    });
    res
      .status(201)
      .json({ status: "success", message: "Parent account created" });
  } catch (error) {
    checkUniqueEmail(error);
  }
};

function studentPreview(student: {
  _id: mongoose.Types.ObjectId;
  firstName: string;
  lastName: string;
  class?: string | null;
  StudentID?: string | null;
  studentID?: string | null;
}) {
  return {
    _id: student._id,
    firstName: student.firstName,
    lastName: student.lastName,
    class: student.class,
    StudentID: student.StudentID ?? student.studentID,
  };
}

export const previewChild: RequestHandler = async (req, res) => {
  const student = await lookupStudent(req.body);
  res.json({ status: "success", data: studentPreview(student) });
};

export const listOwnChildren: RequestHandler = async (req, res) => {
  const parent = await Parent.findById(req.parent)
    .select("children pendingChildren childRequests")
    .lean();
  check(parent, "Parent account not found", 404);
  const students = await Student.find({
    _id: { $in: parent.children },
    status: { $in: linkedStudentStatuses },
  })
    .select(studentSummary)
    .lean();
  const requestStudents = await Student.find({ _id: { $in: (parent.childRequests ?? []).map(({ studentId }) => studentId) } }).select(studentSummary).lean();
  const requestById = new Map(requestStudents.map((student) => [String(student._id), student]));
  res.json({
    status: "success",
    data: {
      children: students.map((student) => ({
        ...studentPreview(student),
        status: student.status,
      })),
      pendingCount: parent.pendingChildren?.length ?? 0,
      requests: (parent.childRequests ?? []).map((request) => ({ ...request, child: requestById.get(String(request.studentId)) ? studentPreview(requestById.get(String(request.studentId))!) : null })),
    },
  });
};

export const requestChildren: RequestHandler = async (req, res) => {
  fields(req.body, ["children"]);
  const children: unknown = req.body.children;
  check(
    Array.isArray(children) && children.length >= 1 && children.length <= 20,
    "Select between 1 and 20 children",
  );
  await mongoose.connection.transaction(async (session) => {
    const parent = await Parent.findOne({
      _id: req.parent,
      status: "active",
    }).session(session);
    check(parent, "An active parent account is required", 403);
    const known = new Set(
      [...parent.children, ...parent.pendingChildren].map(String),
    );
    const added = [];
    for (const child of children) {
      const student = await lookupStudent(child, session);
      const id = String(student._id);
      if (known.has(id)) continue;
      known.add(id);
      added.push(student._id);
    }
    if (!added.length) return;
    check(
      parent.pendingChildren.length + added.length <= 20,
      "You can have up to 20 pending requests",
    );
    await Parent.updateOne(
      { _id: parent._id },
      {
        $addToSet: { pendingChildren: { $each: added } },
        $push: { childRequests: { $each: added.map((studentId) => ({ studentId, status: "pending", requestedAt: new Date() })) } },
        $inc: { __v: 1 },
      },
      { session },
    );
    await AuditLog.create(
      [
        {
          userId: parent._id,
          action: "child links requested",
          targetId: parent._id,
          targetType: "parent",
          details: { children: added },
        },
      ],
      { session },
    );
  });
  res.status(202).json({
    status: "success",
    message: "Child link requests submitted for review",
  });
};
