import type { RequestHandler } from "express";
import { updateOwnProfile } from "../services/profile.service.js";

export const updateProfile: RequestHandler = async (req, res) => {
  await updateOwnProfile("parent", req.parent, req.body);
  res.json({ status: "success", message: "Profile updated" });
};
