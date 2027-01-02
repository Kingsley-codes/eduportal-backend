import { randomUUID, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { check, fields, text, encrypt, HttpError } from "../helpers/platform.js";
import { FeeAssessment, FeeLedgerEntry } from "../models/fees.model.js";
import Parent from "../models/parent.model.js";
import Student from "../models/student.model.js";
import { Transaction } from "../models/transaction.model.js";
import { audit } from "../services/academics.service.js";
import { recordId } from "../services/family.service.js";
import { EmailJob } from "../models/platform.model.js";
import { queueRefundNotifications, sendRefundPush } from "../services/notifications.service.js";

const gateway = "https://api.flutterwave.com/v3";
type Entry = { kind: string; status: string; amountKobo: number };

async function queuePaymentReceipts(entry: { _id: mongoose.Types.ObjectId; studentId: mongoose.Types.ObjectId; assessmentId: mongoose.Types.ObjectId; amountKobo: number; kind: string; txRef?: string | null; providerReference?: string | null; verifiedAt?: Date | null; createdAt: Date }, session: mongoose.ClientSession) {
  const student = await Student.findById(entry.studentId).select("firstName email notificationPreferences").session(session).lean();
  const parents = await Parent.find({ children: entry.studentId, status: "active" }).select("firstName email notificationPreferences").session(session).lean();
  const assessment = await FeeAssessment.findById(entry.assessmentId).select("sessionName termName className").session(session).lean();
  if (!student) return;
  const receiptNumber = `EPR-${String(entry._id).slice(-10).toUpperCase()}`;
  const detail = `Receipt ${receiptNumber}\nStudent: ${student.firstName}\nAssessment: ${assessment?.className ?? "School"} · ${assessment?.sessionName ?? ""} ${assessment?.termName ?? ""}\nAmount paid: NGN ${(entry.amountKobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}\nMethod: ${entry.kind}\nReference: ${entry.providerReference ?? entry.txRef ?? String(entry._id)}\nPaid: ${(entry.verifiedAt ?? entry.createdAt).toISOString()}`;
  const recipients = [{ accountId: student._id, category: "student", to: student.email, name: student.firstName, emailEnabled: student.notificationPreferences?.email !== false }, ...parents.map((parent) => ({ accountId: parent._id, category: "parent", to: parent.email, name: parent.firstName, emailEnabled: parent.notificationPreferences?.email !== false }))];
  await EmailJob.insertMany(recipients.filter((recipient) => recipient.emailEnabled).map((recipient) => ({ accountId: recipient.accountId, category: recipient.category, to: recipient.to, subject: `Payment receipt ${receiptNumber}`, encryptedBody: encrypt(`Hello ${recipient.name},\n\nYour school fee payment was successful. Keep this receipt for your records.\n\n${detail}\n\nYou can view and print a PDF receipt from your EduPortal payment history.`) })), { session });
}

async function syncTransaction(entry: {
  _id: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;
  assessmentId: mongoose.Types.ObjectId;
  parentId?: mongoose.Types.ObjectId | null;
  kind: string;
  amountKobo: number;
  method?: string | null;
  status: string;
  provider: string;
  providerReference?: string | null;
  txRef?: string | null;
  notes?: string | null;
  reason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}, payer?: { type: "student" | "parent"; id: mongoose.Types.ObjectId; name: string }, session?: mongoose.ClientSession) {
  const old = await Transaction.findOne({ ledgerEntryId: entry._id }).session(session ?? null).lean();
  const fallbackType = entry.parentId ? "parent" : "student";
  const fallbackId = entry.parentId ?? entry.studentId;
  const student = payer ? null : await Student.findById(entry.studentId).select("firstName lastName").session(session ?? null).lean();
  const parent = payer || !entry.parentId ? null : await Parent.findById(entry.parentId).select("firstName lastName").session(session ?? null).lean();
  const paidByName = payer?.name ?? (fallbackType === "parent" ? `${parent?.firstName ?? ""} ${parent?.lastName ?? ""}`.trim() : `${student?.firstName ?? ""} ${student?.lastName ?? ""}`.trim());
  const transaction = await Transaction.findOneAndUpdate(
    { ledgerEntryId: entry._id },
    { $set: {
      studentId: entry.studentId, assessmentId: entry.assessmentId,
      paidByType: payer?.type ?? old?.paidByType ?? fallbackType,
      paidById: payer?.id ?? old?.paidById ?? fallbackId,
      paidByName: payer?.name ?? old?.paidByName ?? paidByName,
      kind: entry.kind, amountKobo: entry.amountKobo, method: entry.method ?? "",
      status: entry.status, provider: entry.provider, providerReference: entry.providerReference ?? "",
      txRef: entry.txRef ?? "", notes: entry.notes ?? "", reason: entry.reason ?? "",
      createdAt: entry.createdAt, updatedAt: entry.updatedAt,
    }, $setOnInsert: { transactionId: `EPT-${new Date().getFullYear()}-${randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}` } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
  ).session(session ?? null);
  return transaction;
}

export async function backfillTransactions() {
  const cursor = FeeLedgerEntry.find().sort({ _id: 1 }).lean().cursor();
  let batch: Array<Parameters<typeof syncTransaction>[0]> = [];
  for await (const entry of cursor) {
    batch.push(entry);
    if (batch.length === 250) {
      await Promise.all(batch.map((item) => syncTransaction(item)));
      batch = [];
    }
  }
  if (batch.length) await Promise.all(batch.map((item) => syncTransaction(item)));
}

function config() {
  check(
    process.env.FLUTTERWAVE_SECRET_KEY,
    "Flutterwave is not configured",
    503,
  );
  return process.env.FLUTTERWAVE_SECRET_KEY;
}

function netPaid(entries: Entry[]) {
  return entries.reduce((total, item) => {
    if (item.status !== "successful") return total;
    return (
      total +
      (["refund", "reversal"].includes(item.kind)
        ? -item.amountKobo
        : item.amountKobo)
    );
  }, 0);
}

async function assessmentBalance(
  assessmentId: mongoose.Types.ObjectId,
  session?: mongoose.ClientSession,
) {
  if (session) await FeeAssessment.updateOne({ _id: assessmentId }, { $inc: { __v: 1 } }, { session });
  const assessment = await FeeAssessment.findById(assessmentId)
    .session(session ?? null)
    .lean();
  check(assessment?.status === "configured", "Fee assessment unavailable", 404);
  const entries = await FeeLedgerEntry.find({ assessmentId })
    .session(session ?? null)
    .lean();
  return {
    assessment,
    entries,
    paidKobo: netPaid(entries),
    balanceKobo: Math.max(0, assessment.totalKobo - netPaid(entries)),
  };
}

async function lockOptionalItems(
  assessmentId: mongoose.Types.ObjectId,
  input: unknown,
  session?: mongoose.ClientSession,
) {
  check(Array.isArray(input), "Choose optional fee items before payment");
  const requested = input.map((item) => text(item, "Optional fee item", 100)).sort();
  check(new Set(requested).size === requested.length, "Choose each optional fee item once");
  const assessment = await FeeAssessment.findById(assessmentId)
    .session(session ?? null)
    .lean();
  check(assessment?.status === "configured", "Fee assessment unavailable", 404);
  const current = [...(assessment.optionalItemNames ?? [])].sort();
  if (assessment.optionalItemsLocked) {
    check(
      current.length === requested.length && current.every((name, index) => name === requested[index]),
      "Optional fee choices are fixed after a payment is started or recorded",
      409,
    );
    return assessment;
  }
  const optionalItems = assessment.items.filter((item) => item.optional);
  check(
    requested.every((name) => optionalItems.some((item) => item.name === name)),
    "One of the selected optional fee items is unavailable",
    409,
  );
  const selected = new Set(requested);
  const totalKobo = assessment.items.reduce(
    (sum, item) => sum + (!item.optional || selected.has(item.name) ? item.amountKobo : 0),
    0,
  );
  check(Number.isSafeInteger(totalKobo), "The selected fee total is invalid", 409);
  const saved = await FeeAssessment.findOneAndUpdate(
    { _id: assessmentId, optionalItemsLocked: { $ne: true } },
    { $set: { optionalItemNames: requested, optionalItemsLocked: true, totalKobo } },
    { ...(session ? { session } : {}), returnDocument: "after" },
  ).lean();
  if (saved) return saved;
  const concurrent = await FeeAssessment.findById(assessmentId)
    .session(session ?? null)
    .lean();
  check(concurrent, "Fee assessment unavailable", 404);
  const concurrentNames = [...(concurrent.optionalItemNames ?? [])].sort();
  check(
    concurrent.optionalItemsLocked && concurrentNames.length === requested.length && concurrentNames.every((name, index) => name === requested[index]),
    "Optional fee choices are fixed after a payment is started or recorded",
    409,
  );
  return concurrent;
}

async function requireParentChild(
  parentId: mongoose.Types.ObjectId,
  studentId: mongoose.Types.ObjectId,
  allowHistorical = false,
) {
  check(
    await Parent.exists({
      _id: parentId,
      status: "active",
      children: studentId,
    }),
    "This child is not linked to your account",
    403,
  );
  check(
    await Student.exists({
      _id: studentId,
      status: { $in: allowHistorical
        ? ["active", "suspended", "graduated", "transferred"]
        : ["active", "suspended"] },
    }),
    "Student unavailable",
    404,
  );
}

export const initializePayment: RequestHandler = async (req, res) => {
  const secretKey = config();
  check(
    process.env.FLUTTERWAVE_REDIRECT_URL,
    "Flutterwave return URL is not configured",
    503,
  );
  fields(req.body, ["assessmentId", "amountKobo", "optionalItemNames"]);
  const assessmentId = recordId(req.body.assessmentId);
  const amountKobo = req.body.amountKobo;
  check(
    Number.isSafeInteger(amountKobo) && amountKobo > 0,
    "Enter a positive whole amount in kobo",
  );
  const beforeSelection = await assessmentBalance(assessmentId);
  await requireParentChild(req.parent!, beforeSelection.assessment.studentId);
  await lockOptionalItems(assessmentId, req.body.optionalItemNames ?? []);
  const { assessment, balanceKobo } = await assessmentBalance(assessmentId);
  check(
    amountKobo <= balanceKobo,
    "Amount exceeds the outstanding balance",
    409,
  );
  const parent = await Parent.findById(req.parent)
    .select("email firstName lastName")
    .lean();
  check(parent, "Parent account unavailable", 404);
  const txRef = `EP-${assessmentId}-${randomUUID()}`;
  const entry = await FeeLedgerEntry.create({
    studentId: assessment.studentId,
    assessmentId,
    parentId: req.parent!,
    kind: "online",
    amountKobo,
    provider: "flutterwave",
    txRef,
    status: "pending",
  });
  await syncTransaction(entry.toObject(), {
    type: "parent", id: req.parent!, name: `${parent.firstName} ${parent.lastName}`.trim(),
  });
  let gotProviderResponse = false;
  try {
    const response = await fetch(`${gateway}/payments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tx_ref: txRef,
        amount: amountKobo / 100,
        currency: "NGN",
        redirect_url: process.env.FLUTTERWAVE_REDIRECT_URL,
        customer: {
          email: parent.email,
          name: `${parent.firstName} ${parent.lastName}`,
        },
        meta: {
          ledgerEntryId: String(entry._id),
          assessmentId: String(assessmentId),
          studentId: String(assessment.studentId),
        },
        customizations: {
          title: process.env.SCHOOL_NAME ?? "EduPortal School Fees",
          description: `${assessment.sessionName} ${assessment.termName} fees`,
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    gotProviderResponse = true;
    const result = (await response.json()) as {
      status?: string;
      message?: string;
      data?: { link?: string };
    };
    check(
      response.ok && result.status === "success" && result.data?.link,
      result.message ?? "Flutterwave checkout could not be started",
      502,
    );
    res
      .status(201)
      .json({
        status: "success",
        data: {
          paymentUrl: result.data.link,
          reference: txRef,
          entryId: entry._id,
        },
      });
  } catch (error) {
    if (gotProviderResponse) await failPendingCheckout(entry._id);
    throw error;
  }
};

export const initializeStudentPayment: RequestHandler = async (req, res) => {
  const secretKey = config();
  check(process.env.FLUTTERWAVE_REDIRECT_URL, "Flutterwave return URL is not configured", 503);
  fields(req.body, ["assessmentId", "amountKobo", "optionalItemNames"]);
  const assessmentId = recordId(req.body.assessmentId);
  const amountKobo = req.body.amountKobo;
  check(Number.isSafeInteger(amountKobo) && amountKobo > 0, "Enter a positive whole amount in kobo");
  const beforeSelection = await assessmentBalance(assessmentId);
  check(String(beforeSelection.assessment.studentId) === String(req.student), "This fee assessment does not belong to you", 403);
  await lockOptionalItems(assessmentId, req.body.optionalItemNames ?? []);
  const { assessment, balanceKobo } = await assessmentBalance(assessmentId);
  check(amountKobo <= balanceKobo, "Amount exceeds the outstanding balance", 409);
  const student = await Student.findById(req.student).select("email firstName lastName").lean();
  check(student, "Student account unavailable", 404);
  const txRef = `EP-${assessmentId}-${randomUUID()}`;
  const entry = await FeeLedgerEntry.create({ studentId: req.student!, assessmentId, kind: "online", amountKobo, provider: "flutterwave", txRef, status: "pending" });
  await syncTransaction(entry.toObject(), { type: "student", id: req.student!, name: `${student.firstName} ${student.lastName}`.trim() });
  let gotProviderResponse = false;
  try {
    const response = await fetch(`${gateway}/payments`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        tx_ref: txRef, amount: amountKobo / 100, currency: "NGN",
        redirect_url: (() => {
          const returnUrl = new URL(process.env.FLUTTERWAVE_REDIRECT_URL!);
          returnUrl.pathname = returnUrl.pathname.replace("/parent/", "/student/");
          return returnUrl.toString();
        })(),
        customer: { email: student.email, name: `${student.firstName} ${student.lastName}` },
        meta: { ledgerEntryId: String(entry._id), assessmentId: String(assessmentId), studentId: String(assessment.studentId) },
        customizations: { title: process.env.SCHOOL_NAME ?? "EduPortal School Fees", description: `${assessment.sessionName} ${assessment.termName} fees` },
      }),
      signal: AbortSignal.timeout(15000),
    });
    gotProviderResponse = true;
    const result = await response.json() as { status?: string; message?: string; data?: { link?: string } };
    check(response.ok && result.status === "success" && result.data?.link, result.message ?? "Flutterwave checkout could not be started", 502);
    res.status(201).json({ status: "success", data: { paymentUrl: result.data.link, reference: txRef, entryId: entry._id } });
  } catch (error) {
    if (gotProviderResponse) await failPendingCheckout(entry._id);
    throw error;
  }
};

async function failPendingCheckout(id: mongoose.Types.ObjectId) {
  await mongoose.connection.transaction(async (session) => {
    const entry = await FeeLedgerEntry.findOneAndUpdate(
      { _id: id, status: "pending" }, { $set: { status: "failed" } },
      { session, returnDocument: "after" },
    );
    if (entry) await syncTransaction(entry.toObject(), undefined, session);
  });
}

async function fetchFlutterwaveTransaction(txId: string) {
  const response = await fetch(
    `${gateway}/transactions/${encodeURIComponent(txId)}/verify`,
    {
      headers: { Authorization: `Bearer ${config()}` },
      signal: AbortSignal.timeout(15000),
    },
  );
  const result = (await response.json()) as {
    status?: string;
    message?: string;
    data?: Record<string, unknown>;
  };
  check(
    response.ok && result.status === "success" && result.data,
    result.message ?? "Payment verification failed",
    502,
  );
  return result.data;
}

async function verifyFlutterwave(txId: string, expectedRef?: string) {
  const data = await fetchFlutterwaveTransaction(txId);
  check(
    data.status === "successful" && data.currency === "NGN",
    "Payment is not successful",
    409,
  );
  check(
    !expectedRef || data.tx_ref === expectedRef,
    "Payment reference mismatch",
    409,
  );
  return data;
}

async function settleOnlinePayment(data: Record<string, unknown>, allowFailed = false) {
  const txRef = String(data.tx_ref ?? "");
  const txId = String(data.id ?? "");
  const existing = await FeeLedgerEntry.findOne({
    txRef,
    provider: "flutterwave",
  });
  check(existing, "Payment reference not found", 404);
  check(txId && txRef && existing.kind === "online", "Invalid provider payment reference", 409);
  const expected = existing.amountKobo / 100;
  check(
    Number(data.amount) >= expected && data.currency === "NGN",
    "Verified amount does not match the payment",
    409,
  );
  await mongoose.connection.transaction(async (session) => {
    const current = await FeeLedgerEntry.findOne({ _id: existing._id }).session(
      session,
    );
    check(current, "Payment record unavailable", 404);
    if (current.status === "successful") {
      check(current.providerReference === txId, "Payment already settled with a different provider transaction", 409);
      return;
    }
    check(
      current.status === "pending" || (allowFailed && current.status === "failed"),
      "Payment is no longer pending",
      409,
    );
    const { balanceKobo } = await assessmentBalance(
      current.assessmentId,
      session,
    );
    check(
      current.amountKobo <= balanceKobo,
      "Payment would exceed the outstanding balance",
      409,
    );
    current.status = "successful";
    current.providerReference = txId;
    current.verifiedAt = new Date();
    current.providerData = {
      transactionId: txId,
      chargedAmount: data.amount,
      flwRef: data.flw_ref,
    };
    await current.save({ session });
    await syncTransaction(current.toObject(), undefined, session);
    await queuePaymentReceipts(current.toObject(), session);
  });
  return existing._id;
}

export const verifyOwnPayment: RequestHandler = async (req, res) => {
  const reference = text(req.params.reference, "Payment reference", 200);
  const entry = await FeeLedgerEntry.findOne({
    txRef: reference,
    parentId: req.parent!,
    provider: "flutterwave",
  }).lean();
  check(entry, "Payment reference not found", 404);
  if (entry.status !== "successful") {
    const txId =
      typeof req.query.transaction_id === "string"
        ? req.query.transaction_id
        : "";
    check(txId, "Flutterwave transaction ID is required", 400);
    await settleOnlinePayment(await verifyFlutterwave(txId, reference));
  }
  const current = await FeeLedgerEntry.findById(entry._id).lean();
  res.json({
    status: "success",
    data: { status: current?.status, receipt: current },
  });
};

export const verifyStudentPayment: RequestHandler = async (req, res) => {
  const reference = text(req.params.reference, "Payment reference", 200);
  const entry = await FeeLedgerEntry.findOne({ txRef: reference, studentId: req.student!, provider: "flutterwave" }).lean();
  check(entry, "Payment reference not found", 404);
  if (entry.status !== "successful") {
    const txId = typeof req.query.transaction_id === "string" ? req.query.transaction_id : "";
    check(txId, "Flutterwave transaction ID is required", 400);
    await settleOnlinePayment(await verifyFlutterwave(txId, reference));
  }
  const current = await FeeLedgerEntry.findById(entry._id).lean();
  res.json({ status: "success", data: { status: current?.status, receipt: current } });
};

export const verifyAdminPayment: RequestHandler = async (req, res) => {
  fields(req.body, ["transactionId"]);
  const transactionId = text(req.body.transactionId, "Flutterwave transaction ID", 100);
  const data = await fetchFlutterwaveTransaction(transactionId);
  const providerStatus = String(data.status ?? "unknown");
  const providerReference = typeof data.tx_ref === "string" ? data.tx_ref : undefined;
  const isSuccessful = providerStatus === "successful" && data.currency === "NGN";

  if (!isSuccessful) {
    const ledger = providerReference
      ? await FeeLedgerEntry.findOne({ txRef: providerReference, provider: "flutterwave" }).lean()
      : null;
    res.json({
      status: "success",
      data: {
        transaction: {
          id: data.id,
          reference: providerReference,
          status: providerStatus,
          currency: data.currency,
          amount: data.amount,
          chargedAmount: data.charged_amount,
          message: data.processor_response ?? data.status ?? "Flutterwave returned a transaction status.",
        },
        reconciliation: { matched: Boolean(ledger), updated: false, ledgerStatus: ledger?.status ?? null },
      },
    });
    return;
  }

  const ledger = providerReference
    ? await FeeLedgerEntry.findOne({ txRef: providerReference, provider: "flutterwave" }).lean()
    : null;
  let reconciled = false;
  if (ledger && ledger.status !== "successful") {
    await settleOnlinePayment(data, true);
    reconciled = true;
  }
  const current = ledger ? await FeeLedgerEntry.findById(ledger._id).lean() : null;
  res.json({
    status: "success",
    data: {
      transaction: {
        id: data.id,
        reference: providerReference,
        status: providerStatus,
        currency: data.currency,
        amount: data.amount,
        chargedAmount: data.charged_amount,
        message: data.processor_response ?? "Transaction verified successfully.",
      },
      reconciliation: {
        matched: Boolean(ledger),
        updated: reconciled,
        ledgerStatus: current?.status ?? null,
        ledgerEntryId: ledger?._id ?? null,
      },
    },
  });
};

export const flutterwaveWebhook: RequestHandler = async (req, res) => {
  const expected = process.env.FLUTTERWAVE_SECRET_HASH;
  const supplied = req.get("verif-hash") ?? "";
  check(
    expected &&
      supplied.length === expected.length &&
      timingSafeEqual(Buffer.from(supplied), Buffer.from(expected)),
    "Invalid Flutterwave signature",
    401,
  );
  const event = req.body as { event?: string; data?: Record<string, unknown> };
  if (
    event.event === "charge.completed" &&
    event.data?.status === "successful" &&
    event.data.tx_ref
  ) {
    const verified = await verifyFlutterwave(
      String(event.data.id),
      String(event.data.tx_ref),
    );
    await settleOnlinePayment(verified);
  }
  if (event.event?.startsWith("refund.") && event.data?.id) {
    await applyRefundEvent(String(event.data.id), event.data);
  }
  res.status(200).json({ received: true });
};

export const listFinanceLedger: RequestHandler = async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  check(
    Number.isSafeInteger(page) && page > 0 && page <= 100000 &&
      [10, 20, 50, 100].includes(pageSize),
    "Invalid pagination settings",
  );
  let filter: Record<string, unknown> = {
    ...(req.query.studentId
      ? { studentId: recordId(req.query.studentId) }
      : {}),
    ...(req.query.assessmentId
      ? { assessmentId: recordId(req.query.assessmentId) }
      : {}),
    ...(req.query.status
      ? { status: text(req.query.status, "Status", 20) }
      : {}),
    ...(req.query.method
      ? {
          provider:
            req.query.method === "flutterwave" ? "flutterwave" : "manual",
        }
      : {}),
    ...(req.query.from || req.query.to
      ? {
          createdAt: {
            ...(req.query.from
              ? { $gte: new Date(text(req.query.from, "Start date", 30)) }
              : {}),
            ...(req.query.to
              ? {
                  $lte: new Date(
                    text(req.query.to, "End date", 30) + "T23:59:59.999Z",
                  ),
                }
              : {}),
          },
        }
      : {}),
  };
  if (req.query.q) {
    const query = text(req.query.q, "Student search", 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const students = await Student.find({
      $or: [
        { firstName: { $regex: query, $options: "i" } },
        { lastName: { $regex: query, $options: "i" } },
        { StudentID: { $regex: query, $options: "i" } },
        { studentID: { $regex: query, $options: "i" } },
      ],
    }).select("_id").limit(1000).lean();
    filter.studentId = { $in: students.map(({ _id }) => _id) };
  }
  if (req.query.sessionId || req.query.termId || req.query.className) {
    const assessments = await FeeAssessment.find({
      ...(req.query.sessionId
        ? { sessionId: recordId(req.query.sessionId) }
        : {}),
      ...(req.query.termId ? { termId: recordId(req.query.termId) } : {}),
      ...(req.query.className
        ? { className: text(req.query.className, "Class", 100) }
        : {}),
    })
      .select("_id")
      .lean();
    filter = {
      ...filter,
      assessmentId: { $in: assessments.map(({ _id }) => _id) },
    };
  }
  const [items, total] = await Promise.all([
    FeeLedgerEntry.find(filter as never)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    FeeLedgerEntry.countDocuments(filter as never),
  ]);
  const students = await Student.find({
    _id: { $in: items.map(({ studentId }) => studentId) },
  })
    .select("firstName lastName StudentID studentID")
    .lean();
  const byStudent = new Map(
    students.map((student) => [String(student._id), student]),
  );
  const assessments = await FeeAssessment.find({
    _id: { $in: items.map(({ assessmentId }) => assessmentId) },
  })
    .select("sessionName termName className totalKobo")
    .lean();
  const byAssessment = new Map(
    assessments.map((assessment) => [String(assessment._id), assessment]),
  );
  const transactions = await Transaction.find({ ledgerEntryId: { $in: items.map((item) => item._id) } });
  const byLedger = new Map(transactions.map((item) => [String(item.ledgerEntryId), item]));
  res.json({
    status: "success",
    data: {
      items: items.map((item) => ({
        ...byLedger.get(String(item._id))?.toObject?.(),
        ...item,
        transactionId: byLedger.get(String(item._id))?.transactionId,
        paidBy: byLedger.get(String(item._id)) ? {
          type: byLedger.get(String(item._id))!.paidByType,
          id: byLedger.get(String(item._id))!.paidById,
          name: byLedger.get(String(item._id))!.paidByName,
        } : undefined,
        student: byStudent.get(String(item.studentId)),
        assessment: byAssessment.get(String(item.assessmentId)),
      })),
      total,
      page,
      pageSize,
    },
  });
};

export const recordManualPayment: RequestHandler = async (req, res) => {
  fields(req.body, [
    "assessmentId",
    "amountKobo",
    "optionalItemNames",
    "method",
    "reference",
    "notes",
    "paidById",
  ]);
  const assessmentId = recordId(req.body.assessmentId);
  const amountKobo = req.body.amountKobo;
  check(
    Number.isSafeInteger(amountKobo) && amountKobo > 0,
    "Enter a positive whole amount in kobo",
  );
  const method = req.body.method;
  check(method === "cash" || method === "transfer", "Choose cash or transfer");
  const paidById = recordId(req.body.paidById);
  const entry = await mongoose.connection.transaction(async (session) => {
    await lockOptionalItems(assessmentId, req.body.optionalItemNames ?? [], session);
    const { assessment, balanceKobo } = await assessmentBalance(assessmentId, session);
    check(
      amountKobo <= balanceKobo,
      "Amount exceeds the outstanding balance",
      409,
    );
    let payer: { type: "student" | "parent"; id: mongoose.Types.ObjectId; name: string };
    if (String(paidById) === String(assessment.studentId)) {
      const student = await Student.findById(assessment.studentId).select("firstName lastName").session(session).lean();
      check(student, "Student unavailable", 404);
      payer = { type: "student", id: paidById, name: `${student.firstName} ${student.lastName}`.trim() };
    } else {
      const parent = await Parent.findOne({ _id: paidById, status: "active", children: assessment.studentId }).select("firstName lastName").session(session).lean();
      check(parent, "Select the student or a linked parent", 400);
      payer = { type: "parent", id: paidById, name: `${parent.firstName} ${parent.lastName}`.trim() };
    }
    const [saved] = await FeeLedgerEntry.create(
      [
        {
          studentId: assessment.studentId,
          assessmentId,
          kind: method as "cash" | "transfer",
          amountKobo,
          provider: "manual",
          status: "successful",
          method,
          ...(method === "cash" ? { txRef: `EP-CASH-${randomUUID()}` } : {}),
          ...(method === "transfer" && req.body.reference
            ? {
                providerReference: text(
                  req.body.reference,
                  "Payment reference",
                  100,
                ),
              }
            : {}),
          ...(req.body.notes
            ? { notes: text(req.body.notes, "Notes", 500) }
            : {}),
          actorId: req.admin!,
          ...(payer.type === "parent" ? { parentId: payer.id } : {}),
          verifiedAt: new Date(),
        },
      ],
      { session },
    );
    await audit(
      session,
      req.admin!,
      "manual fee payment recorded",
      "fee ledger entry",
      saved!._id,
      { studentId: assessment.studentId, amountKobo, method },
    );
    await syncTransaction(saved!.toObject(), payer, session);
    await queuePaymentReceipts(saved!.toObject(), session);
    return saved;
  });
  check(entry, "Payment could not be saved", 500);
  res.status(201).json({ status: "success", data: entry });
};

export const parentFeeLedger: RequestHandler = async (req, res) => {
  const assessmentId = recordId(req.params.assessmentId);
  const { assessment, entries, paidKobo, balanceKobo } =
    await assessmentBalance(assessmentId);
  await requireParentChild(req.parent!, assessment.studentId, true);
  res.json({
    status: "success",
    data: { assessment, entries, paidKobo, balanceKobo },
  });
};

async function adminRefund(
  req: Parameters<RequestHandler>[0],
  online: boolean,
) {
  fields(req.body, ["entryId", "amountKobo", "reason", "reference"]);
  const originalId = recordId(req.body.entryId);
  const amountKobo = req.body.amountKobo;
  check(
    Number.isSafeInteger(amountKobo) && amountKobo > 0,
    "Enter a positive whole amount in kobo",
  );
  const reason = text(req.body.reason, "Reason", 500);
  const secretKey = online ? config() : undefined;
  const { entry, providerReference, recipients } = await mongoose.connection.transaction(async (session) => {
    // A write to the original payment serializes reservations, including legacy
    // payments whose pending and completed refunds exist only as linked rows.
    const original = await FeeLedgerEntry.findOneAndUpdate(
      { _id: originalId, status: "successful", kind: { $in: ["online", "cash", "transfer"] } },
      { $inc: { __v: 1 } }, { session, timestamps: false },
    );
    check(original, "Successful payment not found", 404);
    if (online) check(original.provider === "flutterwave" && original.providerReference,
      "Only verified Flutterwave payments can be refunded online", 409);
    const reservations = await FeeLedgerEntry.find({
      linkedEntryId: originalId, kind: { $in: ["refund", "reversal"] }, status: { $in: ["pending", "successful"] },
    }).select("amountKobo").session(session).lean();
    const allocated = reservations.reduce((sum, row) => sum + row.amountKobo, 0);
    check(amountKobo <= original.amountKobo - allocated, "Refund exceeds the remaining refundable amount", 409);
    const entry = await new FeeLedgerEntry({
      studentId: original.studentId, assessmentId: original.assessmentId, parentId: original.parentId,
      kind: "refund", amountKobo, provider: online ? "flutterwave" : "manual",
      status: online ? "pending" : "successful", linkedEntryId: originalId, reason, actorId: req.admin,
      ...(!online && { verifiedAt: new Date() }),
      ...(!online && req.body.reference && { providerReference: text(req.body.reference, "Refund reference", 100) }),
    }).save({ session });
    await audit(session, req.admin!, online ? "online refund reserved" : "manual refund recorded",
      "fee ledger entry", entry._id, { originalId, amountKobo, reason });
    await syncTransaction(entry.toObject(), undefined, session);
    const recipients = online ? null : await queueRefundNotifications(entry.toObject(), session);
    return { entry, providerReference: original.providerReference, recipients };
  });
  if (!online) {
    if (recipients) await sendRefundPush(recipients);
    return entry;
  }
  const pendingMessage = `Refund ${entry._id} is reserved. Confirm its status with Flutterwave before retrying.`;
  let response: Response;
  let result: { status?: string; message?: string; data?: Record<string, unknown> };
  try {
    response = await fetch(
      `${gateway}/transactions/${encodeURIComponent(providerReference!)}/refund`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: amountKobo / 100 }),
        signal: AbortSignal.timeout(15000),
      },
    );
    result = await response.json();
  } catch {
    throw new HttpError(502, pendingMessage);
  }
  const rejected = response.status < 500 && result?.status === "error";
  if (!rejected) check(response.ok && result?.status === "success" && result.data?.id, pendingMessage, 502);
  const saved = await mongoose.connection.transaction(async (session) => {
    const refund = await FeeLedgerEntry.findOneAndUpdate(
      { _id: entry._id, status: "pending" },
      { $set: rejected ? { status: "failed", providerData: result } :
        { providerReference: String(result.data!.id), providerData: result.data } },
      { session, returnDocument: "after" },
    );
    check(refund, pendingMessage, 409);
    await syncTransaction(refund.toObject(), undefined, session);
    return refund;
  });
  check(!rejected, result.message ?? "Flutterwave rejected the refund", 502);
  return saved;
}

export const initiateOnlineRefund: RequestHandler = async (req, res) => {
  const entry = await adminRefund(req, true);
  res.status(202).json({ status: "success", data: entry });
};

export const recordManualRefund: RequestHandler = async (req, res) => {
  const entry = await adminRefund(req, false);
  check(entry, "Refund could not be recorded", 500);
  res.status(201).json({ status: "success", data: entry });
};

export const refreshRefundStatus: RequestHandler = async (req, res) => {
  const entryId = recordId(req.params.id);
  const entry = await FeeLedgerEntry.findById(entryId);
  check(
    entry && entry.kind === "refund" &&
      entry.provider === "flutterwave" &&
      entry.providerReference,
    "Flutterwave refund not found",
    404,
  );
  const refundEntry = entry!;
  const response = await fetch(
    `${gateway}/refunds/${encodeURIComponent(refundEntry.providerReference!)}`,
    {
      headers: { Authorization: `Bearer ${config()}` },
      signal: AbortSignal.timeout(15000),
    },
  );
  const result = (await response.json()) as {
    status?: string;
    message?: string;
    data?: Record<string, unknown>;
  };
  check(
    response.ok && result.status === "success" && result.data,
    result.message ?? "Refund status could not be checked",
    502,
  );
  await applyRefundEvent(refundEntry.providerReference!, result.data);
  res.json({ status: "success", data: await FeeLedgerEntry.findById(entryId).lean() });
};

async function applyRefundEvent(reference: string, data: Record<string, unknown>) {
  const outcome = String(data.status ?? "").toLowerCase();
  const successful = ["completed-mpgs", "completed-bank-transfer", "completed-momo", "completed-preauth", "successful"].includes(outcome);
  if (!successful && !["failed", "cancelled"].includes(outcome)) return;
  const recipients = await mongoose.connection.transaction(async (session) => {
    const entry = await FeeLedgerEntry.findOneAndUpdate(
      { provider: "flutterwave", kind: "refund", providerReference: reference, status: "pending" },
      { $set: { status: successful ? "successful" : "failed", verifiedAt: new Date(), providerData: data } },
      { session, returnDocument: "after" },
    );
    if (!entry) return null;
    await syncTransaction(entry.toObject(), undefined, session);
    return successful ? queueRefundNotifications(entry.toObject(), session) : null;
  });
  if (recipients) await sendRefundPush(recipients);
}
