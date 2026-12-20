import validator from "validator";
import { Schema, model, InferSchemaType, HydratedDocument } from "mongoose";
import bcrypt from "bcrypt";
import {
  accountIdField,
  newStudentId,
  studentIdYear,
} from "../helpers/accountId.js";

const ContactSchema = new Schema({
  phone: {
    type: String,
    required: true,
    validate: {
      validator: function (v: string) {
        return validator.isMobilePhone(v, "any");
      },
      message: (props: any) => `${props.value} is not a valid phone number!`,
    },
  },
  address: {
    type: String,
    required: true,
    trim: true,
  },
  name: {
    type: String,
    required: true,
    trim: true,
  },
  email: {
    type: String,
    lowercase: true,
    validate: [validator.isEmail, "Please provide a valid email"],
  },
  relationship: {
    type: String,
    required: true,
    trim: true,
  },
});

const admissionSchema = new Schema({
  _id: { type: Schema.Types.ObjectId, required: true },
  status: {
    type: String,
    enum: ["pending", "approved", "rejected"],
    required: true,
  },
  levelId: { type: Schema.Types.ObjectId, required: true },
  departmentId: { type: Schema.Types.ObjectId, default: null },
  passwordHash: { type: String, select: false },
  submittedAt: { type: Date, required: true },
  version: { type: Number, default: 0, required: true },
  reviewedBy: Schema.Types.ObjectId,
  reviewedAt: Date,
  reason: String,
});

const studentSchema = new Schema(
  {
    StudentID: accountIdField("student"),
    admissionYear: {
      type: Number,
      min: 1000,
      max: 9999,
      validate: Number.isInteger,
      immutable: true,
    },
    firstName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    lastName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      validate: [validator.isEmail, "Please provide a valid email"],
    },
    profilePhoto: {
      publicId: { type: String },
      url: { type: String },
      format: { type: String },
    },
    class: {
      type: String,
      required: function (this: { status?: string; admission?: unknown }) {
        return this.status !== "pending" || !this.admission;
      },
    },
    levelId: Schema.Types.ObjectId,
    department: { type: String, trim: true },
    address: { type: String, trim: true },
    phone: { type: String, trim: true },
    password: {
      type: String,
      required: function (this: { status?: string; password?: string }) {
        return this.status === "active";
      },
      minlength: 6,
      select: false,
    },
    dateOfBirth: {
      type: Date,
    },
    gender: {
      type: String,
      enum: ["male", "female"],
    },
    contact: {
      type: ContactSchema,
      required: true,
    },
    secondContact: ContactSchema,
    previousSchool: String,
    emergencyContact: {
      name: String,
      relationship: String,
      phone: String,
      email: String,
    },
    guardians: [
      {
        type: Schema.Types.ObjectId,
        ref: "Guardian",
        index: true,
      },
    ],
    familyLinkRevision: { type: Number, default: 0, select: false },
    studentID: {
      type: String,
      index: { unique: true, sparse: true, name: "studentID_sparse_unique" },
    },
    status: {
      type: String,
      enum: ["active", "pending", "suspended", "expelled"],
      default: "pending",
    },
    admission: { type: admissionSchema, select: false },
    sessionVersion: {
      type: Number,
      default: 0,
      select: false,
      min: 0,
      validate: Number.isSafeInteger,
    },
  },
  {
    timestamps: true,
  },
);

studentSchema.index({ "admission._id": 1 }, { unique: true, sparse: true });
studentSchema.index({ "admission.status": 1, "admission.submittedAt": -1 });

studentSchema.pre("validate", function () {
  if (this.status !== "active" || (!this.isNew && !this.isModified("status")))
    return;
  const legacyYear = studentIdYear(this.studentID);
  const year =
    this.admissionYear ??
    studentIdYear(this.StudentID) ??
    legacyYear ??
    new Date().getFullYear();
  if (this.admissionYear === undefined || this.admissionYear === null) {
    this.$set("admissionYear", year, undefined, { overwriteImmutable: true });
  }
  const id =
    this.StudentID ??
    (legacyYear === year && this.studentID
      ? this.studentID
      : newStudentId(year));
  if (this.StudentID === undefined || this.StudentID === null) {
    this.$set("StudentID", id, undefined, { overwriteImmutable: true });
  }
  this.studentID ??= id;
});

studentSchema.methods.comparePassword = async function (
  candidatePassword: string,
): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password);
};

export type IStudent = InferSchemaType<typeof studentSchema>;
export type StudentDocument = HydratedDocument<IStudent>;
const Student = model("Student", studentSchema);

export default Student;
