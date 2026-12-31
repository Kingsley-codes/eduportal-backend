import type { RequestHandler } from "express";
import mongoose from "mongoose";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import { check, fields, newToken, text } from "../helpers/platform.js";
import { Subject } from "../models/academics.model.js";
import AuditLog from "../models/audit.log.model.js";
import {
  assessmentKinds,
  CourseworkScore,
  CourseworkSubmission,
  GradingScale,
  Scorebook,
  TermReport,
} from "../models/coursework.model.js";
import {
  audit,
  dateOnly,
  requireVersion,
  writeAcademicContext,
} from "../services/academics.service.js";
import {
  authorizedBook,
  bookRoster,
  changeScores,
  courseworkView,
  marks,
} from "../services/coursework.service.js";
import { recordId } from "../services/family.service.js";
import { teacherAudit, teachingContext } from "../services/teaching.service.js";
import { MediaCleanup } from "../models/platform.model.js";
import { configurePrivateMedia, imageSignature } from "../services/media.service.js";

export const assignmentUpload: RequestHandler = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 3, fields: 5 },
}).array("photos", 3);

export const readCoursework: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  const books = await courseworkView(context);
  const subjects = await Subject.find({
    _id: { $in: books.map(({ subjectId }) => subjectId) },
  })
    .select("name")
    .lean();
  res.json({
    status: "success",
    data: books.map((book) => ({
      ...book,
      subjectName:
        subjects.find(({ _id }) => _id.equals(book.subjectId))?.name ??
        "Subject",
    })),
  });
};

export const configureAssessment: RequestHandler = async (req, res) => {
  fields(req.body, ["version", "components"]);
  const input: unknown = req.body.components;
  check(
    Array.isArray(input) && input.length > 0 && input.length <= 8,
    "Enter 1 to 8 assessment components",
  );
  const components = input.map((item: unknown) => {
    fields(item, ["kind", "label", "marks"]);
    const row = item as Record<string, unknown>;
    const kind = assessmentKinds.find((value) => value === row.kind);
    check(kind, "Choose assignment, test or exam");
    const maxUnits = marks(row.marks);
    check(maxUnits > 0, "Component maxima must be positive");
    return { kind, maxUnits, label: text(row.label, "Component name", 80) };
  });
  check(
    new Set(components.map(({ label }) => label.toLowerCase())).size ===
      components.length,
    "Component names must be unique",
  );
  check(
    components.reduce((sum, item) => sum + item.maxUnits, 0) === 10000,
    "Component maxima must total exactly 100 marks",
  );
  check(
    assessmentKinds.every(
      (kind, index) =>
        components.filter((item) => item.kind === kind).length <=
        [5, 2, 1][index]!,
    ),
    "Use at most five assignments, two tests and one exam",
  );
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session);
    check(context.subjectId, "Choose a subject teaching assignment", 403);
    const filter = { ...context.scope, subjectId: context.subjectId };
    const before = await Scorebook.findOne(filter).session(session).lean();
    requireVersion(req.body.version, before?.version ?? 0);
    if (before) {
      check(
        !before.components.some(
          ({ task, publishedBefore }) => task || publishedBefore,
        ) &&
          !(await CourseworkScore.exists({ bookId: before._id }).session(
            session,
          )),
        "An assessment structure locks after assignments, marks or publication exist",
        409,
      );
    }
    const after = await Scorebook.findOneAndUpdate(
      filter,
      {
        $set: { components, version: (before?.version ?? 0) + 1 },
      },
      { upsert: true, returnDocument: "after", session, runValidators: true },
    ).lean();
    await teacherAudit(
      session,
      req.teacher!,
      "assessment structure saved",
      "scorebook",
      after._id,
      { before, after },
    );
  });
  res.json({ status: "success" });
};

