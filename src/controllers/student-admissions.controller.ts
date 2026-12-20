import mongoose from "mongoose";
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
import { writeAcademicContext } from "../services/academics.service.js";
import {
  configurePrivateMedia,
  imageSignature,
} from "../services/media.service.js";
import {
  applicationDetails,
  applicationFields,
  checkApplicationLevel,
} from "../services/student-admissions.service.js";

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
  const publicId = "admissions/" + newToken();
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
      throw new HttpError(400, "The application form is invalid");
    }
  }
  fields(body, [...applicationFields, "email", "password"]);
  const values = body as Record<string, unknown>;
  const { levelId, departmentId, ...details } = applicationDetails(values);
  const address = email(values.email);
  const credential = password(values.password);
  await checkApplicationLevel(levelId, departmentId);
  check(
    !(await Student.exists({ email: address })),
    "An account or application already exists for this email. Check application status or contact your school.",
    409,
  );
  const passwordHash = await bcrypt.hash(credential, 12);
  const photo = req.file ? await uploadPhoto(req.file.buffer) : undefined;
  await mongoose.connection.transaction(async (session) => {
    await writeAcademicContext(session);
    await checkApplicationLevel(levelId, departmentId, session);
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
      admission: {
        _id: id,
        status: "pending",
        levelId,
        departmentId,
        submittedAt: new Date(),
        passwordHash,
      },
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
          action: "student application submitted",
          targetType: "admission",
          targetId: id,
        },
      ],
      { session },
    );
  });
  res.status(201).json({ status: "success", data: { status: "pending" } });
};

export const applicationStatus: RequestHandler = async (req, res) => {
  fields(req.body, ["email", "password"]);
  const address = email(req.body.email);
  const entered = password(req.body.password);
  const student = await Student.findOne({
    email: address,
    "admission._id": { $exists: true },
  })
    .select("+admission +admission.passwordHash +password")
    .lean();
  const application = student?.admission;
  const hash =
    application?.status === "approved"
      ? student?.password
      : application?.passwordHash;
  check(
    application && hash && (await bcrypt.compare(entered, hash)),
    "Invalid application credentials",
    401,
  );
  res.json({
    status: "success",
    data: {
      status: application.status,
      submittedAt: application.submittedAt,
      ...(application.reason ? { reason: application.reason } : {}),
      ...(application.status === "approved" && student?.StudentID
        ? { admissionNumber: student.StudentID }
        : {}),
    },
  });
};
