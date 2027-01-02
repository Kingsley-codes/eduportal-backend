import { EmailJob } from "../models/platform.model.js";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { check, encrypt, fields, text } from "../helpers/platform.js";
import { SupportTicket } from "../models/support-ticket.model.js";
import Parent from "../models/parent.model.js";
import Admin from "../models/admin.model.js";
import AuditLog from "../models/audit.log.model.js";
import { publishRealtime } from "../services/realtime.service.js";
import { recordId } from "../services/family.service.js";
import { canEditChatMessage, chatContent } from "../services/chat-content.js";

const ticketCategories = ["admissions", "academics", "fees", "portal", "general"] as const;
const departmentForCategory = {
  admissions: "admissions",
  academics: "records",
  fees: "finance",
  portal: "superadmin",
  general: "superadmin",
} as const;
const supportDepartments = ["superadmin", "admissions", "records", "finance"] as const;

async function adminScope(adminId: unknown) {
  const admin = await Admin.findById(adminId).select("role").lean();
  check(admin, "Admin account unavailable", 401);
  check(supportDepartments.includes(admin.role as typeof supportDepartments[number]), "Support access is not available", 403);
  if (admin.role === "superadmin") {
    await SupportTicket.updateMany(
      { assignedDepartment: { $exists: false } },
      { $set: { category: "general", assignedDepartment: "superadmin" } },
    );
  }
  return { admin, filter: admin.role === "superadmin" ? {} : { assignedDepartment: admin.role } };
}

async function scopedTicket(req: Parameters<RequestHandler>[0], id: string) {
  const { filter } = await adminScope(req.admin);
  const ticket = await SupportTicket.findOne({ _id: recordId(id), ...filter });
  check(ticket, "Support ticket not found", 404);
  return ticket;
}

function checkTicketSize(messages: Array<{ _id?: unknown; imageData?: string | null }>, replacingId?: string, nextImage?: string) {
  const currentBytes = messages.reduce((total, message) => total + (String(message._id) === replacingId ? 0 : Buffer.byteLength(message.imageData ?? "")), 0);
  check(currentBytes + Buffer.byteLength(nextImage ?? "") <= 8 * 1024 * 1024, "This ticket has reached its image storage limit", 413);
}

async function notifySupportDepartment(ticket: {ticketId:string; assignedDepartment: typeof supportDepartments[number]}, session: mongoose.ClientSession) {
  const admins = await Admin.find({status:"active",role:ticket.assignedDepartment}).select("email").session(session).lean();
  if (admins.length) await EmailJob.insertMany(admins.map((admin) => ({accountId:admin._id, category:"admin", to:admin.email,
    subject:"Support ticket assigned to your department", encryptedBody:encrypt("Please review ticket "+ticket.ticketId+" in the school support queue.")})), {session,ordered:true});
}

export const listParentTickets: RequestHandler = async (req, res) => {
  const items = await SupportTicket.find({ parentId: req.parent! }).sort({ updatedAt: -1 }).limit(100).lean();
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ status: "success", data: items.map((ticket) => ({ ...ticket, messages: ticket.messages.map((message) => ({ ...message, canEdit: message.senderType === "parent" && String(message.senderId) === String(req.parent) && !message.deletedAt && canEditChatMessage(message.createdAt) })) })) });
};

export const createParentTicket: RequestHandler = async (req, res) => {
  fields(req.body, ["subject", "category", "body", "imageData"]);
  check(ticketCategories.includes(req.body.category), "Choose a support category");
  const subject = text(req.body.subject, "Subject", 150);
  const content = chatContent(req.body);
  const parent = await Parent.findById(req.parent).select("firstName lastName").lean();
  check(parent, "Parent account unavailable", 404);
  const ticket = await mongoose.connection.transaction(async (session) => {
    const ticket = new SupportTicket({
    parentId: req.parent!, parentName: `${parent.firstName} ${parent.lastName}`.trim(), subject,
    category: req.body.category,
    assignedDepartment: departmentForCategory[req.body.category as keyof typeof departmentForCategory],
    messages: [{ senderType: "parent", senderId: req.parent!, senderName: `${parent.firstName} ${parent.lastName}`.trim(), ...content }],
  });
    await ticket.save({session});
    await notifySupportDepartment(ticket, session);
    return ticket;
  });
  publishRealtime("admin", "support", { type: "support-ticket", ticketId: ticket.ticketId });
  res.status(201).json({ status: "success", data: ticket });
};

export const parentTicketMessage: RequestHandler = async (req, res) => {
  fields(req.body, ["body", "imageData"]);
  const content = chatContent(req.body);
  const ticket = await SupportTicket.findOne({ _id: recordId(String(req.params.id)), parentId: req.parent! });
  check(ticket, "Support ticket not found", 404);
  check(["open", "in_progress"].includes(ticket.status), "This ticket is resolved and cannot receive replies", 409);
  check(ticket.messages.length < 200, "This ticket has reached its message limit", 409);
  checkTicketSize(ticket.messages, undefined, content.imageData);
  const parent = await Parent.findById(req.parent).select("firstName lastName").lean();
  check(parent, "Parent account unavailable", 404);
  ticket.messages.push({ senderType: "parent", senderId: req.parent!, senderName: `${parent.firstName} ${parent.lastName}`.trim(), ...content, createdAt: new Date() });
  await ticket.save();
  publishRealtime("admin", "support", { type: "support-ticket", ticketId: ticket.ticketId });
  res.status(201).json({ status: "success", data: ticket });
};

