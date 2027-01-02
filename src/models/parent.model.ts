import validator from "validator";
import { Schema, model, InferSchemaType, HydratedDocument } from "mongoose";
import bcrypt from "bcrypt";
import { accountIdField, newAccountId } from "../helpers/accountId.js";

const parentSchema = new Schema(
  {
    parentID: accountIdField("parent"),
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
    address: {
      type: String,
      trim: true,
    },
    profilePhoto: {
      publicId: { type: String },
      url: { type: String },
    },
    password: {
      type: String,
      minlength: 8,
      select: false,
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
    children: [
      {
        type: Schema.Types.ObjectId,
        ref: "Student",
        index: true,
      },
    ],
    pendingChildren: [
      { type: Schema.Types.ObjectId, ref: "Student", index: true },
    ],
    childRequests: [
      {
        studentId: { type: Schema.Types.ObjectId, ref: "Student", required: true },
        status: { type: String, enum: ["pending", "approved", "rejected"], required: true },
        requestedAt: { type: Date, required: true },
        reviewedAt: Date,
      },
    ],
  },
  { timestamps: true },
);

parentSchema.pre("validate", function () {
  if (this.isNew) this.parentID ??= newAccountId("parent");
});

parentSchema.methods.comparePassword = async function (
  candidatePassword: string,
): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password);
};

export type IParent = InferSchemaType<typeof parentSchema>;
export type ParentDocument = HydratedDocument<IParent>;
const Parent = model("Parent", parentSchema);

export default Parent;
