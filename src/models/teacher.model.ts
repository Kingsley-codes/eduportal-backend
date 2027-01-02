import validator from "validator";
import { Schema, model, InferSchemaType, HydratedDocument } from "mongoose";
import bcrypt from "bcrypt";
import { accountIdField, newAccountId } from "../helpers/accountId.js";

const teacherSchema = new Schema(
  {
    teacherID: accountIdField("teacher"),
    notificationPreferences: {
      email: { type: Boolean, default: true },
      push: { type: Boolean, default: true },
    },
    firstName: {
      type: String,
      required: true,
      trim: true,
    },
    lastName: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ["active", "pending", "suspended", "expelled", "resigned"],
      default: "pending",
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      validate: {
        validator: function (value: string) {
          return validator.isEmail(value);
        },
        message: "Invalid email format",
      },
    },
    phone: {
      type: String,
      sparse: true,
      trim: true,
      validate: {
        validator: function (value: string) {
          // Allow empty phone numbers (since sparse: true)
          if (!value) return true;
          return validator.isMobilePhone(value, "any");
        },
        message: "Invalid phone number format",
      },
    },
    password: {
      type: String,
      minlength: 8,
      select: false,
    },
    profilePhoto: {
      publicId: { type: String },
      format: { type: String },
      url: { type: String },
    },
    subjects: [
      {
        type: Schema.Types.ObjectId,
        ref: "Subject",
        index: true,
      },
    ],
    assignedClass: {
      type: Schema.Types.ObjectId,
      ref: "Class",
      index: true,
    },
    assignmentRevision: { type: Number, default: 0, select: false },
    sessionVersion: {
      type: Number,
      default: 0,
      select: false,
      min: 0,
      validate: Number.isSafeInteger,
    },
  },
  { timestamps: true },
);

teacherSchema.pre("validate", function () {
  if (this.isNew) this.teacherID ??= newAccountId("teacher");
});

teacherSchema.methods.comparePassword = async function (
  candidatePassword: string,
): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password);
};

export type ITeacher = InferSchemaType<typeof teacherSchema>;
export type TeacherDocument = HydratedDocument<ITeacher>;
const Teacher = model("Teacher", teacherSchema);

export default Teacher;
