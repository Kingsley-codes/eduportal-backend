import validator from "validator";
import { Schema, model, InferSchemaType, HydratedDocument } from "mongoose";
import bcrypt from "bcrypt";

const parentSchema = new Schema(
  {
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
    children: [
      {
        type: Schema.Types.ObjectId,
        ref: "Student",
        index: true,
      },
    ],
  },
  { timestamps: true },
);

parentSchema.methods.comparePassword = async function (
  candidatePassword: string,
): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password);
};

export type ParentDocument = HydratedDocument<
  InferSchemaType<typeof parentSchema>
>;

const Parent = model<ParentDocument>("Parent", parentSchema);

export default Parent;