export const saveCourseworkAssignment: RequestHandler = async (req, res) => {
  fields(req.body, ["version", "instructions", "deadline", "status", "removePhotoIndexes"]);
  const instructions = text(req.body.instructions, "Instructions", 4000);
  const deadline = dateOnly(req.body.deadline, "Deadline");
  const status: unknown = req.body.status;
  check(
    status === "draft" || status === "published",
    "Choose draft or publish",
  );
  const files = Array.isArray(req.files) ? req.files : [];
  const version = Number(req.body.version);
  let removePhotoIndexes: number[] = [];
  if (req.body.removePhotoIndexes !== undefined) {
    try { removePhotoIndexes = JSON.parse(String(req.body.removePhotoIndexes)); } catch { check(false, "Invalid image removal list"); }
    check(Array.isArray(removePhotoIndexes) && removePhotoIndexes.every((index) => Number.isSafeInteger(index) && index >= 0), "Invalid image removal list");
  }
  check(
    files.every(({ buffer }) => imageSignature(buffer) && (buffer[0] === 0xff || buffer[0] === 0x89)),
    "Use JPG or PNG assignment images",
  );
  if (files.length) configurePrivateMedia();
  const jobs: mongoose.Types.ObjectId[] = [];
  const photos: { publicId: string; format: string }[] = [];
  try {
    for (const { buffer } of files) {
      const publicId = `coursework/${newToken()}`;
      const job = await MediaCleanup.create({ publicId, notBefore: new Date(Date.now() + 3600000) });
      jobs.push(job._id);
      const photo = await new Promise<{ publicId: string; format: string }>((resolve, reject) => {
        cloudinary.uploader.upload_stream({ public_id: publicId, type: "authenticated", resource_type: "image", allowed_formats: ["jpg", "jpeg", "png"], timeout: 30000 }, (error, result) => {
          if (error || !result) reject(new Error("Assignment image upload failed"));
          else resolve({ publicId: result.public_id, format: result.format });
        }).end(buffer);
      });
      photos.push(photo);
    }
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session);
    check(context.subjectId, "Choose a subject teaching assignment", 403);
    const book = await authorizedBook(context, req.params.bookId, session);
    requireVersion(version, book.version);
    const componentId = recordId(req.params.componentId);
    const component = book.components.find(({ _id }) =>
      _id.equals(componentId),
    );
    check(
      component?.kind === "assignment",
      "Choose an assignment component",
      404,
    );
    const oldPhotos = component.task?.photos ?? [];
    check(removePhotoIndexes.every((index) => index < oldPhotos.length), "An assignment image no longer exists", 409);
    const retainedPhotos = oldPhotos.filter((_, index) => !removePhotoIndexes.includes(index));
    check(retainedPhotos.length + files.length <= 3, "Choose no more than three images.");
    check(
      deadline >= context.today &&
        deadline >= context.term.start &&
        deadline <= context.term.end,
      "Choose a deadline from today through the end of this term",
    );
    if (component.task?.status === "published") {
      check(
        status === "published",
        "Published assignments cannot return to draft",
        409,
      );
      if (
        await CourseworkSubmission.exists({
          bookId: book._id,
          componentId,
        }).session(session)
      )
        check(
          instructions === component.task.instructions &&
            deadline >= component.task.deadline &&
            !files.length && removePhotoIndexes.length === 0,
          "After submission, you can only extend the deadline",
          409,
        );
    }
    const after = {
      instructions,
      deadline,
      status,
      photos: [...retainedPhotos, ...photos],
    };
    await Scorebook.updateOne(
      { _id: book._id, "components._id": componentId },
      { $set: { "components.$.task": after }, $inc: { version: 1 } },
      { session },
    );
    if (files.length || removePhotoIndexes.length) {
      await MediaCleanup.deleteMany({ _id: { $in: jobs } }, { session });
      for (const photo of oldPhotos.filter((_, index) => removePhotoIndexes.includes(index) || files.length))
        await MediaCleanup.updateOne(
          { publicId: photo.publicId },
          { $set: { notBefore: new Date() } },
          { upsert: true, session },
        );
    }
    await teacherAudit(
      session,
      req.teacher!,
      "assignment saved",
      "scorebook",
      book._id,
      { componentId, before: component.task, after },
    );
  });
  } catch (error) {
    if (jobs.length)
      await MediaCleanup.updateMany({ _id: { $in: jobs } }, { notBefore: new Date() }).catch(() => undefined);
    throw error;
  }
  res.json({ status: "success" });
};

export const saveCourseworkScores: RequestHandler = async (req, res) => {
  fields(req.body, ["version", "changes", "reason"]);
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session);
    const book = await authorizedBook(context, req.params.bookId, session);
    await changeScores(
      context,
      book,
      req.params.componentId,
      req.body,
      req.teacher!,
      session,
    );
  });
  res.json({ status: "success" });
};

