import { Schema, model } from "mongoose";

export const MediaCleanup = model(
  "MediaCleanup",
  new Schema(
    {
      publicId: { type: String, required: true, unique: true },
      notBefore: { type: Date, required: true, index: true },
    },
    { timestamps: true },
  ),
);

export const School = model(
  "SchoolSettings",
  new Schema(
    {
      _id: { type: String, default: "school" },
      name: { type: String, required: true },
      motto: {
        type: String,
        default: "Learning with purpose. Growing with confidence.",
      },
      contactEmail: String,
      address: String,
      contactPhone: String,
      website: String,
      logoUrl: String,
      brandColor: { type: String, default: "#521f35" },
      accentColor: { type: String, default: "#f0e3e7" },
      reportTemplate: { type: String, enum: ["formal", "editorial"], default: "formal" },
      reportFields: {
        type: [String],
        enum: ["subjects", "grades", "positions", "overallPosition", "attendance", "teacherComment", "principalComment", "promotion"],
        default: ["subjects", "grades", "positions", "overallPosition", "attendance", "teacherComment", "principalComment", "promotion"],
      },
      timezone: { type: String, default: "Africa/Lagos" },
      weekendDays: { type: [Number], default: [0, 6] },
      revision: { type: Number, default: 0 },
      activeSessionId: Schema.Types.ObjectId,
      activeTermId: Schema.Types.ObjectId,
    },
    { timestamps: true },
  ),
);

export const AccountToken = model(
  "AccountToken",
  new Schema(
    {
      accountId: { type: Schema.Types.ObjectId, required: true },
      category: {
        type: String,
        enum: ["admin", "teacher", "parent", "student"],
        required: true,
      },
      hash: { type: String, required: true, unique: true },
      purpose: { type: String, enum: ["invite", "reset"], required: true },
      version: { type: Number, required: true },
      expiresAt: { type: Date, required: true, expires: 0 },
      consumedAt: Date,
    },
    { timestamps: true },
  ),
);

export const StatusHistory = model(
  "StatusHistory",
  new Schema(
    {
      accountId: { type: Schema.Types.ObjectId, required: true, index: true },
      actorId: { type: Schema.Types.ObjectId, required: true },
      category: { type: String, required: true },
      previousStatus: String,
      status: { type: String, required: true },
      reason: { type: String, required: true },
    },
    { timestamps: true },
  ),
);

// Tokens are encrypted at rest; delivery never occurs inside a database transaction.
export const EmailJob = model(
  "EmailJob",
  new Schema(
    {
      accountId: { type: Schema.Types.ObjectId, required: true },
      category: { type: String, required: true },
      to: { type: String, required: true },
      subject: { type: String, required: true },
      encryptedBody: { type: String, required: true, select: false },
      status: {
        type: String,
        enum: ["pending", "sending", "sent", "failed"],
        default: "pending",
      },
      attempts: { type: Number, default: 0 },
      leaseUntil: Date,
      error: String,
    },
    { timestamps: true },
  ),
);
