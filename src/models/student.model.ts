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
    },
    class: {
      type: String,
      required: true,
    },
    password: {
      type: String,
      required: true,
      minlength: 6,
    },
    dateOfBirth: {
      type: Date,
      required: true,
    },
    gender: {
      type: String,
      enum: ["male", "female"],
    },
    contact: {
      type: ContactSchema,
      required: true,
    },
    guardians: [
      {
        type: Schema.Types.ObjectId,
        ref: "Guardian",
        index: true,
      },
    ],
    studentID: {
      type: String,
      unique: true,
      required: true,
    },
    status: {
      type: String,
      enum: ["active", "pending", "suspended", "expelled"],
      default: "pending",
    },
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

studentSchema.pre("validate", function () {
  if (!this.isNew) return;
  const legacyYear = studentIdYear(this.studentID);
  this.admissionYear ??=
    studentIdYear(this.StudentID) ?? legacyYear ?? new Date().getFullYear();
  this.StudentID ??=
    legacyYear === this.admissionYear
      ? this.studentID
      : newStudentId(this.admissionYear);
  this.studentID ??= this.StudentID;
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
