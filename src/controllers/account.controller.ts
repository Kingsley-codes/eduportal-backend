import type { RequestHandler } from "express";
import { AccountToken } from "../models/platform.model.js";
import { check, fields, hashToken, text } from "../helpers/platform.js";
import { consumeAccountLink, modelFor } from "../services/accounts.service.js";

export const inspectAccountLink: RequestHandler = async (req, res) => {
  const token = text(req.get("x-account-token"), "Setup token", 64);
  const link = await AccountToken.findOne({
    hash: hashToken(token),
    expiresAt: { $gt: new Date() },
    consumedAt: null,
  });
  check(link, "This link is invalid, expired, or has already been used");
  const account = await modelFor(link.category)
    .findById(link.accountId)
    .select("+sessionVersion");
  check(
    account &&
      account.sessionVersion === link.version &&
      (account.status === "active" ||
        (link.purpose === "invite" && account.status === "pending")),
    "This link is no longer valid",
  );
  res.json({
    status: "success",
    data: {
      category: link.category,
      purpose: link.purpose,
      firstName: account.firstName,
      photoRequired: link.purpose === "invite" && link.category === "teacher",
      hasPhoto: Boolean(account.profilePhoto?.publicId),
    },
  });
};

export const completeAccount: RequestHandler = async (req, res) => {
  fields(req.body, ["password", "phone"]);
  const category = await consumeAccountLink(
    text(req.get("x-account-token"), "Setup token", 64),
    req.body.password,
    req.body.phone,
  );
  res.json({
    status: "success",
    data: { category },
    message: "Password saved. You can now sign in.",
  });
};
