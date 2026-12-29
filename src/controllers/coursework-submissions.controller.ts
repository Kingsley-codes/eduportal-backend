import type { RequestHandler } from "express";
import mongoose, { type ClientSession, type Types } from "mongoose";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import { check, newToken, text } from "../helpers/platform.js";
import { CourseworkScore, CourseworkSubmission, Scorebook } from "../models/coursework.model.js";
import { MediaCleanup } from "../models/platform.model.js";
import Student from "../models/student.model.js";
import { authorizedBook, bookRoster } from "../services/coursework.service.js";
import { recordId } from "../services/family.service.js";
import {
  configurePrivateMedia,
  imageSignature,
} from "../services/media.service.js";
import { teachingContext } from "../services/teaching.service.js";
import { studentOffering } from "./student-subjects.controller.js";
import { FeeAssessment, FeeLedgerEntry } from "../models/fees.model.js";
import { netPaidForAssessment } from "../services/fee-assessments.service.js";

async function studentTasks(
  studentId: Types.ObjectId,
  session?: ClientSession,
) {
  const choice = await studentOffering(studentId, session);
  if (!choice) return [];
  const { enrollmentId, ...scope } = choice.selector;
  const subjectIds = choice.offerings.subjects
    .filter(
      ({ compulsory, subjectId }) =>
        compulsory ||
        choice.selected?.optionalSubjectIds.some((id) => id.equals(subjectId)),
    )
    .map(({ subjectId }) => subjectId);
  const books = await Scorebook.find({
    ...scope,
    subjectId: { $in: subjectIds },
  })
    .session(session ?? null)
    .lean();
  return books.flatMap((book) =>
    book.components.flatMap((component) =>
      component.task?.status === "published"
        ? [
            {
              bookId: book._id,
              componentId: component._id,
              enrollmentId,
              subjectId: book.subjectId,
              subject: choice.offerings.subjects.find(({ subjectId }) =>
                subjectId.equals(book.subjectId),
              )?.name,
              label: component.label,
              maxUnits: component.maxUnits,
              instructions: component.task.instructions,
              imageCount: component.task.photos?.length ?? 0,
              deadline: component.task.deadline,
              accepting: choice.today <= component.task.deadline,
            },
          ]
        : [],
    ),
  );
}

export const readStudentAssignments: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const tasks = await studentTasks(req.student!);
  const submitted = await CourseworkSubmission.find({
    studentId: req.student!,
    bookId: { $in: tasks.map(({ bookId }) => bookId) },
  })
    .select("bookId componentId createdAt")
    .lean();
  const scores = await CourseworkScore.find({
    enrollmentId: { $in: tasks.map(({ enrollmentId }) => enrollmentId) },
    bookId: { $in: tasks.map(({ bookId }) => bookId) },
  }).select("bookId componentId units feedback").lean();
  const termId = tasks[0] && (await Scorebook.findById(tasks[0].bookId).select("termId").lean())?.termId;
  const assessment = termId ? await FeeAssessment.findOne({ studentId: req.student!, termId, status: "configured" }).lean() : null;
  const ledger = assessment ? await FeeLedgerEntry.find({ assessmentId: assessment._id, status: "successful" }).lean() : [];
  const resultsAllowed = Boolean(assessment && netPaidForAssessment(assessment.totalKobo, ledger) >= assessment.totalKobo);
  res.json({
    status: "success",
    data: tasks.map((task) => ({
      ...task,
      submittedAt:
        submitted.find(
          ({ bookId, componentId }) =>
            bookId.equals(task.bookId) && componentId.equals(task.componentId),
        )?.createdAt ?? null,
      overdue: !task.accepting,
      graded: resultsAllowed && scores.some((score) => score.bookId.equals(task.bookId) && score.componentId.equals(task.componentId)),
      ...(resultsAllowed ? { score: scores.find((score) => score.bookId.equals(task.bookId) && score.componentId.equals(task.componentId)) ?? null } : {}),
    })),
  });
};

export const submissionUpload: RequestHandler = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 5, fields: 1, fieldSize: 10000 },
}).array("photos", 5);

