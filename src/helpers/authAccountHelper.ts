import type { Types } from "mongoose";
import Admin from "../models/admin.model.js";
import Student from "../models/student.model.js";
import Teacher from "../models/teacher.model.js";
import Parent from "../models/parent.model.js";

type AccountId = string | Types.ObjectId;

// Keep every lookup and revocation within the requested account category.
export const authAccountStores = {
  admin: {
    findByEmail: (email: string) => Admin.findOne({ email }).select("+password +sessionVersion"),
    findById: (id: AccountId) => Admin.findById(id).select("-password +sessionVersion"),
    revokeSessions: (id: AccountId) => Admin.updateOne({ _id: id }, { $inc: { sessionVersion: 1 } }),
  },
  student: {
    findByEmail: (email: string) => Student.findOne({ email }).select("+password +sessionVersion"),
    findById: (id: AccountId) => Student.findById(id).select("-password +sessionVersion"),
    revokeSessions: (id: AccountId) => Student.updateOne({ _id: id }, { $inc: { sessionVersion: 1 } }),
  },
  teacher: {
    findByEmail: (email: string) => Teacher.findOne({ email }).select("+password +sessionVersion"),
    findById: (id: AccountId) => Teacher.findById(id).select("-password +sessionVersion"),
    revokeSessions: (id: AccountId) => Teacher.updateOne({ _id: id }, { $inc: { sessionVersion: 1 } }),
  },
  parent: {
    findByEmail: (email: string) => Parent.findOne({ email }).select("+password +sessionVersion"),
    findById: (id: AccountId) => Parent.findById(id).select("-password +sessionVersion"),
    revokeSessions: (id: AccountId) => Parent.updateOne({ _id: id }, { $inc: { sessionVersion: 1 } }),
  },
};
