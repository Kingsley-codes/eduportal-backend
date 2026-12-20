import { Schema, model } from "mongoose";

const objectId = Schema.Types.ObjectId;
const feeItem = new Schema(
  {
    name: { type: String, required: true },
    description: String,
    amountKobo: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
  },
  { _id: false },
);

const schema = new Schema(
  {
    sessionId: {
      type: objectId,
      required: true,
    },
    termId: {
      type: objectId,
      required: true,
    },
    levelId: {
      type: objectId,
      required: true,
    },
    armId: {
      type: objectId,
      default: null,
    },
    departmentId: {
      type: objectId,
      default: null,
    },
    scopeLabel: {
      type: String,
      required: true,
    },
    items: {
      type: [feeItem],
      required: true,
    },
    totalKobo: {
      type: Number,
      required: true,
    },
    status: {
      type: String,
      enum: ["draft", "submitted", "approved", "rejected", "superseded"],
      default: "draft",
      required: true,
    },
    authorId: { type: objectId, required: true },
    reviewerId: {
      type: objectId,
      default: null,
    },
    reviewedAt: Date,
    reason: String,
    replaces: objectId,
    version: {
      type: Number,
      required: true,
      default: 0,
    },
  },
  { timestamps: true },
);
schema.index(
  { sessionId: 1, termId: 1, levelId: 1, armId: 1, departmentId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "approved" },
  },
);
export const FeeStructure = model("FeeStructure", schema);

const assessment = new Schema(
  {
    studentId: {
      type: objectId,
      required: true,
    },
    enrollmentId: {
      type: objectId,
      required: true,
    },
    sessionId: {
      type: objectId,
      required: true,
    },
    termId: {
      type: objectId,
      required: true,
    },
    sessionName: {
      type: String,
      required: true,
    },
    termName: {
      type: String,
      required: true,
    },
    className: {
      type: String,
      required: true,
    },
    structureId: {
      type: objectId,
      default: null,
    },
    items: {
      type: [feeItem],
      default: [],
    },
    totalKobo: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      required: true,
      enum: ["configured", "not_configured"],
    },
  },
  { timestamps: true },
);
assessment.index({ studentId: 1, termId: 1 }, { unique: true });
assessment.index({ sessionId: 1, termId: 1, status: 1 });
export const FeeAssessment = model("FeeAssessment", assessment);
