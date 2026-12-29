import type { RequestHandler } from "express";
import { AcademicSession } from "../models/academics.model.js";
import { School } from "../models/platform.model.js";

export const readCalendar: RequestHandler = async (_req, res) => {
  const school = await School.findById("school").select("activeSessionId activeTermId timezone").lean();
  const sessions = await AcademicSession.find({ status: { $in: ["active", "planned"] } })
    .sort({ start: -1 })
    .lean();
  const data = sessions.flatMap((session) => session.terms.flatMap((term) => ({
    sessionId: String(session._id),
    session: session.name,
    termId: String(term._id),
    term: term.name,
    start: term.start,
    end: term.end,
    active: String(session._id) === String(school?.activeSessionId) && String(term._id) === String(school?.activeTermId),
    entries: (term.calendar ?? []).map((entry) => ({ ...entry, session: session.name, term: term.name })),
  })));
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ status: "success", data: { timezone: school?.timezone ?? "Africa/Lagos", terms: data } });
};
