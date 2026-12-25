import { createHmac, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import multer from "multer";
import { check, fields, HttpError } from "../helpers/platform.js";
import { TermReport } from "../models/coursework.model.js";
import {
  authorizedBook,
  bookRoster,
  changeScores,
  marks,
} from "../services/coursework.service.js";
import { recordId } from "../services/family.service.js";
import { readScoreTable } from "../services/score-import.service.js";
import { teachingContext } from "../services/teaching.service.js";

export const importUpload: RequestHandler = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 },
}).single("file");

function signPreview(data: unknown[]) {
  const secret = process.env.JWT_SECRET;
  check(secret, "Import confirmation is unavailable", 503);
  return createHmac("sha256", secret)
    .update(JSON.stringify(["score import", ...data]))
    .digest();
}

export const previewScoreImport: RequestHandler = async (req, res) => {
  const context = await teachingContext(req);
  check(context.subjectId, "Choose a subject teaching assignment", 403);
  const book = await authorizedBook(context, req.params.bookId);
  const id = recordId(req.params.componentId);
  const component = book.components.find(({ _id }) => _id.equals(id));
  check(component, "Assessment component unavailable", 404);
  check(req.file, "Choose an Excel or Word document");
  const table = await readScoreTable(req.file.buffer, req.file.originalname);
  const roster = await bookRoster(context, book);
  const locked = await TermReport.find({
    ...context.scope,
    status: "published",
  })
    .select("enrollmentId")
    .lean();
  const byNumber = new Map(
    roster
      .filter(({ admissionNumber }) => admissionNumber)
      .map((item) => [item.admissionNumber.toUpperCase(), item]),
  );
  const seen = new Set<string>();
  const rows = table.map((row) => {
    const key = row.admissionNumber.toUpperCase();
    const student = byNumber.get(key);
    let error = "";
    if (row.formula)
      error = "Use plain values, without formulas or cell errors";
    else if (!student)
      error = "Admission number is outside this subject roster or missing";
    else if (seen.has(key)) error = "Duplicate student";
    else if (
      locked.some(({ enrollmentId }) =>
        enrollmentId.equals(student.enrollmentId),
      )
    )
      error = "Published report locks this student's marks";
    else {
      try {
        if (marks(row.score) > component.maxUnits)
          error = "Score exceeds the assessment maximum";
      } catch (failure) {
        if (!(failure instanceof HttpError)) throw failure;
        error = failure.message;
      }
    }
    seen.add(key);
    return {
      ...row,
      error,
      name: student?.name,
      enrollmentId: student?.enrollmentId,
    };
  });
  const changes = rows.map((row) => ({
    enrollmentId: row.enrollmentId,
    marks: row.score,
  }));
  const hash = rows.every(({ error }) => !error)
    ? signPreview([req.teacher, book._id, id, book.version, changes]).toString(
        "hex",
      )
    : null;
  res.json({
    status: "success",
    data: {
      rows,
      version: book.version,
      hash,
      needsReason: component.publishedBefore,
    },
  });
};

export const confirmScoreImport: RequestHandler = async (req, res) => {
  fields(req.body, ["version", "changes", "reason", "hash"]);
  await mongoose.connection.transaction(async (session) => {
    const context = await teachingContext(req, session);
    const book = await authorizedBook(context, req.params.bookId, session);
    const id = recordId(req.params.componentId);
    const hash: unknown = req.body.hash;
    check(
      typeof hash === "string" &&
        /^[a-f0-9]{64}$/.test(hash) &&
        timingSafeEqual(
          Buffer.from(hash, "hex"),
          signPreview([
            req.teacher,
            book._id,
            id,
            book.version,
            req.body.changes,
          ]),
        ),
      "The preview changed. Upload and review the file again.",
      409,
    );
    await changeScores(context, book, id, req.body, req.teacher!, session);
  });
  res.json({ status: "success" });
};
