import mongoose from "mongoose";
import type { PrincipalType } from "../helpers/jwtHelper.js";
import { check, fields, text } from "../helpers/platform.js";
import { modelFor } from "./accounts.service.js";
import AuditLog from "../models/audit.log.model.js";

export async function updateOwnProfile(
  category: PrincipalType,
  id: mongoose.Types.ObjectId | undefined,
  body: Record<string, unknown>,
): Promise<void> {
  fields(body, ["firstName", "lastName", "phone"]);
  await mongoose.connection.transaction(async (session) => {
    const update: Record<string, string> = {};
    for (const field of ["firstName", "lastName", "phone"] as const)
      if (body[field] !== undefined) update[field] = text(body[field], field);
    check(id, "Authentication required", 401);
    const account = await modelFor(category).findById(id).session(session);
    check(
      account && account.status === "active",
      "An active account is required",
      403,
    );
    Object.assign(account, update);
    await account.save({ session });
    await AuditLog.create(
      [
        {
          userId: account._id,
          action: "own profile updated",
          targetId: account._id,
          targetType: category,
          details: { fields: Object.keys(update) },
        },
      ],
      { session },
    );
  });
}
