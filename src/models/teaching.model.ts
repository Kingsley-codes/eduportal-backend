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

const subjectChangeRequest = new Schema({
  ...scope,
  enrollmentId: { type: id, required: true },
  studentId: { type: id, required: true },
  departmentId: { type: id, default: null },
  previousSubjectIds: { type: [id], default: [] },
  requestedSubjectIds: { type: [id], required: true },
  offeringsVersion: { type: Number, required: true },
  reason: { type: String, required: true, maxlength: 500 },
  status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", required: true },
  reviewedBy: { type: id, default: null },
  reviewedAt: { type: Date, default: null },
  reviewerNote: { type: String, default: "", maxlength: 500 },
}, { timestamps: true });
subjectChangeRequest.index({ enrollmentId: 1, status: 1, createdAt: -1 });
export const SubjectChangeRequest = model("SubjectChangeRequest", subjectChangeRequest);

const meetings = new Schema(
  {
    ...scope,
    subjectId: { type: id, required: true },
    dates: [String],
    weekly: [new Schema({ day: {type: Number, required: true}, start: {type: String, required: true}, end: {type: String, required: true} }, { _id: false })],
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
    periods: [new Schema({start:{type:String,required:true},end:{type:String,required:true},
      entries:{type:[attendanceEntry],required:true}}, {_id:false})],
    entries: { type: [attendanceEntry], required: true },
    version: { type: Number, required: true },
  },
  { timestamps: true },
);
attendance.index({ ...scopeIndex, subjectId: 1, date: 1 }, { unique: true });
export const AttendanceRegister = model("AttendanceRegister", attendance);

export const TimetableStructure = model("TimetableStructure", new Schema({
  _id: String, version: {type: Number, required: true},
  days: [new Schema({
    day: {type: Number, required: true}, opens: {type: String, required: true}, starts: {type: String, required: true}, closes: {type: String, required: true},
    breaks: [new Schema({start: {type: String, required: true}, end: {type: String, required: true}}, {_id: false})],
  }, {_id: false})],
}));
