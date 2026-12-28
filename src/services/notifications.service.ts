import type mongoose from "mongoose";
import { AccountNotification } from "../models/account-notification.model.js";
import { EmailJob } from "../models/platform.model.js";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import { encrypt } from "../helpers/platform.js";
import { sendClassPush } from "./push.service.js";

export async function refundNotifications(refund: {
  _id: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;
  amountKobo: number;
  reason?: string | null;
  providerReference?: string | null;
}) {
  const [student, parents] = await Promise.all([
    Student.findById(refund.studentId).select("_id firstName email").lean(),
    Parent.find({ children: refund.studentId }).select("_id firstName email").lean(),
  ]);
  const recipients = [
    ...(student ? [{ accountId: student._id, category: "student", email: student.email, name: student.firstName }] : []),
    ...parents.map((parent) => ({ accountId: parent._id, category: "parent", email: parent.email, name: parent.firstName })),
  ];
  if (!recipients.length) return;
  const title = "A school fee refund was issued";
  const body = `A refund of NGN ${(refund.amountKobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })} was issued for a school fee payment.${refund.reason ? `\nReason: ${refund.reason}` : ""}${refund.providerReference ? `\nRefund reference: ${refund.providerReference}` : ""}`;
  await AccountNotification.insertMany(recipients.map(({ accountId, category }) => ({ accountId, category, title, body })));
  await EmailJob.insertMany(recipients.map(({ accountId, category, email, name }) => ({ accountId, category, to: email, subject: title, encryptedBody: encrypt(`Hello ${name},\n\n${body}\n\nSign in to EduPortal to view your account notifications.`) })));
  await sendClassPush("student", student ? [String(student._id)] : []);
  await sendClassPush("parent", parents.map(({ _id }) => String(_id)));
}
