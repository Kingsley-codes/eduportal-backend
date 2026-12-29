import { Schema, model } from "mongoose";

const id = Schema.Types.ObjectId;
const reference = { type: id, required: true } as const;
export const classTermFields = {
  sessionId: reference,
  termId: reference,
  armId: reference,
};
export const classTermIndex = { sessionId: 1, termId: 1, armId: 1 } as const;

export const assessmentKinds = ["assignment", "test", "exam"] as const;
const upload = new Schema(
  {
    publicId: { type: String, required: true },
    format: { type: String, required: true },
  },
  { _id: false },
);
const task = new Schema(
  {
    instructions: { type: String, required: true },
    deadline: { type: String, required: true },
    status: { type: String, enum: ["draft", "published"], required: true },
    photos: { type: [upload], default: [] },
  },
  { _id: false },
);

const component = new Schema({
  kind: { type: String, enum: assessmentKinds, required: true },
  label: { type: String, required: true },
  maxUnits: { type: Number, required: true },
  task,
  published: { type: Boolean, default: false },
  publishedBefore: { type: Boolean, default: false },
});

const book = new Schema(
  {
    ...classTermFields,
    subjectId: reference,
    components: { type: [component], required: true },
    version: { type: Number, required: true },
  },
  { timestamps: true },
);
book.index({ ...classTermIndex, subjectId: 1 }, { unique: true });
export const Scorebook = model("Scorebook", book);

const score = new Schema(
  {
    bookId: reference,
    componentId: reference,
    enrollmentId: reference,
    units: { type: Number, required: true },
    feedback: String,
    actorId: reference,
  },
  { timestamps: true },
);
score.index({ bookId: 1, componentId: 1, enrollmentId: 1 }, { unique: true });
export const CourseworkScore = model("CourseworkScore", score);

const submission = new Schema(
  {
    bookId: reference,
    componentId: reference,
    enrollmentId: reference,
    studentId: reference,
    response: { type: String, default: "" },
    photos: { type: [upload], default: [] },
  },
  { timestamps: true },
);
submission.index(
  { bookId: 1, componentId: 1, enrollmentId: 1 },
  { unique: true },
);
export const CourseworkSubmission = model("CourseworkSubmission", submission);

const gradeBand = new Schema(
  {
    minimum: { type: Number, required: true },
    label: { type: String, required: true },
  },
  { _id: false },
);
export const GradingScale = model(
  "GradingScale",
  new Schema(
    {
      _id: { type: String, required: true },
      bands: { type: [gradeBand], required: true },
      version: { type: Number, required: true },
    },
    { timestamps: true },
  ),
);

const pendingReportRevision = new Schema({
  snapshot: { type: Schema.Types.Mixed, required: true },
  sourceHash: { type: String, required: true },
  reason: { type: String, required: true },
  createdBy: { type: id, required: true },
  createdAt: { type: Date, required: true },
}, { _id: false });
const reportVersion = new Schema({
  snapshot: Schema.Types.Mixed,
  sourceHash: String,
  comment: String,
  principalComment: String,
  status: String,
  version: Number,
  changedBy: { type: id, required: true },
  changedAt: { type: Date, required: true },
  reason: { type: String, required: true },
}, { _id: false });
const report = new Schema(
  {
    ...classTermFields,
    enrollmentId: reference,
    studentId: reference,
    comment: { type: String, required: true },
    principalComment: { type: String, default: "", maxlength: 2000 },
    principalCommentBy: { type: id, default: null },
    principalCommentAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ["draft", "submitted", "returned", "approved", "published"],
      required: true,
    },
    snapshot: Schema.Types.Mixed,
    sourceHash: String,
    reviewNote: String,
    pendingRevision: { type: pendingReportRevision, default: null },
    history: { type: [reportVersion], default: [] },
    version: { type: Number, required: true },
  },
  { timestamps: true },
);
report.index({ ...classTermIndex, enrollmentId: 1 }, { unique: true });
export const TermReport = model("TermReport", report);
