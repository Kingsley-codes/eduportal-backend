import { randomBytes } from "node:crypto";
import { Schema, model } from "mongoose";

const reply = new Schema({
  senderType: { type: String, enum: ["parent", "admin"], required: true },
  senderId: { type: Schema.Types.ObjectId, required: true },
  senderName: { type: String, required: true },
  body: { type: String, default: "", maxlength: 4000 },
  imageData: { type: String, default: null },
  editedAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
  createdAt: { type: Date, required: true, default: Date.now },
}, { _id: true });

const schema = new Schema({
  ticketId: { type: String, required: true, unique: true, immutable: true },
  parentId: { type: Schema.Types.ObjectId, required: true, index: true },
  parentName: { type: String, required: true },
  subject: { type: String, required: true, maxlength: 150 },
  category: { type: String, enum: ["admissions", "academics", "fees", "portal", "general"], default: "general", required: true },
  assignedDepartment: { type: String, enum: ["superadmin", "admissions", "records", "finance"], default: "superadmin", required: true, index: true },
  assignedBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
  assignedAt: { type: Date, default: null },
  status: { type: String, enum: ["open", "in_progress", "resolved", "closed"], default: "open", required: true },
  messages: { type: [reply], default: [] },
  resolvedAt: { type: Date, default: null },
  closedAt: { type: Date, default: null },
}, { timestamps: true });
schema.pre("validate", function () {
  if (!this.ticketId) this.ticketId = `SUP-${new Date().getFullYear()}-${randomBytes(4).toString("hex").toUpperCase()}`;
});
schema.index({ parentId: 1, updatedAt: -1 });
schema.index({ status: 1, updatedAt: -1 });
schema.index({ assignedDepartment: 1, status: 1, updatedAt: -1 });
schema.index({ closedAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });
export const SupportTicket = model("SupportTicket", schema);
