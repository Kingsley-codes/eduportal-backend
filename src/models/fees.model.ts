import { Schema, model } from "mongoose";

const objectId = Schema.Types.ObjectId;
const feeItem = new Schema(
  {
    name: { type: String, required: true },
    description: String,
    optional: { type: Boolean, default: false },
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
    optionalItemNames: { type: [String], default: [] },
    optionalItemsLocked: { type: Boolean, default: false },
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

const ledgerEntry = new Schema(
  {
    studentId: { type: objectId, required: true, index: true },
    assessmentId: { type: objectId, required: true, index: true },
    parentId: { type: objectId, default: null },
    kind: {
      type: String,
      enum: ["online", "cash", "transfer", "refund"],
      required: true,
    },
    amountKobo: { type: Number, required: true, validate: Number.isSafeInteger },
    currency: { type: String, default: "NGN", required: true },
    status: {
      type: String,
      enum: ["pending", "successful", "failed", "reversed"],
      default: "pending",
      required: true,
    },
    provider: { type: String, enum: ["flutterwave", "manual"], required: true },
    providerReference: { type: String, sparse: true },
    txRef: { type: String, sparse: true },
    linkedEntryId: { type: objectId, default: null },
    method: String,
    notes: String,
    reason: String,
    actorId: { type: objectId, default: null },
    verifiedAt: Date,
    providerData: Schema.Types.Mixed,
  },
  { timestamps: true },
);
ledgerEntry.index({ txRef: 1 }, { unique: true, sparse: true });
ledgerEntry.index({ provider: 1, providerReference: 1 }, { unique: true, sparse: true });
ledgerEntry.index({ assessmentId: 1, status: 1, createdAt: -1 });
export const FeeLedgerEntry = model("FeeLedgerEntry", ledgerEntry);
