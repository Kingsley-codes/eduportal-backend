import validator from "validator";
import { Schema, model, InferSchemaType, HydratedDocument } from "mongoose";
import bcrypt from "bcrypt";
import { accountIdField, newAccountId } from "../helpers/accountId.js";

const adminSchema = new Schema(
  {
    adminID: accountIdField("admin"),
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
    role: {
      type: String,
      enum: ["finance", "admissions", "records", "superadmin"],
      default: "admissions",
    },
    status: {
      type: String,
      enum: ["active", "pending", "suspended", "expelled", "resigned"],
      default: "pending",
    },
    sessionVersion: {
      type: Number,
      default: 0,
      select: false,
      min: 0,
      validate: Number.isSafeInteger,
    },
    administrationRevision: { type: Number, default: 0, select: false },
  },
  { timestamps: true },
);

adminSchema.pre("validate", function () {
  if (this.isNew) this.adminID ??= newAccountId("admin");
});

adminSchema.methods.comparePassword = async function (enteredPassword: string) {
  return await bcrypt.compare(enteredPassword, this.password);
};

export type IAdmin = InferSchemaType<typeof adminSchema>;
export type AdminDocument = HydratedDocument<IAdmin>;
const Admin = model("Admin", adminSchema);

export default Admin;
