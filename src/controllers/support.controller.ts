import type { RequestHandler } from "express";
import { check, fields, text } from "../helpers/platform.js";
import { SupportTicket } from "../models/support-ticket.model.js";
import Parent from "../models/parent.model.js";
import Admin from "../models/admin.model.js";
import { publishRealtime } from "../services/realtime.service.js";
import { recordId } from "../services/family.service.js";

export const listParentTickets: RequestHandler = async (req, res) => {
  const items = await SupportTicket.find({ parentId: req.parent! }).sort({ updatedAt: -1 }).limit(100).lean();
  res.json({ status: "success", data: items });
};

export const createParentTicket: RequestHandler = async (req, res) => {
  fields(req.body, ["subject", "body"]);
  const subject = text(req.body.subject, "Subject", 150);
  const body = text(req.body.body, "Message", 4000);
  const parent = await Parent.findById(req.parent).select("firstName lastName").lean();
  check(parent, "Parent account unavailable", 404);
  const ticket = await SupportTicket.create({
    parentId: req.parent!, parentName: `${parent.firstName} ${parent.lastName}`.trim(), subject,
    messages: [{ senderType: "parent", senderId: req.parent!, senderName: `${parent.firstName} ${parent.lastName}`.trim(), body }],
  });
  publishRealtime("admin", "support", { type: "support-ticket", ticketId: ticket.ticketId });
  res.status(201).json({ status: "success", data: ticket });
};

export const parentTicketMessage: RequestHandler = async (req, res) => {
  fields(req.body, ["body"]);
  const body = text(req.body.body, "Message", 4000);
  const ticket = await SupportTicket.findOne({ _id: recordId(req.params.id), parentId: req.parent! });
  check(ticket, "Support ticket not found", 404);
  check(["open", "in_progress"].includes(ticket.status), "This ticket is resolved and cannot receive replies", 409);
  const parent = await Parent.findById(req.parent).select("firstName lastName").lean();
  check(parent, "Parent account unavailable", 404);
  ticket.messages.push({ senderType: "parent", senderId: req.parent!, senderName: `${parent.firstName} ${parent.lastName}`.trim(), body, createdAt: new Date() });
  await ticket.save();
  publishRealtime("admin", "support", { type: "support-ticket", ticketId: ticket.ticketId });
  res.status(201).json({ status: "success", data: ticket });
};

export const listSupportTickets: RequestHandler = async (_req, res) => {
  const items = await SupportTicket.find().sort({ status: 1, updatedAt: -1 }).limit(200).lean();
  res.json({ status: "success", data: items });
};

export const adminTicketMessage: RequestHandler = async (req, res) => {
  fields(req.body, ["body"]);
  const body = text(req.body.body, "Message", 4000);
  const ticket = await SupportTicket.findById(recordId(req.params.id));
  check(ticket, "Support ticket not found", 404);
  check(["open", "in_progress"].includes(ticket.status), "This ticket is resolved and cannot receive replies", 409);
  const admin = await Admin.findById(req.admin).select("firstName lastName").lean();
  check(admin, "Admin account unavailable", 404);
  ticket.messages.push({ senderType: "admin", senderId: req.admin!, senderName: `${admin.firstName} ${admin.lastName}`.trim(), body, createdAt: new Date() });
  ticket.status = "in_progress";
  await ticket.save();
  publishRealtime("parent", String(ticket.parentId), { type: "support-ticket", ticketId: ticket.ticketId });
  res.status(201).json({ status: "success", data: ticket });
};

export const resolveSupportTicket: RequestHandler = async (req, res) => {
  fields(req.body, []);
  const ticket = await SupportTicket.findById(recordId(req.params.id));
  check(ticket, "Support ticket not found", 404);
  check(ticket.status === "open" || ticket.status === "in_progress", "This ticket is already resolved", 409);
  ticket.status = "resolved";
  ticket.resolvedAt = new Date();
  await ticket.save();
  publishRealtime("parent", String(ticket.parentId), { type: "support-ticket", ticketId: ticket.ticketId });
  res.json({ status: "success", data: ticket });
};
