import { Schema, model } from "mongoose";

const id = Schema.Types.ObjectId;
const scope = {
  sessionId: { type: id, required: true },
  termId: { type: id, required: true },
  armId: { type: id, required: true },
};
const scopeIndex = { sessionId: 1, termId: 1, armId: 1 } as const;

const offering = new Schema(
  {
    subjectId: { type: id, required: true },
    name: { type: String, required: true },
    compulsory: { type: Boolean, required: true },
  },
  { _id: false },
);

const offerings = new Schema(
  {
    ...scope,
    departmentId: { type: id, default: null },
    deadline: { type: String, required: true },
    subjects: { type: [offering], required: true },
    version: { type: Number, required: true },
  },
  { timestamps: true },
);
offerings.index(scopeIndex, { unique: true });
export const ClassOfferings = model("ClassOfferings", offerings);

const selection = new Schema(
  {
    ...scope,
    enrollmentId: { type: id, required: true },
    optionalSubjectIds: [id],
  },
  { timestamps: true },
);
selection.index({ ...scopeIndex, enrollmentId: 1 }, { unique: true });
export const SubjectSelection = model("SubjectSelection", selection);

const meetings = new Schema(
  {
    ...scope,
    subjectId: { type: id, required: true },
    dates: [String],
    version: { type: Number, required: true },
  },
  { timestamps: true },
);
meetings.index({ ...scopeIndex, subjectId: 1 }, { unique: true });
export const SubjectMeetings = model("SubjectMeetings", meetings);

const attendanceEntry = new Schema(
  {
    enrollmentId: { type: id, required: true },
    studentId: { type: id, required: true },
    name: { type: String, required: true },
    admissionNumber: String,
    present: { type: Boolean, required: true },
  },
  { _id: false },
);
const attendance = new Schema(
  {
    ...scope,
    subjectId: { type: id, default: null },
    date: { type: String, required: true },
    entries: { type: [attendanceEntry], required: true },
    version: { type: Number, required: true },
  },
  { timestamps: true },
);
attendance.index({ ...scopeIndex, subjectId: 1, date: 1 }, { unique: true });
export const AttendanceRegister = model("AttendanceRegister", attendance);
