import { Schema, model } from "mongoose";

const objectId = Schema.Types.ObjectId;

export const AcademicRevision = model(
  "AcademicRevision",
  new Schema({
    _id: { type: String, required: true },
    revision: { type: Number, required: true, default: 0 },
  }),
);

const named = {
  name: { type: String, required: true },
  key: { type: String, required: true },
  active: { type: Boolean, default: true },
};

const level = new Schema(
  {
    ...named,
    usesDepartments: { type: Boolean, default: false },
    rank: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
    revision: { type: Number, default: 0, select: false },
  },
  { timestamps: true },
);
level.index({ key: 1 }, { unique: true });
level.index({ rank: 1 }, { unique: true, partialFilterExpression: { rank: { $type: "number" } } });
export const ClassLevel = model("ClassLevel", level);

const arm = new Schema(
  {
    ...named,
    levelId: { type: objectId, required: true, immutable: true },
    departmentId: { type: objectId, default: null },
    revision: { type: Number, default: 0, select: false },
  },
  { timestamps: true },
);
arm.index({ levelId: 1, key: 1 }, { unique: true });
export const ClassArm = model("ClassArm", arm);

const department = new Schema(
  {
    ...named,
    levelIds: { type: [objectId], default: [] },
    revision: { type: Number, default: 0, select: false },
  },
  { timestamps: true },
);
department.index({ key: 1 }, { unique: true });
export const Department = model("Department", department);

const subject = new Schema(
  {
    ...named,
    code: { type: String, required: true },
    revision: { type: Number, default: 0, select: false },
  },
  { timestamps: true },
);
subject.index({ key: 1 }, { unique: true });
subject.index({ code: 1 }, { unique: true });
export const Subject = model("Subject", subject);

const term = new Schema({
  name: { type: String, required: true },
  start: { type: String, required: true },
  end: { type: String, required: true },
  calendar: [
    {
      _id: false,
      kind: { type: String, required: true },
      name: { type: String, required: true },
      start: { type: String, required: true },
      end: { type: String, required: true },
    },
  ],
});

export const AcademicSession = model(
  "AcademicSession",
  new Schema(
    {
      name: { type: String, required: true },
      key: { type: String, required: true, unique: true },
      start: { type: String, required: true },
      end: { type: String, required: true },
      terms: { type: [term], required: true },
      status: {
        type: String,
        enum: ["planned", "active", "closed"],
        default: "planned",
        required: true,
      },
      revision: { type: Number, default: 0, required: true },
      feeRevision: { type: Number, default: 0, select: false },
    },
    { timestamps: true },
  ),
);

const assignment = new Schema(
  {
    teacherId: { type: objectId, required: true },
    armId: { type: objectId, required: true },
    subjectId: { type: objectId, default: null },
    sessionId: { type: objectId, required: true },
    termId: { type: objectId, required: true },
    teacherName: { type: String, required: true },
    className: { type: String, required: true },
    subjectName: String,
    current: { type: Boolean, required: true, default: true },
    endedAt: Date,
  },
  { timestamps: true },
);
assignment.index(
  { sessionId: 1, termId: 1, armId: 1, subjectId: 1 },
  {
    unique: true,
    partialFilterExpression: { current: true },
  },
);
export const TeacherAssignment = model("TeacherAssignment", assignment);

const placement = {
  levelId: { type: objectId, required: true },
  armId: { type: objectId, default: null },
  departmentId: { type: objectId, default: null },
};
const promotion = new Schema(
  {
    ...placement,
    decision: { type: String, enum: ["promote", "repeat"], required: true },
    reason: { type: String, required: true },
    actorId: { type: objectId, required: true },
  },
  { _id: false },
);
const enrollment = new Schema(
  {
    ...placement,
    studentId: { type: objectId, required: true },
    sessionId: { type: objectId, required: true },
    termId: { type: objectId, required: true },
    className: { type: String, required: true },
    departmentName: { type: String, default: "" },
    placementSince: Date,
    placementHistory: [new Schema({
      ...placement, className: String, departmentName: String, effectiveFrom: Date, effectiveTo: Date,
      reason: String, actorId: objectId,
    }, { _id: false })],
    promotion,
  },
  { timestamps: true },
);
enrollment.index({ sessionId: 1, studentId: 1 }, { unique: true });
export const Enrollment = model("Enrollment", enrollment);

export const SessionRollover = model(
  "SessionRollover",
  new Schema(
    {
      fromSessionId: { type: objectId, required: true, unique: true },
      toSessionId: { type: objectId, required: true, unique: true },
      preview: { type: String, required: true },
      moved: { type: Number, required: true },
      actorId: { type: objectId, required: true },
    },
    { timestamps: true },
  ),
);
