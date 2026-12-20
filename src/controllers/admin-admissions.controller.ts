import mongoose, { type ClientSession } from "mongoose";
import type { RequestHandler } from "express";
import { v2 as cloudinary } from "cloudinary";
import { AcademicSession, Enrollment } from "../models/academics.model.js";
import { EmailJob, StatusHistory } from "../models/platform.model.js";
import Student from "../models/student.model.js";
import {
  check,
  encrypt,
  fields,
  HttpError,
  text,
} from "../helpers/platform.js";
import { recordId, escapeRegex } from "../services/family.service.js";
import {
  audit,
  placementInput,
  requireVersion,
  schoolDate,
  validatePlacement,
  writeAcademicContext,
} from "../services/academics.service.js";
import { configurePrivateMedia } from "../services/media.service.js";
import { requireEmailConfiguration } from "../services/email.service.js";
import { assessTermFees } from "../services/fee-assessments.service.js";
import {
  applicationDetails,
  applicationFields,
  checkApplicationLevel,
} from "../services/student-admissions.service.js";

export const listAdmissions: RequestHandler = async (req, res) => {
  const status = (["pending", "approved", "rejected"] as const).find(
    (value) => value === (req.query.status ?? "pending"),
  );
  check(status, "Unknown application status");
  const page = Number(req.query.page ?? 1);
  check(
    Number.isSafeInteger(page) && page > 0 && page <= 100000,
    "Invalid page",
  );
  const filter = {
    "admission.status": status,
    ...(req.query.q
      ? {
          $or:
            text(req.query.q, "Search", 200).split(/\s+/).length > 1
              ? [
                  {
                    $expr: {
                      $regexMatch: {
                        input: { $concat: ["$firstName", " ", "$lastName"] },
                        regex: escapeRegex(String(req.query.q).trim()),
                        options: "i",
                      },
                    },
                  },
                ]
              : ["firstName", "lastName", "email"].map((key) => ({
                  [key]: new RegExp(
                    escapeRegex(String(req.query.q).trim()),
                    "i",
                  ),
                })),
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    Student.find(filter)
      .select("firstName lastName email StudentID admission")
      .sort({ "admission.submittedAt": -1, "admission._id": -1 })
      .skip((page - 1) * 25)
      .limit(25)
      .lean(),
    Student.countDocuments(filter),
  ]);
  res.json({
    status: "success",
    data: {
      items: items.map(
        ({ firstName, lastName, email, StudentID, admission }) => ({
          _id: admission!._id,
          firstName,
          lastName,
          email,
          levelId: admission!.levelId,
          departmentId: admission!.departmentId,
          status: admission!.status,
          createdAt: admission!.submittedAt,
          ...(admission!.status === "approved"
            ? { admissionNumber: StudentID }
            : {}),
        }),
      ),
      total,
      page,
      pageSize: 25,
    },
  });
};

export const admissionDetail: RequestHandler = async (req, res) => {
  const id = recordId(req.params.id);
  const student = await Student.findOne({ "admission._id": id })
    .select("+admission")
    .lean();
  check(student?.admission, "Application not found", 404);
  const { admission, profilePhoto: photo } = student;
  let photoUrl: string | null = null;
  if (photo?.publicId) {
    configurePrivateMedia();
    photoUrl = cloudinary.utils.private_download_url(
      photo.publicId,
      photo.format ?? "jpg",
      {
        type: "authenticated",
        resource_type: "image",
        expires_at: Math.floor(Date.now() / 1000) + 300,
      },
    );
  }
  res.json({
    status: "success",
    data: {
      _id: admission._id,
      firstName: student.firstName,
      lastName: student.lastName,
      email: student.email,
      address: student.address,
      phone: student.phone,
      dateOfBirth: student.dateOfBirth,
      gender: student.gender,
      previousSchool: student.previousSchool,
      guardians: [student.contact, student.secondContact].filter(Boolean),
      emergency: student.emergencyContact,
      status: admission.status,
      levelId: admission.levelId,
      departmentId: admission.departmentId,
      version: admission.version,
      reviewedBy: admission.reviewedBy,
      reviewedAt: admission.reviewedAt,
      reason: admission.reason,
      createdAt: admission.submittedAt,
      updatedAt: student.updatedAt,
      ...(admission.status === "approved"
        ? { studentId: student._id, admissionNumber: student.StudentID }
        : {}),
      photoUrl,
    },
  });
};

export const correctAdmission: RequestHandler = async (req, res) => {
  fields(req.body, [...applicationFields, "version"]);
  const id = recordId(req.params.id);
  const { levelId, departmentId, ...after } = applicationDetails(req.body);
  await mongoose.connection.transaction(async (session) => {
    await writeAcademicContext(session);
    const student = await Student.findOne({ "admission._id": id })
      .select("+admission")
      .session(session);
    const before = student?.admission;
    check(
      student && before?.status === "pending",
      "Only pending applications can be corrected",
      409,
    );
    requireVersion(req.body.version, before.version);
    await checkApplicationLevel(levelId, departmentId, session);
    await audit(session, req.admin!, "application corrected", "admission", id, {
      before: { levelId: before.levelId, departmentId: before.departmentId },
      after: { levelId, departmentId },
      reviewedFields: applicationFields,
    });
    student.set(after);
    before.levelId = levelId;
    before.departmentId = departmentId;
    before.version += 1;
    await student.save({ session });
  });
  res.json({ status: "success" });
};

async function queueDecision(
  application: {
    _id: mongoose.Types.ObjectId;
    email: string;
    firstName: string;
  },
  approved: boolean,
  session: ClientSession,
) {
  try {
    requireEmailConfiguration();
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 503) return;
    throw error;
  }
  const url = new URL(
    approved ? "/student/login" : "/student/application",
    process.env.FRONTEND_URL!,
  );
  await EmailJob.create(
    [
      {
        accountId: application._id,
        category: "student",
        to: application.email,
        subject: "Your student application has been reviewed",
        encryptedBody: encrypt(
          `Hello ${application.firstName},\n\nThe school has ${approved ? "approved" : "reviewed"} your application. Sign in to view the decision.\n\n${url.href}`,
        ),
      },
    ],
    { session },
  );
}

