import { Schema, model } from "mongoose";

const schema = new Schema({
  accountId: { type: Schema.Types.ObjectId, required: true, index: true },
  category: { type: String, enum: ["student", "parent", "teacher"], required: true },
  title: { type: String, required: true },
  body: { type: String, required: true },
  readAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
}, { timestamps: true });
schema.index({ accountId: 1, category: 1, createdAt: -1 });
export const AccountNotification = model("AccountNotification", schema);
