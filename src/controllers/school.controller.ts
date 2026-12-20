import type { RequestHandler } from "express";
import { School } from "../models/platform.model.js";

export const publicSchool: RequestHandler = async (_req, res) => {
  const school = await School.findById("school").lean();
  res.json({
    status: "success",
    data: {
      name: school?.name ?? "EduPortal",
      motto: school?.motto ?? "Learning with purpose. Growing with confidence.",
      contactEmail: school?.contactEmail ?? null,
      ...(school?.contactPhone ? { contactPhone: school.contactPhone } : {}),
      ...(school?.address ? { address: school.address } : {}),
      ...(school?.website ? { website: school.website } : {}),
      ...(school?.logoUrl ? { logoUrl: school.logoUrl } : {}),
      provisioned: Boolean(school),
    },
  });
};
