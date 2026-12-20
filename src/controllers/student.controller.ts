import mongoose, { type ClientSession, type Types } from "mongoose";
import type { RequestHandler } from "express";
import bcrypt from "bcrypt";
import { v2 as cloudinary } from "cloudinary";
import { ClassLevel, Department } from "../models/academics.model.js";
import { MediaCleanup } from "../models/platform.model.js";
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
import { dateOnly, writeAcademicContext } from "../services/academics.service.js";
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
  check(
    gender === "male" || gender === "female",
    "Choose a gender option",
  );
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
    levelId: recordId(body.levelId),
    departmentId: body.departmentId ? recordId(body.departmentId) : null,
  };
}

async function registrationPlacement(
  levelId: Types.ObjectId,
  departmentId: Types.ObjectId | null,
  session?: ClientSession,
) {
  const level = await ClassLevel.findOne({ _id: levelId, active: true })
    .session(session ?? null)
    .lean();
  check(level, "Choose an active class level", 409);
  check(
    Boolean(departmentId) === level.usesDepartments,
    level.usesDepartments
      ? "Choose a department"
      : "This class level does not use departments",
  );
  const department = departmentId
    ? await Department.findOne({
        _id: departmentId,
        active: true,
        levelIds: levelId,
      }).session(session ?? null).lean()
    : null;
  check(!departmentId || department, "The selected department is unavailable for this level", 409);
  return { levelId, class: level.name, ...(department ? { department: department.name } : {}) };
}

export const registrationOptions: RequestHandler = async (_req, res) => {
  const [levels, departments] = await Promise.all([
    ClassLevel.find({ active: true })
      .select("name usesDepartments")
      .sort({ name: 1 })
      .lean(),
    Department.find({ active: true })
      .select("name levelIds")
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
    data: { levels, departments, photoAvailable },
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
  const { levelId, departmentId, ...details } = registrationDetails(values);
  const address = email(values.email);
  const credential = password(values.password);
  await registrationPlacement(levelId, departmentId);
  check(
    !(await Student.exists({ email: address })),
    "A student account already uses this email.",
    409,
  );
  const passwordHash = await bcrypt.hash(credential, 12);
  const photo = req.file ? await uploadPhoto(req.file.buffer) : undefined;
  await mongoose.connection.transaction(async (session) => {
    await writeAcademicContext(session);
    const placement = await registrationPlacement(levelId, departmentId, session);
    check(
      !(await Student.exists({ email: address }).session(session)),
      "A student account already uses this email",
      409,
    );
    const id = new mongoose.Types.ObjectId();
    await new Student({
      ...details,
      _id: id,
      email: address,
      status: "pending",
      ...placement,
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
  const student = await Student.findOne({ email: address }).select("+password").lean();
  check(
    student?.password && (await bcrypt.compare(entered, student.password)),
    "Invalid student credentials",
    401,
  );
  res.json({
    status: "success",
    data: {
      status: student.status,
      submittedAt: student.createdAt,
      ...(student.StudentID ? { admissionNumber: student.StudentID } : {}),
    },
  });
};
