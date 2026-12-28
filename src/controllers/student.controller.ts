import mongoose from "mongoose";
import type { RequestHandler } from "express";
import bcrypt from "bcrypt";
import { v2 as cloudinary } from "cloudinary";
import { ClassArm, ClassLevel, Department } from "../models/academics.model.js";
import { MediaCleanup, StatusHistory } from "../models/platform.model.js";
import Student from "../models/student.model.js";
import AuditLog from "../models/audit.log.model.js";
import {
  check,
  email,
  fields,
  HttpError,
  newToken,
  password,
  text,
} from "../helpers/platform.js";
import {
  dateOnly,
  placementInput,
  validatePlacement,
  writeAcademicContext,
} from "../services/academics.service.js";
import {
  configurePrivateMedia,
  imageSignature,
} from "../services/media.service.js";
import { familyPhone, recordId } from "../services/family.service.js";
import { studentContacts } from "../services/student-contacts.service.js";
import { updateOwnProfile } from "../services/profile.service.js";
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

const registrationFields = [
  "firstName",
  "lastName",
  "address",
  "phone",
  "dateOfBirth",
  "gender",
  "previousSchool",
  "contact",
  "secondContact",
  "levelId",
  "armId",
  "departmentId",
];

function registrationDetails(body: Record<string, unknown>) {
  const birth = body.dateOfBirth
    ? dateOnly(body.dateOfBirth, "Date of birth")
    : null;
  check(
    !birth || new Date(birth) <= new Date(),
    "Date of birth cannot be in the future",
  );
  const gender = body.gender;
  check(gender === "male" || gender === "female", "Choose a gender option");
  return {
    firstName: text(body.firstName, "First name"),
    lastName: text(body.lastName, "Last name"),
    address: text(body.address, "Residential address", 300),
    phone: body.phone ? familyPhone(body.phone, "Student phone number") : "",
    dateOfBirth: birth ? new Date(birth) : null,
    gender,
    previousSchool: body.previousSchool
      ? text(body.previousSchool, "Previous school")
      : "",
    ...studentContacts(body),
    placement: placementInput(body),
  };
}

export const registrationOptions: RequestHandler = async (_req, res) => {
  const [levels, departments, arms] = await Promise.all([
    ClassLevel.find({ active: true })
      .select("name usesDepartments")
      .sort({ name: 1 })
      .lean(),
    Department.find({ active: true })
      .select("name levelIds")
      .sort({ name: 1 })
      .lean(),
    ClassArm.find({ active: true })
      .select("name levelId departmentId")
      .sort({ name: 1 })
      .lean(),
  ]);
  const photoAvailable = [
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
  ].every((key) => Boolean(process.env[key]));
  res.json({
    status: "success",
    data: { levels, departments, arms, photoAvailable },
  });
};

async function uploadPhoto(buffer: Buffer) {
  check(imageSignature(buffer), "Choose a JPG, JPEG, PNG or WebP image");
  configurePrivateMedia();
  const publicId = "students/" + newToken();
  const cleanup = await MediaCleanup.create({
    publicId,
    notBefore: new Date(Date.now() + 3600000),
  });
  const photo = await new Promise<{ public_id: string; format: string }>(
    (resolve, reject) => {
      cloudinary.uploader
        .upload_stream(
          {
            public_id: publicId,
            type: "authenticated",
            resource_type: "image",
            allowed_formats: ["jpg", "jpeg", "png", "webp"],
            transformation: [{ width: 800, height: 800, crop: "limit" }],
            timeout: 30000,
          },
          (error, result) => {
            if (error || !result)
              reject(new HttpError(503, "Photo upload failed. Try again."));
            else resolve(result);
          },
        )
        .end(buffer);
    },
  );
  return {
    publicId: photo.public_id,
    format: photo.format,
    cleanupId: cleanup._id,
  };
}

export const registerStudent: RequestHandler = async (req, res) => {
  let body: unknown = req.body;
  if (req.is("multipart/form-data")) {
    fields(body, ["application"]);
    try {
      body = JSON.parse(text(req.body.application, "Application", 20000));
    } catch {
      throw new HttpError(400, "The registration form is invalid");
    }
  }
  fields(body, [...registrationFields, "email", "password"]);
  const values = body as Record<string, unknown>;
  const { placement, ...details } = registrationDetails(values);
  const address = email(values.email);
  const credential = password(values.password);
  await validatePlacement(placement, null, true);
  check(
    !(await Student.exists({ email: address, status: { $ne: "rejected" } })),
    "A student account already uses this email.",
    409,
  );
  const passwordHash = await bcrypt.hash(credential, 12);
  const photo = req.file ? await uploadPhoto(req.file.buffer) : undefined;
  await mongoose.connection.transaction(async (session) => {
    await writeAcademicContext(session);
    const target = await validatePlacement(placement, session, true);
    check(
      !(await Student.exists({ email: address, status: { $ne: "rejected" } }).session(session)),
      "A student account already uses this email",
      409,
    );
    const rejected = await Student.findOne({ email: address, status: "rejected" }).select("+password").session(session);
    if (rejected) {
      rejected.set({ ...details, status: "pending", password: passwordHash, levelId: target.levelId, armId: target.armId, class: target.className, department: target.departmentName, ...(photo ? { profilePhoto: { publicId: photo.publicId, format: photo.format } } : {}) });
      rejected.__v += 1;
      await rejected.save({ session });
      if (photo) await MediaCleanup.deleteOne({ _id: photo.cleanupId }, { session });
      await AuditLog.create([{ userId: rejected._id, action: "student application resubmitted", targetType: "student", targetId: rejected._id }], { session });
      return;
    }
    const id = new mongoose.Types.ObjectId();
    await new Student({
      ...details,
      _id: id,
      email: address,
      status: "pending",
      levelId: target.levelId,
      armId: target.armId,
      class: target.className,
      department: target.departmentName,
      password: passwordHash,
      ...(photo
        ? { profilePhoto: { publicId: photo.publicId, format: photo.format } }
        : {}),
    }).save({ session });
    if (photo)
      await MediaCleanup.deleteOne({ _id: photo.cleanupId }, { session });
    await AuditLog.create(
      [
        {
          userId: id,
          action: "student registered",
          targetType: "student",
          targetId: id,
        },
      ],
      { session },
    );
  });
  res.status(201).json({ status: "success", data: { status: "pending" } });
};

export const registrationStatus: RequestHandler = async (req, res) => {
  fields(req.body, ["email", "password"]);
  const address = email(req.body.email);
  const entered = password(req.body.password);
  const student = await Student.findOne({ email: address })
    .select("+password")
    .lean();
  check(
    student?.password && (await bcrypt.compare(entered, student.password)),
    "Invalid student credentials",
    401,
  );
  const rejection = student.status === "rejected"
    ? await StatusHistory.findOne({ accountId: student._id, category: "student", status: "rejected" }).sort({ createdAt: -1 }).select("reason").lean()
    : null;
  res.json({
    status: "success",
    data: {
      status: student.status,
      submittedAt: student.createdAt,
      ...(student.StudentID ? { admissionNumber: student.StudentID } : {}),
      ...(rejection ? { rejectionReason: rejection.reason } : {}),
    },
  });
};