export const publishScores: RequestHandler = async (req, res) => {
  fields(req.body, ["version", "published", "reason"]);
  const published: unknown = req.body.published;
  check(typeof published === "boolean", "Choose publish or unpublish");
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session);
    const book = await authorizedBook(context, req.params.bookId, session);
    requireVersion(req.body.version, book.version);
    const componentId = recordId(req.params.componentId);
    const component = book.components.find(({ _id }) =>
      _id.equals(componentId),
    );
    check(component, "Assessment component unavailable", 404);
    check(
      !context.subjectId || component.kind !== "exam",
      "Only the class teacher may publish exam scores",
      403,
    );
    check(
      component.published !== published,
      "This publication state is already current",
      409,
    );
    const roster = await bookRoster(context, book, session);
    const ids = roster.map(({ enrollmentId }) => enrollmentId);
    if (published) {
      const count = await CourseworkScore.countDocuments({
        bookId: book._id,
        componentId,
        enrollmentId: { $in: ids },
      }).session(session);
      check(
        ids.length && count === ids.length,
        "Enter every eligible student's marks before publishing",
        409,
      );
    } else {
      check(
        !(await TermReport.exists({
          ...context.scope,
          status: "published",
          "snapshot.subjects.subjectId": book.subjectId,
        }).session(session)),
        "Published reports lock the scores used in them",
        409,
      );
    }
    const reason = !published
      ? text(req.body.reason, "Unpublication reason", 500)
      : undefined;
    await Scorebook.updateOne(
      { _id: book._id, "components._id": componentId },
      {
        $set: {
          "components.$.published": published,
          "components.$.publishedBefore": true,
        },
        $inc: { version: 1 },
      },
      { session },
    );
    await teacherAudit(
      session,
      req.teacher!,
      published ? "marks published" : "marks unpublished",
      "scorebook",
      book._id,
      { componentId, reason, before: component.published, after: published },
    );
  });
  res.json({ status: "success" });
};

export const readScorePublication: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  const book = await authorizedBook(context, req.params.bookId);
  const componentId = recordId(req.params.componentId);
  check(
    book.components.some(({ _id }) => _id.equals(componentId)),
    "Assessment component unavailable",
    404,
  );
  const events = await AuditLog.find({
    targetType: "scorebook",
    targetId: book._id,
    action: { $in: ["marks published", "marks unpublished"] },
    "details.componentId": componentId,
  })
    .sort({ timestamp: -1, _id: -1 })
    .select("action timestamp details.reason")
    .limit(50)
    .lean();
  const data = events.map(({ _id, action, timestamp, details }) => ({
    _id,
    action,
    timestamp,
    reason: details?.reason,
  }));
  res.json({ status: "success", data });
};

export const readGradingScale: RequestHandler = async (_req, res) => {
  res.json({
    status: "success",
    data: await GradingScale.findById("school").lean(),
  });
};

export const saveGradingScale: RequestHandler = async (req, res) => {
  fields(req.body, ["version", "bands"]);
  const input: unknown = req.body.bands;
  check(
    Array.isArray(input) && input.length > 0 && input.length <= 20,
    "Enter 1 to 20 grade bands",
  );
  const bands = input
    .map((item: unknown) => {
      fields(item, ["minimum", "label"]);
      const row = item as Record<string, unknown>;
      return {
        minimum: marks(row.minimum),
        label: text(row.label, "Grade label", 20),
      };
    })
    .sort((a, b) => b.minimum - a.minimum);
  check(
    bands.at(-1)?.minimum === 0 &&
      new Set(bands.map(({ minimum }) => minimum)).size === bands.length,
    "Grade thresholds must be unique and start at zero",
  );
  await mongoose.connection.transaction(async (session) => {
    await writeAcademicContext(session);
    const before = await GradingScale.findById("school")
      .session(session)
      .lean();
    requireVersion(req.body.version, before?.version ?? 0);
    const after = await GradingScale.findByIdAndUpdate(
      "school",
      {
        $set: { bands, version: (before?.version ?? 0) + 1 },
      },
      { upsert: true, returnDocument: "after", session, runValidators: true },
    ).lean();
    await audit(
      session,
      req.admin!,
      "grading scale saved",
      "grading scale",
      undefined,
      { before, after },
    );
  });
  res.json({ status: "success" });
};
