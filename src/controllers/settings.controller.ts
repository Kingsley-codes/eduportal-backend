import mongoose from "mongoose";
import type { RequestHandler } from "express";
import validator from "validator";
import { School } from "../models/platform.model.js";
import { check, email, fields, text } from "../helpers/platform.js";
import { audit, requireVersion } from "../services/academics.service.js";

function httpsUrl(value: unknown, label: string) {
  if (!value) return "";
  const input = text(value, label, 500);
  check(
    validator.isURL(input, {
      protocols: ["https"],
      require_protocol: true,
      require_valid_protocol: true,
      disallow_auth: true,
    }),
    `${label} must be an HTTPS URL`,
  );
  return input;
}

export const getSettings: RequestHandler = async (_req, res) => {
  const school = await School.findById("school").lean();
  res.json({
    status: "success",
    data: school ?? {
      name: "",
      motto: "",
      contactEmail: null,
      timezone: "Africa/Lagos",
      weekendDays: [0, 6],
      revision: 0,
    },
  });
};

export const saveSettings: RequestHandler = async (req, res) => {
  fields(req.body, [
    "name",
    "motto",
    "contactEmail",
    "contactPhone",
    "address",
    "website",
    "logoUrl",
    "brandColor",
    "accentColor",
    "timezone",
    "weekendDays",
    "version",
  ]);
  const timezone = text(req.body.timezone, "Timezone", 80);
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    check(false, "Choose a valid IANA timezone");
  }
  const phone = req.body.contactPhone
    ? text(req.body.contactPhone, "Phone number", 25)
    : "";
  check(
    !phone || /^\+?[\d ().-]{7,25}$/.test(phone),
    "Enter a valid contact phone number",
  );
  const weekendDays: unknown = req.body.weekendDays;
  check(
    weekendDays === undefined ||
      (Array.isArray(weekendDays) &&
        weekendDays.length < 7 &&
        weekendDays.every(
          (value) => Number.isInteger(value) && value >= 0 && value <= 6,
        ) &&
        new Set(weekendDays).size === weekendDays.length),
    "Choose up to six distinct weekend days",
  );
  const changes = {
    name: text(req.body.name, "School name"),
    motto: req.body.motto ? text(req.body.motto, "School motto", 200) : "",
    contactEmail: req.body.contactEmail ? email(req.body.contactEmail) : "",
    contactPhone: phone,
    address: req.body.address ? text(req.body.address, "Address", 300) : "",
    website: httpsUrl(req.body.website, "Website"),
    logoUrl: httpsUrl(req.body.logoUrl, "Logo URL"),
    brandColor: req.body.brandColor ? text(req.body.brandColor, "Brand colour", 7) : "#521f35",
    accentColor: req.body.accentColor ? text(req.body.accentColor, "Accent colour", 7) : "#f0e3e7",
    timezone,
    ...(weekendDays === undefined ? {} : { weekendDays }),
  };
  check(/^#[0-9a-fA-F]{6}$/.test(changes.brandColor), "Brand colour must be a six-digit hex value");
  check(/^#[0-9a-fA-F]{6}$/.test(changes.accentColor), "Accent colour must be a six-digit hex value");
  const updated = await mongoose.connection.transaction(async (session) => {
    const before = await School.findById("school").session(session).lean();
    requireVersion(req.body.version, before?.revision ?? 0);
    const school = before
      ? await School.findByIdAndUpdate(
          "school",
          { $set: changes, $inc: { revision: 1 } },
          { session, returnDocument: "after" },
        ).lean()
      : (
          await new School({ ...changes, _id: "school", revision: 1 }).save({
            session,
          })
        ).toObject();
    await audit(
      session,
      req.admin!,
      before ? "school settings updated" : "school settings created",
      "school",
      undefined,
      {
        before: Object.fromEntries(
          Object.keys(changes).map((key) => [
            key,
            before?.[key as keyof typeof changes],
          ]),
        ),
        after: changes,
      },
    );
    return school;
  });
  res.json({ status: "success", data: updated });
};
