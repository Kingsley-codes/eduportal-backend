import { SupportTicket } from "../models/support-ticket.model.js";
import { publishRealtime } from "./realtime.service.js";

const resolutionWindowMs = 2 * 24 * 60 * 60 * 1000;

export async function closeResolvedSupportTickets(now = new Date()) {
  const cutoff = new Date(now.getTime() - resolutionWindowMs);
  const due = await SupportTicket.find({
    status: "resolved",
    resolvedAt: { $lte: cutoff },
    closedAt: null,
  }).select("_id ticketId parentId").lean();
  if (!due.length) return 0;
  const ids = due.map(({ _id }) => _id);
  await SupportTicket.updateMany(
    { _id: { $in: ids }, status: "resolved", resolvedAt: { $lte: cutoff }, closedAt: null },
    { $set: { status: "closed", closedAt: now } },
  );
  for (const ticket of due) {
    publishRealtime("parent", String(ticket.parentId), { type: "support-ticket", ticketId: ticket.ticketId });
    publishRealtime("admin", "support", { type: "support-ticket", ticketId: ticket.ticketId });
  }
  return due.length;
}
