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

export const readStudentScores: RequestHandler = async (req, res) => {
  check(req.student, "Authentication required", 401);
  res.setHeader("Cache-Control", "private, no-store");

  const choice = await studentOffering(req.student);
  if (!choice) {
    res.json({ status: "success", data: [] });
    return;
  }
  const assessment = await FeeAssessment.findOne({ studentId: req.student, termId: choice.selector.termId, status: "configured" }).lean();
  if (!assessment) {
    res.json({ status: "success", data: [] });
    return;
  }
  const ledger = await FeeLedgerEntry.find({ assessmentId: assessment._id, status: "successful" }).lean();
  if (netPaidForAssessment(assessment.totalKobo, ledger) < assessment.totalKobo) {
    res.json({ status: "success", data: [] });
    return;
  }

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
  const data = scores
    .map(({ subjectId, ...score }) => ({
      ...score,
      subject: names.get(String(subjectId)),
    }))
    .sort((a, b) => (a.subject ?? "").localeCompare(b.subject ?? ""));
  res.json({ status: "success", data });
};
