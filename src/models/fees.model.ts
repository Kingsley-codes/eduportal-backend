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
    studentId: { type: objectId, immutable: true, required: true, index: true },
    assessmentId: { type: objectId, immutable: true, required: true, index: true },
    parentId: { type: objectId, immutable: true, default: null },
    kind: {
      type: String,
      immutable: true,
      enum: ["online", "cash", "transfer", "refund", "reversal"],
      required: true,
    },
    amountKobo: { type: Number, immutable: true, required: true, validate: Number.isSafeInteger },
    currency: { type: String, immutable: true, default: "NGN", required: true },
    status: {
      type: String,
      enum: ["pending", "successful", "failed", "reversed"],
      default: "pending",
      required: true,
    },
    provider: { type: String, immutable: true, enum: ["flutterwave", "manual"], required: true },
    providerReference: String,
    txRef: { type: String, immutable: true },
    linkedEntryId: { type: objectId, immutable: true, default: null },
    method: String,
    notes: String,
    reason: String,
    actorId: { type: objectId, immutable: true, default: null },
    verifiedAt: Date,
    providerData: Schema.Types.Mixed,
  },
  { timestamps: true, autoIndex: false },
);
ledgerEntry.index({ txRef: 1 }, { unique: true, sparse: true });
ledgerEntry.index({ provider: 1, kind: 1, providerReference: 1 }, {
  unique: true, partialFilterExpression: { providerReference: { $type: "string" } },
});
ledgerEntry.pre(["deleteOne", "deleteMany", "findOneAndDelete", "replaceOne", "findOneAndReplace"], function () {
  throw new Error("Record a linked refund to correct a payment");
});
ledgerEntry.index({ assessmentId: 1, status: 1, createdAt: -1 });
export const FeeLedgerEntry = model("FeeLedgerEntry", ledgerEntry);

// Install the required unique indexes before serving payment requests. Only retire
// legacy definitions on the known reference keys.
export async function ensureLedgerIndexes() {
  await FeeLedgerEntry.createCollection();
  const existing = await FeeLedgerEntry.collection.indexes();
  for (const index of existing) {
    const keys = Object.keys(index.key).join(",");
    if (keys === "txRef" && (!index.unique || !index.sparse) && index.name)
      await FeeLedgerEntry.collection.dropIndex(index.name);
  }
  await FeeLedgerEntry.createIndexes();
  const legacy = existing.find((index) => Object.keys(index.key).join(",") === "provider,providerReference");
  if (legacy?.name) await FeeLedgerEntry.collection.dropIndex(legacy.name);
}