export const submitAssignment: RequestHandler = async (req, res) => {
  const bookId = recordId(req.params.bookId);
  const componentId = recordId(req.params.componentId);
  const studentId = req.student!;
  const files = Array.isArray(req.files) ? req.files : [];
  const response =
    req.body.response === undefined || req.body.response === ""
      ? ""
      : text(req.body.response, "Response", 10000);
  check(
    (files.length > 0 || response.length > 0) &&
      files.every(
        ({ buffer }) =>
          imageSignature(buffer) && (buffer[0] === 0xff || buffer[0] === 0x89),
      ),
    "Add a written response or one to five JPG or PNG images",
  );
  async function target(session?: ClientSession) {
    const task = (await studentTasks(studentId, session)).find(
      (item) =>
        item.bookId.equals(bookId) && item.componentId.equals(componentId),
    );
    check(
      task?.accepting,
      "This assignment is unavailable or its deadline has passed",
      409,
    );
    const scope = { bookId, componentId, enrollmentId: task.enrollmentId };
    check(
      !(await CourseworkSubmission.exists(scope).session(session ?? null)),
      "You have already submitted this assignment",
      409,
    );
    return scope;
  }
  await target();
  if (files.length) configurePrivateMedia();
  const jobs: Types.ObjectId[] = [];
  const photos: { publicId: string; format: string }[] = [];
  try {
    for (const { buffer } of files) {
      const publicId = `coursework/${newToken()}`;
      const job = await MediaCleanup.create({
        publicId,
        notBefore: new Date(Date.now() + 3600000),
      });
      jobs.push(job._id);
      const photo = await new Promise<{ publicId: string; format: string }>(
        (resolve, reject) => {
          cloudinary.uploader
            .upload_stream(
              {
                public_id: publicId,
                type: "authenticated",
                resource_type: "image",
                allowed_formats: ["jpg", "jpeg", "png"],
                timeout: 30000,
              },
              (error, result) => {
                if (error || !result)
                  reject(new Error("Assignment image upload failed"));
                else
                  resolve({
                    publicId: result.public_id,
                    format: result.format,
                  });
              },
            )
            .end(buffer);
        },
      );
      photos.push(photo);
    }
    await mongoose.connection.transaction(async (session) => {
      const scope = await target(session);
      check(
        await Student.exists({ _id: studentId, status: "active" }).session(
          session,
        ),
        "This account cannot submit assignments",
        403,
      );
      await CourseworkSubmission.create([{ ...scope, studentId, response, photos }], {
        session,
      });
      await MediaCleanup.deleteMany({ _id: { $in: jobs } }, { session });
    });
  } catch (error) {
    await MediaCleanup.updateMany(
      { _id: { $in: jobs } },
      { notBefore: new Date() },
    ).catch(() => undefined);
    throw error;
  }
  res.status(201).json({ status: "success" });
};

export const readSubmissions: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  const book = await authorizedBook(context, req.params.bookId);
  const componentId = recordId(req.params.componentId);
  check(
    book.components.some(
      ({ _id, kind }) => _id.equals(componentId) && kind === "assignment",
    ),
    "Assignment unavailable",
    404,
  );
  const roster = await bookRoster(context, book);
  const data = await CourseworkSubmission.find({
    bookId: book._id,
    componentId,
    enrollmentId: { $in: roster.map(({ enrollmentId }) => enrollmentId) },
  }).lean();
  res.json({
    status: "success",
    data: data.map((item) => ({
      enrollmentId: item.enrollmentId,
      submittedAt: item.createdAt,
      imageCount: item.photos.length,
      response: item.response,
    })),
  });
};

export const openAssignmentPhoto: RequestHandler = async (req, res) => {
  const index = Number(req.params.index);
  check(Number.isInteger(index) && index >= 0 && index < 3, "Assignment image unavailable", 404);
  const task = (await studentTasks(req.student!)).find(
    (item) => item.bookId.equals(recordId(req.params.bookId)) && item.componentId.equals(recordId(req.params.componentId)),
  );
  const book = task && await Scorebook.findById(task.bookId).lean();
  const component = book?.components.find(({ _id }) => _id.equals(task!.componentId));
  const photo = component?.task?.photos?.[index];
  check(photo, "Assignment image unavailable", 404);
  configurePrivateMedia();
  const url = cloudinary.utils.private_download_url(photo.publicId, photo.format, {
    type: "authenticated", resource_type: "image", expires_at: Math.floor(Date.now() / 1000) + 60,
  });
  res.setHeader("Cache-Control", "private, no-store");
  res.redirect(url);
};

export const openTeacherAssignmentPhoto: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  const book = await authorizedBook(context, req.params.bookId);
  const componentId = recordId(req.params.componentId);
  const component = book.components.find(({ _id, kind }) => _id.equals(componentId) && kind === "assignment");
  const index = Number(req.params.index);
  check(Number.isInteger(index) && index >= 0 && index < 3, "Assignment image unavailable", 404);
  const photo = component?.task?.photos?.[index];
  check(photo, "Assignment image unavailable", 404);
  configurePrivateMedia();
  const url = cloudinary.utils.private_download_url(photo.publicId, photo.format, {
    type: "authenticated", resource_type: "image", expires_at: Math.floor(Date.now() / 1000) + 60,
  });
  res.setHeader("Cache-Control", "private, no-store");
  res.redirect(url);
};

export const openSubmissionPhoto: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  const book = await authorizedBook(context, req.params.bookId);
  const componentId = recordId(req.params.componentId);
  const enrollmentId = recordId(req.params.enrollmentId);
  const roster = await bookRoster(context, book);
  check(
    roster.some((student) => student.enrollmentId.equals(enrollmentId)),
    "Submission unavailable",
    404,
  );
  const item = await CourseworkSubmission.findOne({
    bookId: book._id,
    componentId,
    enrollmentId,
  }).lean();
  const photo = item?.photos[Number(req.params.index)];
  check(photo, "Submission image unavailable", 404);
  configurePrivateMedia();
  const url = cloudinary.utils.private_download_url(
    photo.publicId,
    photo.format,
    {
      type: "authenticated",
      resource_type: "image",
      expires_at: Math.floor(Date.now() / 1000) + 60,
    },
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.redirect(url);
};
