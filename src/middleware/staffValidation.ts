import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { check } from "../helpers/platform.js";

export const validateStaffParams: RequestHandler = (req, _res, next) => {
  check(
    req.params.category === "admin" || req.params.category === "teacher",
    "Invalid staff category",
  );
  check(mongoose.isObjectIdOrHexString(req.params.id), "Invalid staff ID");
  next();
};
