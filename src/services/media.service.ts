import multer from "multer";
import type { RequestHandler } from "express";
import { v2 as cloudinary } from "cloudinary";
import { MediaCleanup } from "../models/platform.model.js";
import { check } from "../helpers/platform.js";

export function configurePrivateMedia() {
  for (const key of [
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
  ])
    check(process.env[key], "Private photo storage is not configured", 503);
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME!,
    api_key: process.env.CLOUDINARY_API_KEY!,
    api_secret: process.env.CLOUDINARY_API_SECRET!,
  });
}

export async function cleanupNextPhoto() {
  const job = await MediaCleanup.findOne({ notBefore: { $lte: new Date() } });
  if (!job) return;
  try {
    configurePrivateMedia();
    const result = await cloudinary.uploader.destroy(job.publicId, {
      type: "authenticated",
      resource_type: "image",
    });
    check(
      result.result === "ok" || result.result === "not found",
      "Media cleanup failed",
      503,
    );
    await MediaCleanup.deleteOne({ _id: job._id });
  } catch {
    await MediaCleanup.updateOne(
      { _id: job._id },
      { notBefore: new Date(Date.now() + 3600000) },
    );
  }
}

export const photoUpload: RequestHandler = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
}).single("photo");

export function imageSignature(buffer: Buffer) {
  return (
    (buffer.length >= 3 &&
      buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) ||
    (buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) ||
    (buffer.length >= 12 &&
      buffer.subarray(0, 4).toString() === "RIFF" &&
      buffer.subarray(8, 12).toString() === "WEBP")
  );
}
