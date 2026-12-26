import { randomBytes } from "node:crypto";
import { Schema, model } from "mongoose";

const transaction = new Schema(
  {
    transactionId: { type: String, required: true, unique: true, immutable: true },
    ledgerEntryId: { type: Schema.Types.ObjectId, required: true, unique: true, index: true },
    studentId: { type: Schema.Types.ObjectId, required: true, index: true },
    assessmentId: { type: Schema.Types.ObjectId, required: true, index: true },
    paidByType: { type: String, enum: ["student", "parent"], default: "parent", required: true },
    paidById: { type: Schema.Types.ObjectId, default: null },
    paidByName: { type: String, default: "" },
    kind: { type: String, required: true },
    amountKobo: { type: Number, required: true, validate: Number.isSafeInteger },
    method: { type: String, default: "" },
    status: { type: String, required: true },
    provider: { type: String, required: true },
    providerReference: { type: String, default: "" },
    txRef: { type: String, default: "" },
    notes: { type: String, default: "" },
    reason: { type: String, default: "" },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { timestamps: false },
);

transaction.pre("validate", function () {
  if (!this.transactionId) {
    this.transactionId = `EPT-${new Date().getFullYear()}-${randomBytes(5).toString("hex").toUpperCase()}`;
  }
});
transaction.index({ createdAt: -1, _id: -1 });

export const Transaction = model("Transaction", transaction);