export const approveAdmission: RequestHandler = async (req, res) => {
  fields(req.body, ["levelId", "armId", "departmentId", "version"]);
  const id = recordId(req.params.id);
  const placement = placementInput(req.body);
  const result = await mongoose.connection.transaction(async (session) => {
    const school = await writeAcademicContext(session);
    const student = await Student.findOne({ "admission._id": id })
      .select("+admission +admission.passwordHash")
      .session(session);
    check(student?.admission, "Application not found", 404);
    const application = student.admission;
    if (application.status === "approved")
      return {
        studentId: student._id,
        admissionNumber: student.StudentID,
      };
    check(
      student.status === "pending" &&
        application.status === "pending" &&
        application.passwordHash,
      "Only pending applications can be approved",
      409,
    );
    requireVersion(req.body.version, application.version);
    check(
      school.activeSessionId && school.activeTermId,
      "Activate an academic term before approving applications",
      409,
    );
    const current = await AcademicSession.findOne({
      _id: school.activeSessionId,
      status: "active",
    })
      .session(session)
      .lean();
    const term = current?.terms.find((term) =>
      term._id.equals(school.activeTermId),
    );
    const today = schoolDate(school.timezone ?? "Africa/Lagos");
    check(term && today <= term.end, "The selected active term has ended", 409);
    const target = await validatePlacement(placement, session);
    student.class = target.className;
    student.levelId = target.levelId;
    student.department = target.departmentName;
    student.password = application.passwordHash;
    student.status = "active";
    student.$set("admissionYear", Number(today.slice(0, 4)), undefined, {
      overwriteImmutable: true,
    });
    application.status = "approved";
    application.reviewedBy = req.admin!;
    application.reviewedAt = new Date();
    student.set("admission.passwordHash", undefined);
    application.version += 1;
    await student.save({ session });
    const enrollment = await new Enrollment({
      ...target,
      studentId: student._id,
      sessionId: school.activeSessionId,
      termId: term._id,
    }).save({ session });
    await assessTermFees(
      school.activeSessionId,
      term._id,
      session,
      student._id,
    );
    await StatusHistory.create(
      [
        {
          accountId: student._id,
          actorId: req.admin!,
          category: "student",
          previousStatus: "pending",
          status: "active",
          reason: "Student application approved",
        },
      ],
      { session },
    );
    await audit(
      session,
      req.admin!,
      "student application approved",
      "admission",
      id,
      {
        before: { status: "pending" },
        after: {
          status: "approved",
          studentId: student._id,
          admissionNumber: student.StudentID,
          enrollmentId: enrollment._id,
        },
      },
    );
    await queueDecision(student, true, session);
    return { studentId: student._id, admissionNumber: student.StudentID };
  });
  res.json({ status: "success", data: result });
};

export const rejectAdmission: RequestHandler = async (req, res) => {
  fields(req.body, ["reason", "version"]);
  const reason = text(req.body.reason, "Rejection reason", 500);
  const id = recordId(req.params.id);
  await mongoose.connection.transaction(async (session) => {
    const student = await Student.findOne({ "admission._id": id })
      .select("+admission")
      .session(session);
    const application = student?.admission;
    check(
      student && application?.status === "pending",
      "Only pending applications can be rejected",
      409,
    );
    requireVersion(req.body.version, application.version);
    application.status = "rejected";
    application.reviewedBy = req.admin!;
    application.reviewedAt = new Date();
    application.reason = reason;
    application.version += 1;
    await student.save({ session });
    await audit(
      session,
      req.admin!,
      "student application rejected",
      "admission",
      id,
      {
        before: { status: "pending" },
        after: { status: "rejected" },
        reason,
      },
    );
    await queueDecision(student, false, session);
  });
  res.json({ status: "success" });
};
