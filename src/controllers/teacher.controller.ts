import type { RequestHandler } from "express";
import { v2 as cloudinary } from "cloudinary";
import mongoose from "mongoose";
import { AccountToken, MediaCleanup } from "../models/platform.model.js";
import { check, hashToken, text, newToken } from "../helpers/platform.js";
import { modelFor } from "../services/accounts.service.js";
import {
  imageSignature,
  configurePrivateMedia,
} from "../services/media.service.js";
import { updateOwnProfile } from "../services/profile.service.js";

export const updateProfile: RequestHandler = async (req, res) => {
  await updateOwnProfile("teacher", req.teacher, req.body);
  res.json({ status: "success", message: "Profile updated" });
};

export const saveSetupPhoto: RequestHandler = async (req, res) => {
  const link = await AccountToken.findOne({
    hash: hashToken(text(req.get("x-account-token"), "Setup token", 64)),
    category: "teacher",
    purpose: "invite",
    consumedAt: null,
    expiresAt: { $gt: new Date() },
  });
  check(link, "This invitation is invalid or expired", 403);
  const account = await modelFor("teacher")
    .findById(link.accountId)
    .select("+sessionVersion");
  check(
    account?.status === "pending" && account.sessionVersion === link.version,
    "This invitation is no longer valid",
    403,
  );
  check(
    req.file && imageSignature(req.file.buffer),
    "Choose a JPG, JPEG, PNG or WebP image (up to 5 MB)",
  );
  configurePrivateMedia();
  const reservedPublicId = "staff/" + newToken();
  const cleanup = await MediaCleanup.create({
    publicId: reservedPublicId,
    notBefore: new Date(Date.now() + 3600000),
  });
  const uploaded = await new Promise<{ public_id: string; format: string }>(
    (resolve, reject) => {
      cloudinary.uploader
        .upload_stream(
          {
            public_id: reservedPublicId,
            type: "authenticated",
            resource_type: "image",
            allowed_formats: ["jpg", "jpeg", "png", "webp"],
            transformation: [{ width: 800, height: 800, crop: "limit" }],
            timeout: 30000,
          },
          (error, result) =>
            error || !result
              ? reject(new Error("Photo upload failed"))
              : resolve(result),
        )
        .end(req.file!.buffer);
    },
  );
  try {
    await mongoose.connection.transaction(async (session) => {
      const valid = await AccountToken.findOneAndUpdate(
        { _id: link._id, consumedAt: null, expiresAt: { $gt: new Date() } },
        { $set: { updatedAt: new Date() } },
        { session, returnDocument: "after" },
      );
      check(valid, "This invitation is no longer valid", 403);
      const updated = await modelFor("teacher").updateOne(
        { _id: account._id, status: "pending", sessionVersion: link.version },
        {
          $set: {
            profilePhoto: {
              publicId: uploaded.public_id,
              format: uploaded.format,
            },
          },
          $inc: { __v: 1 },
        },
        { session },
      );
      check(
        updated.modifiedCount === 1,
        "The account changed. Request a new invitation.",
        409,
      );
      await MediaCleanup.deleteOne({ _id: cleanup._id }, { session });
      if (account.profilePhoto?.publicId)
        await MediaCleanup.updateOne(
          { publicId: account.profilePhoto.publicId },
          { $set: { notBefore: new Date() } },
          { upsert: true, session },
        );
    });
  } catch (error) {
    await MediaCleanup.updateOne(
      { _id: cleanup._id },
      { notBefore: new Date() },
    ).catch(() => undefined);
    throw error;
  }
  res.json({ status: "success", message: "Profile photo saved privately" });
};