export const listSupportTickets: RequestHandler = async (req, res) => {
  const { filter } = await adminScope(req.admin);
  const items = await SupportTicket.find(filter).sort({ status: 1, updatedAt: -1 }).limit(500).lean();
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ status: "success", data: items.map((ticket) => ({ ...ticket, messages: ticket.messages.map((message) => ({ ...message, canEdit: message.senderType === "admin" && String(message.senderId) === String(req.admin) && !message.deletedAt && canEditChatMessage(message.createdAt) })) })) });
};

export const adminTicketMessage: RequestHandler = async (req, res) => {
  fields(req.body, ["body", "imageData"]);
  const content = chatContent(req.body);
  const ticket = await scopedTicket(req, String(req.params.id));
  check(["open", "in_progress"].includes(ticket.status), "This ticket is resolved and cannot receive replies", 409);
  check(ticket.messages.length < 200, "This ticket has reached its message limit", 409);
  checkTicketSize(ticket.messages, undefined, content.imageData);
  const admin = await Admin.findById(req.admin).select("firstName lastName").lean();
  check(admin, "Admin account unavailable", 404);
  ticket.messages.push({ senderType: "admin", senderId: req.admin!, senderName: `${admin.firstName} ${admin.lastName}`.trim(), ...content, createdAt: new Date() });
  ticket.status = "in_progress";
  await ticket.save();
  publishRealtime("parent", String(ticket.parentId), { type: "support-ticket", ticketId: ticket.ticketId });
  res.status(201).json({ status: "success", data: ticket });
};

export const resolveSupportTicket: RequestHandler = async (req, res) => {
  fields(req.body, []);
  const ticket = await scopedTicket(req, String(req.params.id));
  check(ticket.status === "open" || ticket.status === "in_progress", "This ticket is already resolved", 409);
  ticket.status = "resolved";
  ticket.resolvedAt = new Date();
  ticket.closedAt = null;
  await ticket.save();
  publishRealtime("parent", String(ticket.parentId), { type: "support-ticket", ticketId: ticket.ticketId });
  publishRealtime("admin", "support", { type: "support-ticket", ticketId: ticket.ticketId });
  res.json({ status: "success", data: ticket });
};

export const assignSupportTicket: RequestHandler = async (req, res) => {
  fields(req.body, ["department"]);
  check(supportDepartments.includes(req.body.department), "Choose a valid support department");
  const { admin } = await adminScope(req.admin);
  check(admin.role === "superadmin", "Only Super Admin can assign tickets", 403);
  const ticketId = recordId(String(req.params.id));
  const ticket = await SupportTicket.findById(ticketId);
  check(ticket, "Support ticket not found", 404);
  const before = ticket.assignedDepartment;
  ticket.assignedDepartment = req.body.department;
  ticket.assignedBy = req.admin!;
  ticket.assignedAt = new Date();
  await mongoose.connection.transaction(async (session) => {
    await ticket.save({ session });
    if (before !== ticket.assignedDepartment) await notifySupportDepartment(ticket, session);
    await AuditLog.create([{
      admin: req.admin!, action: "support ticket assigned", targetType: "support ticket", targetId: ticket._id,
      details: { before, after: ticket.assignedDepartment, category: ticket.category, reason: "Department assignment" },
    }], { session });
  });
  publishRealtime("admin", "support", { type: "support-ticket", ticketId: ticket.ticketId });
  res.json({ status: "success", data: ticket });
};

export const resolveParentTicket: RequestHandler = async (req, res) => {
  fields(req.body, []);
  const ticket = await SupportTicket.findOne({ _id: recordId(String(req.params.id)), parentId: req.parent! });
  check(ticket, "Support ticket not found", 404);
  check(ticket.status === "open" || ticket.status === "in_progress", "This ticket is already resolved", 409);
  ticket.status = "resolved";
  ticket.resolvedAt = new Date();
  ticket.closedAt = null;
  await ticket.save();
  publishRealtime("admin", "support", { type: "support-ticket", ticketId: ticket.ticketId });
  publishRealtime("parent", String(ticket.parentId), { type: "support-ticket", ticketId: ticket.ticketId });
  res.json({ status: "success", data: ticket });
};

export function changeTicketMessage(side: "parent" | "admin", remove = false): RequestHandler {
  return async (req, res) => {
    const ticket = side === "parent"
      ? await SupportTicket.findOne({ _id: recordId(String(req.params.id)), parentId: req.parent! })
      : await scopedTicket(req, String(req.params.id));
    check(ticket, "Support ticket not found", 404);
    const message = ticket.messages.id(recordId(req.params.messageId));
    check(message && message.senderType === side && String(message.senderId) === String(side === "parent" ? req.parent : req.admin), "Message not found", 404);
    check(!message.deletedAt && canEditChatMessage(message.createdAt), "Messages can only be changed within two hours", 409);
    if (remove) {
      fields(req.body, []);
      message.body = "Message deleted";
      message.imageData = null;
      message.deletedAt = new Date();
    } else {
      fields(req.body, ["body", "imageData"]);
      const content = chatContent(req.body);
      checkTicketSize(ticket.messages, String(message._id), content.imageData);
      message.body = content.body;
      message.imageData = content.imageData ?? null;
      message.editedAt = new Date();
    }
    await ticket.save();
    if (side === "parent") publishRealtime("admin", "support", { type: "support-ticket", ticketId: ticket.ticketId });
    else publishRealtime("parent", String(ticket.parentId), { type: "support-ticket", ticketId: ticket.ticketId });
    res.json({ status: "success", data: ticket });
  };
}
