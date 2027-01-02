import assert from "node:assert/strict";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import app from "../src/app.js";
import { signAccessToken } from "../src/helpers/jwtHelper.js";
import Admin from "../src/models/admin.model.js";
import Student from "../src/models/student.model.js";
import { ensureLedgerIndexes, FeeAssessment, FeeLedgerEntry } from "../src/models/fees.model.js";
import { EmailJob } from "../src/models/platform.model.js";
import { AccountNotification } from "../src/models/account-notification.model.js";

test("replayed charges, competing payments and mixed refund reservations", async (t) => {
  Object.assign(process.env, { JWT_SECRET: "synthetic-test-secret-with-at-least-32-characters", EMAIL_ENCRYPTION_KEY: "ba".repeat(32),
    FLUTTERWAVE_SECRET_KEY: "test", FLUTTERWAVE_SECRET_HASH: "test" });
  const replica = await MongoMemoryReplSet.create({ binary: { version: "8.3.16" }, replSet: { count: 1 } });
  const server = app.listen(0, "127.0.0.1");
  try {
    await mongoose.connect(replica.getUri());
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
    await FeeLedgerEntry.collection.createIndex({ txRef: 1 });
    await ensureLedgerIndexes();
    await ensureLedgerIndexes();
    const indexes = await FeeLedgerEntry.collection.indexes();
    assert.ok(indexes.some((index) => index.key.txRef === 1 && index.unique && index.sparse));
    assert.equal(indexes.filter((index) => index.key.txRef === 1).length, 1);
    const admin = await Admin.create({ firstName: "Test", lastName: "Admin", email: "finance@example.test", role: "finance", status: "active" });
    const studentId = new Types.ObjectId();
    await Student.collection.insertOne({ _id: studentId, firstName: "Test", lastName: "Student", email: "student@example.test" } as never);
    const assessment = await FeeAssessment.create({ studentId, sessionId: new Types.ObjectId(), termId: new Types.ObjectId(),
      enrollmentId: new Types.ObjectId(), sessionName: "Session", termName: "Term", className: "Class",
      optionalItemsLocked: true, totalKobo: 10000, status: "configured" });
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api";
    const headers = { "content-type": "application/json", "verif-hash": "test", "x-csrf-token": "test",
      cookie: "csrf_token=test; admin_token=" + signAccessToken(String(admin._id), "admin", 0) };
    const http = globalThis.fetch;
    const post = (path: string, body: unknown) => http(base + path, { method: "POST", headers, body: JSON.stringify(body) });
    const original = await FeeLedgerEntry.create({ studentId, assessmentId: assessment._id, kind: "online", amountKobo: 6000, provider: "flutterwave", txRef: "test-reference" });
    let providerRefunds = 0;
    let refundMode = "success";
    t.mock.method(globalThis, "fetch", async (url: string) => {
      if (url.endsWith("/refund")) {
        if (refundMode === "rejected") return Response.json({ status: "error" }, { status: 400 });
        if (refundMode === "timeout") throw new Error("Provider timeout");
        providerRefunds++;
        return Response.json({ status: "success", data: { id: 22 } });
      }
      return Response.json({ status: "success", data: { id: 11, tx_ref: original.txRef, amount: 60, currency: "NGN", status: "successful" } });
    });
    const webhook = "/payments/flutterwave/webhook";
    const charge = { event: "charge.completed", data: { id: 11, tx_ref: original.txRef, status: "successful" } };
    const charges = await Promise.all([post(webhook, charge), post(webhook, charge)]);
    for (const response of charges) assert.equal(response.status, 200, await response.text());
    assert.equal(await EmailJob.countDocuments(), 1);
    const payment = { assessmentId: assessment._id, paidById: studentId, amountKobo: 4000, method: "cash" };
    const payments = await Promise.all([post("/admin/fees/payments/manual", payment), post("/admin/fees/payments/manual", payment)]);
    assert.deepEqual(payments.map((response) => response.status).sort(), [201, 409]);
    const refund = { entryId: original._id, amountKobo: 4000, reason: "Partial refund" };
    const online = "/admin/fees/refunds/online";
    const manual = "/admin/fees/refunds/manual";
    const attempts = await Promise.all([post(online, refund), post(online, refund), post(manual, refund)]);
    assert.equal(attempts.filter((response) => response.ok).length, 1);
    assert.equal(attempts.filter((response) => response.status === 409).length, 2);
    const remainder = { ...refund, amountKobo: 2000 };
    const response = await post(providerRefunds ? manual : online, remainder);
    assert.ok(response.ok, await response.text());
    assert.equal(providerRefunds, 1);
    const event = { event: "refund.completed", data: { id: 22, status: "successful" } };
    for (const response of await Promise.all([post(webhook, event), post(webhook, event)]))
      assert.equal(response.status, 200, await response.text());
    assert.equal(await AccountNotification.countDocuments(), 2);
    assert.equal((await post(manual, { ...refund, amountKobo: 1 })).status, 409);
    const cash = await FeeLedgerEntry.findOne({ kind: "cash" }).orFail();
    const cashRefund = { ...refund, entryId: cash.id };
    const cashAttempts = await Promise.all([post(manual, cashRefund), post(manual, cashRefund)]);
    assert.deepEqual(cashAttempts.map((result) => result.status).sort(), [201, 409]);

    const second = await FeeLedgerEntry.create({ studentId, assessmentId: assessment._id, kind: "online", amountKobo: 100,
      provider: "flutterwave", providerReference: "second", status: "successful" });
    const smallRefund = { ...refund, entryId: second.id, amountKobo: 100 };
    refundMode = "rejected";
    assert.equal((await post(online, smallRefund)).status, 502);
    refundMode = "timeout";
    assert.ok((await post(online, smallRefund)).status >= 500);
    assert.equal((await post(manual, smallRefund)).status, 409);
    assert.equal(await FeeLedgerEntry.countDocuments({ linkedEntryId: second._id, status: "pending" }), 1);
    await assert.rejects(FeeLedgerEntry.deleteOne({ _id: original._id }).exec());
    assert.equal(await FeeLedgerEntry.countDocuments({ linkedEntryId: original._id, status: "successful" }), 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
    await replica.stop();
  }
});
