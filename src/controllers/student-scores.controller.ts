import type { RequestHandler } from "express";
import type { Types } from "mongoose";
import { check } from "../helpers/platform.js";
import {
  CourseworkScore,
  Scorebook,
  type assessmentKinds,
} from "../models/coursework.model.js";
import { studentOffering } from "./student-subjects.controller.js";
import { FeeAssessment, FeeLedgerEntry } from "../models/fees.model.js";
import { netPaidForAssessment } from "../services/fee-assessments.service.js";

type PublishedScore = {
  componentId: Types.ObjectId;
  subjectId: Types.ObjectId;
  assessment: string;
  kind: (typeof assessmentKinds)[number];
  units: number;
  maxUnits: number;
};

export async function publishedScoresForStudent(studentId: Types.ObjectId) {
  const choice = await studentOffering(studentId);
  if (!choice) return [];
  const assessment = await FeeAssessment.findOne({ studentId, termId: choice.selector.termId, status: "configured" }).lean();
  const ledger = assessment ? await FeeLedgerEntry.find({ assessmentId: assessment._id, status: "successful" }).lean() : [];
  const fullyPaid = Boolean(assessment && netPaidForAssessment(assessment.totalKobo, ledger) >= assessment.totalKobo);

  const { enrollmentId, ...scope } = choice.selector;
  const subjects = choice.offerings.subjects.filter(
    ({ compulsory, subjectId }) =>
      compulsory ||
      choice.selected?.optionalSubjectIds.some((id) => id.equals(subjectId)),
  );
  const names = new Map(
    subjects.map(({ subjectId, name }) => [String(subjectId), name]),
  );
  const scores = await Scorebook.aggregate<PublishedScore>([
    {
      $match: {
        ...scope,
        subjectId: { $in: subjects.map(({ subjectId }) => subjectId) },
        "components.published": true,
      },
    },
    { $unwind: "$components" },
    { $match: { "components.published": true } },
    {
      $lookup: {
        from: CourseworkScore.collection.name,
        let: { book: "$_id", component: "$components._id" },
        pipeline: [
          {
            $match: {
              enrollmentId,
              $expr: {
                $and: [
                  { $eq: ["$bookId", "$$book"] },
                  { $eq: ["$componentId", "$$component"] },
                ],
              },
            },
          },
          { $project: { _id: 0, units: 1 } },
        ],
        as: "score",
      },
    },
    { $unwind: "$score" },
    {
      $project: {
        _id: 0,
        componentId: "$components._id",
        subjectId: 1,
        assessment: "$components.label",
        kind: "$components.kind",
        units: "$score.units",
        maxUnits: "$components.maxUnits",
      },
    },
  ]);
  return scores
    .filter((score) => score.kind !== "exam" || fullyPaid)
    .map(({ subjectId, ...score }) => ({
      ...score,
      subject: names.get(String(subjectId)),
    }))
    .sort((a, b) => (a.subject ?? "").localeCompare(b.subject ?? ""));
}

export const readStudentScores: RequestHandler = async (req, res) => {
  check(req.student, "Authentication required", 401);
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ status: "success", data: await publishedScoresForStudent(req.student) });
};
