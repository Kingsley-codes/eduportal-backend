import { Schema, model } from "mongoose";

const schema = new Schema({
  principal: { type: String, enum: ["student", "parent", "teacher"], required: true },
  accountId: { type: Schema.Types.ObjectId, required: true },
  endpoint: { type: String, required: true, unique: true },
  keys: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
}, { timestamps: true });
schema.index({ principal: 1, accountId: 1 });
export const PushSubscription = model("PushSubscription", schema);
