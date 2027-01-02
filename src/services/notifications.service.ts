import type mongoose from "mongoose";
import { AccountNotification } from "../models/account-notification.model.js";
import { EmailJob } from "../models/platform.model.js";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import { encrypt } from "../helpers/platform.js";
import { sendClassPush } from "./push.service.js";

export async function queueRefundNotifications(refund: {
  _id: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;
  amountKobo: number;
  reason?: string | null;
  providerReference?: string | null;
}, session: mongoose.ClientSession) {
  const student = await Student.findById(refund.studentId).select("_id firstName email notificationPreferences").session(session).lean();
  const parents = await Parent.find({ children: refund.studentId }).select("_id firstName email notificationPreferences").session(session).lean();
  const recipients = [
    ...(student ? [{ accountId: student._id, category: "student", email: student.email, name: student.firstName, emailEnabled: student.notificationPreferences?.email !== false }] : []),
    ...parents.map((parent) => ({ accountId: parent._id, category: "parent", email: parent.email, name: parent.firstName, emailEnabled: parent.notificationPreferences?.email !== false })),
  ];
  const title = "A school fee refund was issued";
  const body = `A refund of NGN ${(refund.amountKobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })} was issued for a school fee payment.${refund.reason ? `\nReason: ${refund.reason}` : ""}${refund.providerReference ? `\nRefund reference: ${refund.providerReference}` : ""}`;
  await AccountNotification.insertMany(recipients.map(({ accountId, category }) => ({ accountId, category, title, body })), { session });
  await EmailJob.insertMany(recipients.filter((recipient) => recipient.emailEnabled).map(({ accountId, category, email, name }) => ({ accountId, category, to: email, subject: title, encryptedBody: encrypt(`Hello ${name},\n\n${body}\n\nSign in to EduPortal to view your account notifications.`) })), { session });
  return { students: student ? [String(student._id)] : [], parents: parents.map((parent) => String(parent._id)) };
}

export async function sendRefundPush(recipients: Awaited<ReturnType<typeof queueRefundNotifications>>) {
  await Promise.all([sendClassPush("student", recipients.students), sendClassPush("parent", recipients.parents)]);
}
