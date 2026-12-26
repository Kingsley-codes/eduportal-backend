import { Schema, model } from "mongoose";
import { classTermFields, classTermIndex } from "./coursework.model.js";

const reference = { type: Schema.Types.ObjectId, required: true } as const;
const note = new Schema(
  {
    ...classTermFields,
    subjectId: reference,
    subjectName: { type: String, required: true },
    studentId: reference,
    teacherId: reference,
    teacherName: { type: String, required: true },
    body: { type: String, required: true },
    replies: [{
      teacherId: reference,
      teacherName: { type: String, required: true },
      body: { type: String, required: true, maxlength: 2000 },
      createdAt: { type: Date, required: true, default: Date.now },
    }],
  },
  { timestamps: true },
);
note.index({ ...classTermIndex, createdAt: -1 });
export const TeacherNote = model("TeacherNote", note);

const message = new Schema(
  {
    ...classTermFields,
    assignmentId: reference,
    studentId: reference,
    parentId: reference,
    sender: { type: String, enum: ["teacher", "parent"], required: true },
    body: { type: String, required: true },
  },
  { timestamps: true },
);
message.index({ assignmentId: 1, studentId: 1, parentId: 1, createdAt: -1 });
export const ClassMessage = model("ClassMessage", message);

const notice = new Schema(
  {
    ...classTermFields,
    teacherId: reference,
    className: { type: String, required: true },
    title: { type: String, required: true },
    body: { type: String, required: true },
    studentIds: [Schema.Types.ObjectId],
    parentIds: [Schema.Types.ObjectId],
    audience: {
      type: String,
      enum: ["students", "parents", "both"],
      required: true,
    },
  },
  { timestamps: true },
);
notice.index({ studentIds: 1, createdAt: -1 });
notice.index({ parentIds: 1, createdAt: -1 });
export const ClassNotice = model("ClassNotice", notice);
