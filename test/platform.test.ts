import { MediaCleanup } from "../src/models/platform.model.js";
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import app from "../src/app.js";
import Admin from "../src/models/admin.model.js";
import Teacher from "../src/models/teacher.model.js";
import AuditLog, { backfillAuditReferences } from "../src/models/audit.log.model.js";
import { AcademicSession, ClassArm, ClassLevel, Enrollment, Subject, TeacherAssignment } from "../src/models/academics.model.js";
import { FeeStructure } from "../src/models/fees.model.js";
import Parent from "../src/models/parent.model.js";
import Student from "../src/models/student.model.js";
import { schoolDate } from "../src/services/academics.service.js";
import {
  AccountToken,
  EmailJob,
  School,
  StatusHistory,
} from "../src/models/platform.model.js";
import {
  decrypt,
  encrypt,
  hashToken,
  password,
} from "../src/helpers/platform.js";
import { signAccessToken } from "../src/helpers/jwtHelper.js";
import { deliverNextEmail } from "../src/services/email.service.js";
import { loginLimiter } from "../src/middleware/rateLimit.js";
import {
  imageSignature,
  cleanupNextPhoto,
} from "../src/services/media.service.js";

let replica: MongoMemoryReplSet;
const server = app.listen(0, "127.0.0.1");
let base = "";
let adminId: mongoose.Types.ObjectId;
const pass = "synthetic-test-password";
let adminCookie = "";
before(
  async () => {
    Object.assign(process.env, {
      JWT_SECRET: "synthetic-integration-key-at-least-32-chars",
      JWT_EXPIRES_IN: "15m",
      JWT_REFRESH_EXPIRES_IN: "7d",
      EMAIL_ENCRYPTION_KEY: "ab".repeat(32),
      FRONTEND_URL: "http://localhost:3000",
      GMAIL_CLIENT_ID: "test-client",
      GMAIL_CLIENT_SECRET: "test-secret",
      GMAIL_REFRESH_TOKEN: "test-refresh",
      GMAIL_SENDER: "school@example.test",
    });
    replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replica.getUri("eduportal_test"));
    await Promise.all(
      Object.values(mongoose.models).map((model) => model.init()),
    );
    if (!server.listening)
      await new Promise<void>((resolve) => server.once("listening", resolve));
    base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  },
  { timeout: 900000 },
);
beforeEach(async () => {
  loginLimiter.resetKey("127.0.0.1");
  await Promise.all(
    Object.values(mongoose.models).map((model) => model.deleteMany({})),
  );
  await School.create({
    _id: "school",
    name: "Synthetic School",
    contactEmail: "school@example.test",
  });
  const admin = await Admin.create({
    firstName: "Test",
    lastName: "Owner",
    email: "owner@example.test",
    password: await bcrypt.hash(pass, 4),
    role: "superadmin",
    status: "active",
  });
  adminId = admin._id;
  adminCookie =
    "admin_token=" +
    signAccessToken(adminId.toString(), "admin", 0) +
    "; csrf_token=test-csrf";
});
after(async () => {
  mock.restoreAll();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
  if (replica) await replica.stop();
});
async function request(
  path: string,
  method = "GET",
  body?: object,
  cookie = adminCookie,
  headers: Record<string, string> = {},
) {
  return fetch(base + path, {
    method,
    headers: {
      "content-type": "application/json",
      "x-csrf-token": "test-csrf",
      cookie,
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
async function invite(category = "admin") {
  const response = await request("/api/v1/staff", "POST", {
    category,
    firstName: "New",
    lastName: "Colleague",
    email: "colleague@example.test",
    ...(category === "admin" ? { role: "records" } : {}),
  });
  assert.equal(
    response.status,
    201,
    JSON.stringify(await response.clone().json()),
  );
  const job = await EmailJob.findOne({}).select("+encryptedBody");
  assert.ok(job);
  const token = decrypt(job.encryptedBody).match(/setup#([a-f0-9]{64})/)?.[1];
  assert.ok(token);
  return { token, job, id: (await response.json()).data.id };
}
test("health, readiness, public allowlist and standard errors", async () => {
  assert.equal((await request("/api/v1/health")).status, 200);
  assert.equal((await request("/api/v1/ready")).status, 200);
  const school = (await (await request("/api/v1/school")).json()).data;
  assert.deepEqual(Object.keys(school).sort(), [
    "contactEmail",
    "motto",
    "name",
    "provisioned",
  ]);
  assert.equal((await request("/api/v1/nope")).status, 404);
  const malformed = await fetch(base + "/api/v1/account/complete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
});
test("staff invitation, setup, single use and audit are transactional", async () => {
  const { token, id } = await invite();
  assert.equal((await AccountToken.findOne({}))!.hash, hashToken(token));
  const setup = await request(
    "/api/v1/account/complete",
    "POST",
    { password: pass },
    "",
    { "x-account-token": token },
  );
  assert.equal(setup.status, 200);
  assert.equal(
    (
      await request(
        "/api/v1/account/complete",
        "POST",
        { password: pass },
        "",
        { "x-account-token": token },
      )
    ).status,
    400,
  );
  const person = await Admin.findById(id).select("+password +sessionVersion");
  assert.equal(person!.status, "active");
  assert.equal(person!.sessionVersion, 1);
  assert.ok(await bcrypt.compare(pass, person!.password!));
  const detail = (await (await request("/api/v1/staff/admin/" + id)).json())
    .data;
  assert.equal(detail.account.password, undefined);
  assert.equal(detail.account.sessionVersion, undefined);
  assert.equal(await AuditLog.countDocuments({ targetId: id }), 2);
  assert.equal(await StatusHistory.countDocuments({ accountId: id }), 2);
});
test("audit IDs use the short staff ID format and backfill preserves matching IDs", async () => {
  const shortAuditId = /^AUD-[A-Z0-9]{10}$/;
  const current = await AuditLog.create({ action: "new audit event" });
  assert.match(current.customId, shortAuditId);
  assert.equal((await AuditLog.findById(current._id))?.customId, current.customId);

  const oldId = new mongoose.Types.ObjectId();
  const oldReference = `AUD-${BigInt(`0x${oldId.toHexString()}`).toString(36).toUpperCase()}`;
  const missingId = new mongoose.Types.ObjectId();
  const longId = new mongoose.Types.ObjectId();
  await AuditLog.collection.insertMany([
    { _id: oldId, action: "legacy derived ID", customId: oldReference },
    { _id: missingId, action: "legacy missing ID" },
    {
      _id: longId,
      action: "legacy UUID reference",
      customId: "AUD-550E8400E29B41D4A716446655440000",
    },
  ]);

  await backfillAuditReferences();
  const derivedReplaced = (await AuditLog.findById(oldId))?.customId;
  const missingAssigned = (await AuditLog.findById(missingId))?.customId;
  const longReplaced = (await AuditLog.findById(longId))?.customId;
  assert.ok(derivedReplaced && missingAssigned && longReplaced);
  const assigned = [
    current.customId,
    derivedReplaced,
    missingAssigned,
    longReplaced,
  ];
  assigned.forEach((id) => assert.match(id, shortAuditId));
  assert.equal(new Set(assigned).size, assigned.length);

  await backfillAuditReferences();
  assert.equal((await AuditLog.findById(oldId))?.customId, derivedReplaced);
  assert.equal((await AuditLog.findById(missingId))?.customId, missingAssigned);
  assert.equal((await AuditLog.findById(longId))?.customId, longReplaced);
  assert.equal((await AuditLog.findById(current._id))?.customId, current.customId);
});

test("creating fee drafts for multiple levels saves all or none", async () => {
  const first = await ClassLevel.create({ name: "JSS 1", key: "jss 1" });
  const second = await ClassLevel.create({ name: "JSS 2", key: "jss 2" });
  const start = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const end = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const session = await AcademicSession.create({
    name: "New year",
    key: "new year",
    start,
    end,
    terms: [{ name: "First term", start, end }],
  });
  const payload = {
    sessionId: session._id,
    termId: session.terms[0]!._id,
    items: [{ name: "Tuition", amountKobo: 50000 }],
  };
  const invalid = await request("/api/admin/fees", "POST", {
    ...payload,
    levelIds: [first._id, new mongoose.Types.ObjectId()],
  });
  assert.equal(invalid.status, 409);
  assert.equal(await FeeStructure.countDocuments(), 0);

  const saved = await request("/api/admin/fees", "POST", {
    ...payload,
    levelIds: [first._id, second._id],
  });
  assert.equal(saved.status, 201);
  const { data: drafts } = await saved.json();
  assert.deepEqual(
    drafts.map((draft: { scopeLabel: string }) => draft.scopeLabel),
    ["JSS 1", "JSS 2"],
  );
  assert.equal(
    await FeeStructure.countDocuments({ status: "draft", totalKobo: 50000 }),
    2,
  );
});

test("teacher workspace scopes rosters, bulk subject changes, family links and attendance", async () => {
  const timezone = "UTC";
  const today = schoolDate(timezone);
  const yesterday = schoolDate(timezone, new Date(Date.now() - 86400000));
  const deadline = schoolDate(timezone, new Date(Date.now() + 86400000));
  const level = await ClassLevel.create({ name: "JSS 1", key: "jss 1" });
  const arm = await ClassArm.create({ name: "Blue", key: "blue", levelId: level._id });
  const year = await AcademicSession.create({
    name: "School year", key: "school year", start: yesterday, end: deadline,
    terms: [{ name: "First term", start: yesterday, end: deadline,
      calendar: [{ kind: "holiday", name: "Holiday", start: yesterday, end: yesterday }] }],
  });
  const termId = year.terms[0]!._id;
  await School.updateOne({ _id: "school" }, {
    activeSessionId: year._id, activeTermId: termId, timezone, weekendDays: [],
  });
  const teacher = await Teacher.create({ firstName: "Class", lastName: "Teacher", email: "teacher@example.test", status: "active" });
  const other = await Teacher.create({ firstName: "Other", lastName: "Teacher", email: "other@example.test", status: "active" });
  const [math, art, music] = await Subject.create([
    { name: "Math", code: "MAT", key: "math" },
    { name: "Art", code: "ART", key: "art" },
    { name: "Music", code: "MUS", key: "music" },
  ]);
  const scope = { sessionId: year._id, termId, armId: arm._id, className: "JSS 1 Blue", current: true, teacherName: "Class Teacher" };
  const [classDuty, subjectDuty] = await TeacherAssignment.create([
    { ...scope, teacherId: teacher._id },
    { ...scope, teacherId: teacher._id, subjectId: art!._id, subjectName: art!.name },
  ]);
  const students = await Student.create(["A", "B"].map((name) => ({
    firstName: name, lastName: "Student", email: `${name.toLowerCase()}@example.test`, password: pass, status: "active",
  })));
  const enrollments = await Enrollment.create(students.map(({ _id }) => ({ ...scope, studentId: _id, levelId: level._id })));
  const enrollmentIds = enrollments.map(({ _id }) => String(_id));
  const parent = await Parent.create({
    firstName: "Parent", lastName: "Account", email: "parent@example.test", status: "active",
    pendingChildren: [students[0]!._id],
  });
  const teacherCookie = (id: mongoose.Types.ObjectId) => `teacher_token=${signAccessToken(String(id), "teacher", 0)}; csrf_token=test-csrf`;
  const base = "/api/teacher/assignments";
  const classPath = `${base}/${classDuty!._id}`;
  const subjectPath = `${base}/${subjectDuty!._id}`;
  async function expectTeacher(path: string, status: number, method = "GET", body?: object, id = teacher._id) {
    const response = await request(path, method, body, teacherCookie(id));
    const json = await response.json();
    assert.equal(response.status, status, JSON.stringify(json));
    return json.data;
  }
  assert.equal((await expectTeacher(base, 200)).length, 2);
  assert.equal((await expectTeacher(classPath, 200)).roster.length, 2);
  await expectTeacher(classPath, 404, "GET", undefined, other._id);
  await expectTeacher(`${subjectPath}/relationships`, 404);
  await expectTeacher(`${classPath}/relationships`, 400, "POST", { studentId: students[0]!._id, parentId: parent._id });
  await expectTeacher(`${classPath}/relationships`, 200, "POST", { studentId: students[0]!._id, parentId: parent._id, verified: true });
  assert.equal((await expectTeacher(`${classPath}/relationships`, 200))[0].status, "approved");
  await expectTeacher(`${classPath}/offerings`, 200, "PATCH", {
    version: 0, deadline, subjects: [
      { subjectId: math!._id, compulsory: true },
      { subjectId: art!._id, compulsory: false },
      { subjectId: music!._id, compulsory: false },
    ],
  });
  const studentCookie = `student_token=${signAccessToken(String(students[0]!._id), "student", 0)}; csrf_token=test-csrf`;
  const studentSubjects = await request("/api/student/subjects", "GET", undefined, studentCookie);
  assert.equal(studentSubjects.status, 200);
  assert.equal((await studentSubjects.json()).data.canEdit, true);
  const compulsoryChange = await request("/api/student/subjects", "PATCH", {
    version: 1, previousIds: [], subjectIds: [math!._id],
  }, studentCookie);
  assert.equal(compulsoryChange.status, 400);
  const change = { enrollmentIds, subjectIds: [art!._id, music!._id], operation: "add", reason: "Verified class selections" };
  await expectTeacher(`${classPath}/subjects`, 409, "POST", { ...change, enrollmentIds: [enrollmentIds[0], new mongoose.Types.ObjectId()] });
  assert.equal((await expectTeacher(subjectPath, 200)).roster.length, 0);
  await expectTeacher(`${classPath}/subjects`, 200, "POST", change);
  assert.equal((await expectTeacher(subjectPath, 200)).roster.length, 2);
  await expectTeacher(`${classPath}/subjects`, 409, "POST", { ...change, subjectIds: [math!._id], operation: "remove" });

  const register = { date: today, version: 0, rosterIds: enrollmentIds, presentIds: [enrollmentIds[0]] };
  await expectTeacher(`${classPath}/attendance`, 409, "PATCH", { ...register, date: yesterday });
  await expectTeacher(`${subjectPath}/attendance`, 409, "PATCH", register);
  await expectTeacher(`${subjectPath}/meetings`, 200, "PATCH", { version: 0, dates: [today] });
  await expectTeacher(`${subjectPath}/attendance`, 200, "PATCH", register);
  await expectTeacher(`${classPath}/attendance`, 200, "PATCH", { ...register, presentIds: enrollmentIds });
  await expectTeacher(`${subjectPath}/attendance`, 400, "PATCH", { ...register, version: 1 });
  await expectTeacher(`${subjectPath}/attendance`, 200, "PATCH", { ...register, version: 1, presentIds: [], reason: "Corrected the register" });
  await expectTeacher(`${subjectPath}/attendance`, 409, "PATCH", { ...register, version: 1, reason: "Stale register" });
  assert.equal((await expectTeacher(`${classPath}/attendance?date=${today}`, 200)).summary[0].present, 1);
  assert.equal((await expectTeacher(`${subjectPath}/attendance?date=${today}`, 200)).summary[0].absent, 1);
  await expectTeacher(`${classPath}/subjects`, 200, "POST", { ...change, operation: "remove" });
  assert.equal((await expectTeacher(subjectPath, 200)).roster.length, 0);
  assert.equal((await expectTeacher(`${subjectPath}/attendance?date=${today}`, 200)).entries.length, 2);
  assert.ok(await AuditLog.exists({ teacher: teacher._id, action: "attendance corrected" }));
  await TeacherAssignment.updateOne({ _id: classDuty!._id }, { current: false });
  await expectTeacher(classPath, 404);
});

test("non-super admins and anonymous users cannot create or read staff", async () => {
  for (const role of ["finance", "admissions", "records"]) {
    await Admin.updateOne({ _id: adminId }, { role });
    assert.equal(
      (await request("/api/v1/staff", "POST", { category: "teacher" })).status,
      403,
    );
    assert.equal((await request("/api/v1/staff")).status, 403);
    assert.equal(
      (
        await request("/api/v1/staff/admin/" + adminId, "PATCH", {
          role: "superadmin",
          version: 0,
          reason: "attempt",
        })
      ).status,
      403,
    );
  }
  assert.equal(
    (await request("/api/v1/staff", "GET", undefined, "")).status,
    401,
  );
});
test("An admin can recover a missing CSRF cookie and resend an invitation", async () => {
  const invited = await request("/api/admin/staff", "POST", {
    category: "teacher",
    firstName: "New",
    lastName: "Teacher",
    email: "invite@example.test",
  });
  assert.equal(invited.status, 201);
  const { id } = (await invited.json()).data;
  const path = `/api/admin/staff/teacher/${id}/invite`;
  const cookie = adminCookie.split(";")[0]!;
  const rejected = await request(path, "POST", {}, cookie);
  assert.equal(rejected.status, 403);
  assert.equal((await rejected.json()).code, "INVALID_CSRF_TOKEN");
  assert.equal(await EmailJob.countDocuments({ accountId: id }), 1);

  const endpoint = "/api/auth/admin/csrf";
  assert.equal((await request(endpoint, "GET", undefined, "")).status, 401);
  const recovery = await request(endpoint, "GET", undefined, cookie);
  assert.equal(recovery.status, 204);
  const token = recovery.headers.get("x-csrf-token");
  assert.ok(token);
  assert.match(
    recovery.headers.get("set-cookie") ?? "",
    new RegExp(`^csrf_token=${token};`),
  );
  const resent = await request(
    path,
    "POST",
    {},
    `${cookie}; csrf_token=${token}`,
    { "x-csrf-token": token },
  );
  assert.equal(resent.status, 202, await resent.text());
  assert.equal(await EmailJob.countDocuments({ accountId: id }), 2);
});

test("CSRF, foreign origin, unexpected fields and invalid ID are rejected", async () => {
  assert.equal(
    (
      await request(
        "/api/v1/staff",
        "POST",
        { category: "teacher" },
        adminCookie.replace("; csrf_token=test-csrf", ""),
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request("/api/v1/staff", "POST", {}, adminCookie, {
        origin: "https://foreign.example.test",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request("/api/v1/staff", "POST", {
        category: "teacher",
        role: "superadmin",
        password: "injected",
      })
    ).status,
    400,
  );
  assert.equal((await request("/api/v1/staff/admin/invalid")).status, 400);
});
test("last Super Admin protection and optimistic concurrency prevent unsafe updates", async () => {
  assert.equal(
    (
      await request("/api/v1/staff/admin/" + adminId, "PATCH", {
        status: "suspended",
        version: 0,
        reason: "test",
      })
    ).status,
    409,
  );
  const { id } = await invite();
  assert.equal(
    (
      await request("/api/v1/staff/admin/" + id, "PATCH", {
        firstName: "Changed",
        version: 9,
        reason: "stale",
      })
    ).status,
    409,
  );
  assert.equal((await Admin.findById(id))!.firstName, "New");
});
test("status change revokes tokens and expelled staff cannot be reinstated", async () => {
  const teacher = await Teacher.create({
    firstName: "Test",
    lastName: "Teacher",
    email: "teacher@example.test",
    status: "active",
    password: await bcrypt.hash(pass, 4),
    profilePhoto: { publicId: "synthetic/photo" },
  });
  const cookie =
    "teacher_token=" + signAccessToken(teacher._id.toString(), "teacher", 0);
  assert.equal(
    (await request("/api/auth/teacher/me", "GET", undefined, cookie)).status,
    200,
  );
  assert.equal(
    (
      await request("/api/v1/staff/teacher/" + teacher._id, "PATCH", {
        status: "expelled",
        version: 0,
        reason: "test expulsion",
      })
    ).status,
    200,
  );
  assert.equal(
    (await request("/api/auth/teacher/me", "GET", undefined, cookie)).status,
    401,
  );
  assert.equal(
    (
      await request("/api/v1/staff/teacher/" + teacher._id, "PATCH", {
        status: "active",
        version: 1,
        reason: "undo",
      })
    ).status,
    409,
  );
});
test("teacher setup requires private photo and expired links are denied", async () => {
  const { token } = await invite("teacher");
  assert.equal(
    (
      await request(
        "/api/v1/account/complete",
        "POST",
        { password: pass, phone: "+2348012345678" },
        "",
        { "x-account-token": token },
      )
    ).status,
    400,
  );
  await AccountToken.updateOne({}, { expiresAt: new Date(Date.now() - 1000) });
  assert.equal(
    (
      await request("/api/v1/account/link", "GET", undefined, "", {
        "x-account-token": token,
      })
    ).status,
    400,
  );
});
test("failed multi-record invitation rolls back account, token, history and outbox", async () => {
  const original = process.env.EMAIL_ENCRYPTION_KEY;
  process.env.EMAIL_ENCRYPTION_KEY = "invalid";
  try {
    const result = await request("/api/v1/staff", "POST", {
      category: "teacher",
      firstName: "Test",
      lastName: "Rollback",
      email: "rollback@example.test",
    });
    assert.equal(result.status, 503);
  } finally {
    process.env.EMAIL_ENCRYPTION_KEY = original!;
  }
  assert.equal(await Teacher.countDocuments(), 0);
  assert.equal(await AccountToken.countDocuments(), 0);
  assert.equal(await EmailJob.countDocuments(), 0);
});
test("admin-triggered reset is private, single-use and revokes old sessions", async () => {
  const result = await request("/api/v1/accounts/reset", "POST", {
    category: "admin",
    email: "owner@example.test",
  });
  assert.equal(result.status, 202);
  const job = await EmailJob.findOne({}).select("+encryptedBody");
  assert.ok(job);
  const token = decrypt(job.encryptedBody).match(/setup#([a-f0-9]{64})/)![1]!;
  assert.equal(
    (
      await request(
        "/api/v1/account/complete",
        "POST",
        { password: pass },
        "",
        { "x-account-token": token },
      )
    ).status,
    200,
  );
  assert.equal((await request("/api/auth/admin/me")).status, 401);
});
test("the original refresh flow accepts the same valid token without rotation", async () => {
  const login = await request("/api/auth/admin/login", "POST", { email: "owner@example.test", password: pass, rememberMe: true }, "");
  assert.equal(login.status, 200);
  const refresh = login.headers.getSetCookie().find(cookie => cookie.startsWith("refresh_token="))!.split(";")[0]!;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const renewed = await request("/api/auth/admin/refresh", "POST", {}, refresh);
    assert.equal(renewed.status, 200);
    assert.ok(!renewed.headers.getSetCookie().some(cookie => cookie.startsWith("refresh_token=")));
  }
  assert.equal((await Admin.findById(adminId).select("+sessionVersion"))!.sessionVersion, 0);
});

test("Gmail worker records actual adapter success and failure without network delivery", async () => {
  const { job } = await invite();
  const nativeFetch = globalThis.fetch;
  const calls: string[] = [];
  mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://oauth2.googleapis.com/token")
        return new Response(
          JSON.stringify({ access_token: "synthetic-oauth" }),
          { status: 200 },
        );
      if (
        url === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
      ) {
        const raw = JSON.parse(init!.body as string).raw;
        assert.match(
          Buffer.from(raw, "base64url").toString(),
          /To: colleague@example.test/,
        );
        return new Response(JSON.stringify({ id: "synthetic-message" }), {
          status: 200,
        });
      }
      return nativeFetch(input, init);
    },
  );
  await deliverNextEmail();
  assert.equal((await EmailJob.findById(job._id))!.status, "sent");
  assert.equal(calls.length, 2);
  mock.restoreAll();
  await EmailJob.updateOne(
    { _id: job._id },
    { status: "pending", encryptedBody: encrypt("test body") },
  );
  mock.method(
    globalThis,
    "fetch",
    async () => new Response("denied", { status: 401 }),
  );
  await deliverNextEmail();
  assert.equal((await EmailJob.findById(job._id))!.status, "failed");
  mock.restoreAll();
});
test("password byte limits and image content validation reject unsafe values", () => {
  assert.throws(() => password("short"));
  assert.throws(() => password("a".repeat(73)));
  assert.equal(imageSignature(Buffer.from("<svg><script/></svg>")), false);
  assert.equal(imageSignature(Buffer.from("89504e470d0a1a0a", "hex")), true);
});

test("concurrent Super Admin demotions preserve one operational administrator", async () => {
  const second = await Admin.create({
    firstName: "Second",
    lastName: "Owner",
    email: "second@example.test",
    password: await bcrypt.hash(pass, 4),
    role: "superadmin",
    status: "active",
  });
  const secondCookie =
    "admin_token=" +
    signAccessToken(second._id.toString(), "admin", 0) +
    "; csrf_token=test-csrf";
  const results = await Promise.all([
    request("/api/v1/staff/admin/" + adminId, "PATCH", {
      role: "finance",
      version: 0,
      reason: "Concurrent role change",
    }),
    request(
      "/api/v1/staff/admin/" + second._id,
      "PATCH",
      { role: "finance", version: 0, reason: "Concurrent role change" },
      secondCookie,
    ),
  ]);
  assert.equal(results.filter((result) => result.status === 200).length, 1);
  assert.equal(
    await Admin.countDocuments({ role: "superadmin", status: "active" }),
    1,
  );
});

test("concurrent invitation acceptance consumes the token exactly once", async () => {
  const { token } = await invite();
  const results = await Promise.all([
    request("/api/v1/account/complete", "POST", { password: pass }, "", {
      "x-account-token": token,
    }),
    request("/api/v1/account/complete", "POST", { password: pass }, "", {
      "x-account-token": token,
    }),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 400]);
});

test("profile changes need no version and remain own-account only with role injection rejected", async () => {
  assert.equal(
    (
      await request("/api/v1/profile/admin", "PATCH", {
        firstName: "Updated",
      })
    ).status,
    200,
  );
  assert.equal((await Admin.findById(adminId))!.firstName, "Updated");
  assert.equal(
    (
      await request("/api/v1/profile/admin", "PATCH", {
        firstName: "Updated again",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request("/api/v1/profile/admin", "PATCH", {
        role: "finance",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request("/api/v1/profile/teacher", "PATCH", {
        firstName: "Injected",
      })
    ).status,
    401,
  );
});

test("one-time provisioning creates one school and refuses a second run", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execute = promisify(execFile);
  const args = ["--import", "tsx", "src/scripts/provision.ts"];
  const env = {
    ...process.env,
    MONGODB_URI: replica.getUri("provision_fixture"),
    SCHOOL_NAME: "Provision Fixture School",
    PROVISION_FIRST_NAME: "Initial",
    PROVISION_LAST_NAME: "Owner",
    PROVISION_EMAIL: "initial@example.test",
    PROVISION_PASSWORD: pass,
  };
  const output = await execute(process.execPath, args, {
    env,
    encoding: "utf8",
    timeout: 30000,
  });
  assert.match(output.stdout, /provisioned/);
  await assert.rejects(
    () =>
      execute(process.execPath, args, {
        env,
        encoding: "utf8",
        timeout: 30000,
      }),
    (error: unknown) => {
      const failure = error as { code?: number; stderr?: string };
      return (
        failure.code === 1 &&
        Boolean(failure.stderr?.includes("School already provisioned"))
      );
    },
  );
});

test("teacher can upload a protected photo and complete onboarding using the media adapter", async () => {
  const { Writable } = await import("node:stream");
  const { v2: cloudinary } = await import("cloudinary");
  const { token, id } = await invite("teacher");
  Object.assign(process.env, {
    CLOUDINARY_CLOUD_NAME: "synthetic",
    CLOUDINARY_API_KEY: "synthetic",
    CLOUDINARY_API_SECRET: "synthetic",
  });
  mock.method(cloudinary.uploader, "upload_stream", (options, callback) => {
    assert.equal(options.type, "authenticated");
    return new Writable({
      write(_chunk, _encoding, next) {
        next();
      },
      final(next) {
        callback(null, { public_id: options.public_id, format: "png" });
        next();
      },
    });
  });
  try {
    const form = new FormData();
    form.set(
      "photo",
      new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }),
      "photo.png",
    );
    const upload = await fetch(base + "/api/v1/account/photo", {
      method: "POST",
      headers: { "x-account-token": token },
      body: form,
    });
    assert.equal(
      upload.status,
      200,
      JSON.stringify(await upload.clone().json()),
    );
    assert.equal(
      (
        await request(
          "/api/v1/account/complete",
          "POST",
          { password: pass, phone: "+2348012345678" },
          "",
          { "x-account-token": token },
        )
      ).status,
      200,
    );
    const teacher = await Teacher.findById(id);
    assert.equal(teacher!.status, "active");
    assert.match(teacher!.profilePhoto!.publicId!, /^staff\/[a-f0-9]{64}$/);
    assert.equal(teacher!.profilePhoto!.url, undefined);
    assert.equal(await MediaCleanup.countDocuments(), 0);
  } finally {
    mock.restoreAll();
  }
});

test("abandoned private photo cleanup is durable and retries failed deletes", async () => {
  const { v2: cloudinary } = await import("cloudinary");
  Object.assign(process.env, {
    CLOUDINARY_CLOUD_NAME: "synthetic",
    CLOUDINARY_API_KEY: "synthetic",
    CLOUDINARY_API_SECRET: "synthetic",
  });
  const job = await MediaCleanup.create({
    publicId: "staff/abandoned",
    notBefore: new Date(Date.now() - 1000),
  });
  mock.method(cloudinary.uploader, "destroy", async () => {
    throw new Error("Synthetic provider failure");
  });
  await cleanupNextPhoto();
  assert.ok(await MediaCleanup.findById(job._id));
  mock.restoreAll();
  await MediaCleanup.updateOne(
    { _id: job._id },
    { notBefore: new Date(Date.now() - 1000) },
  );
  mock.method(cloudinary.uploader, "destroy", async (id, options) => {
    assert.equal(id, "staff/abandoned");
    assert.equal(options.type, "authenticated");
    return { result: "ok" };
  });
  try {
    await cleanupNextPhoto();
    assert.equal(await MediaCleanup.countDocuments(), 0);
  } finally {
    mock.restoreAll();
  }
});

test("Staff details include signed photo URLs and the staff list can filter resigned teachers", async () => {
  Object.assign(process.env, {
    CLOUDINARY_CLOUD_NAME: "synthetic",
    CLOUDINARY_API_KEY: "synthetic",
    CLOUDINARY_API_SECRET: "synthetic",
  });
  const teacher = await Teacher.create({
    firstName: "Former",
    lastName: "Teacher",
    email: "former@example.test",
    status: "resigned",
    profilePhoto: { publicId: "staff/former", format: "jpg" },
  });
  const path = `/api/admin/staff/teacher/${teacher._id}`;
  const detail = await request(path);
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get("cache-control"), "private, no-store");
  const { account, photoUrl } = (await detail.json()).data;
  assert.equal(account.profilePhoto, undefined);
  const url = new URL(photoUrl);
  assert.equal(url.origin, "https://api.cloudinary.com");
  assert.equal(url.searchParams.get("type"), "authenticated");
  assert.ok(url.searchParams.get("signature"));
  assert.equal((await request(path + "/photo")).status, 404);

  const adminDetail = await request(`/api/admin/staff/admin/${adminId}`);
  assert.equal((await adminDetail.json()).data.photoUrl, null);

  const list = await request("/api/admin/staff?category=teacher&status=resigned");
  assert.equal(list.status, 200);
  const { items, total } = (await list.json()).data;
  assert.equal(total, 1);
  assert.equal(items[0]._id, teacher.id);
});

test("Records directory contains names only and records admins cannot access staff details", async () => {
  await Teacher.create({
    firstName: "Directory",
    lastName: "Teacher",
    email: "private@example.test",
    status: "active",
    phone: "+2348012345678",
  });
  await Admin.updateOne({ _id: adminId }, { role: "records" });
  const response = await request("/api/admin/teachers/directory");
  assert.equal(response.status, 200);
  const data = (await response.json()).data;
  assert.equal(data.total, 1);
  assert.deepEqual(Object.keys(data.items[0]).sort(), [
    "_id",
    "firstName",
    "lastName",
  ]);
  assert.equal(
    (await request("/api/admin/staff/admin/" + adminId)).status,
    403,
  );
});
