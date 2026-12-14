import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { after, before, mock, test } from "node:test";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import app from "../src/app.js";
import { accountIdFields } from "../src/helpers/accountId.js";
import { categories, decrypt } from "../src/helpers/platform.js";
import { signAccessToken } from "../src/helpers/jwtHelper.js";
import { modelFor } from "../src/services/accounts.service.js";
import { EmailJob, School } from "../src/models/platform.model.js";
import AuditLog from "../src/models/audit.log.model.js";

let replica: MongoMemoryReplSet;
const server = app.listen(0, "127.0.0.1");
let base: string;
const ids = new Map<string, mongoose.Types.ObjectId>();
const customIdPatterns = {
  admin: /^ADM-[A-Z0-9]{10}$/,
  teacher: /^TCH-[A-Z0-9]{10}$/,
  parent: /^PAR-[A-Z0-9]{10}$/,
  student: /^EDP\/2026\/[A-Z0-9]{7}$/,
};

before(
  async () => {
    Object.assign(process.env, {
      JWT_SECRET: "synthetic-route-test-key-at-least-32-chars",
      JWT_EXPIRES_IN: "15m",
      EMAIL_ENCRYPTION_KEY: "ab".repeat(32),
      FRONTEND_URL: "http://localhost:3000",
      GMAIL_CLIENT_ID: "test-client",
      GMAIL_CLIENT_SECRET: "test-secret",
      GMAIL_REFRESH_TOKEN: "test-refresh",
      GMAIL_SENDER: "school@example.test",
    });
    replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replica.getUri("user_routes_test"));
    await Promise.all(
      Object.values(mongoose.models).map((model) => model.init()),
    );
    const provisionSchool = (name: string) =>
      promisify(execFile)(
        process.execPath,
        ["--import", "tsx", "src/scripts/provision-school.ts"],
        {
          env: {
            ...process.env,
            MONGODB_URI: replica.getUri("user_routes_test"),
            SCHOOL_NAME: name,
          },
          timeout: 30000,
        },
      );
    await provisionSchool("Route Test School");
    await provisionSchool("Replacement Name");
    for (const category of categories) {
      const account = await modelFor(category).create({
        firstName: category,
        lastName: "User",
        email: `${category}@example.test`,
        status: "active",
        ...(category === "admin" ? { role: "superadmin" } : {}),
        ...(category === "student"
          ? {
              class: "JSS1",
              password: "synthetic-test-password",
              dateOfBirth: new Date("2012-01-01"),
              admissionYear: 2026,
              contact: {
                name: "Guardian",
                phone: "+2348012345678",
                address: "Test address",
                relationship: "parent",
              },
            }
          : {}),
      });
      ids.set(category, account._id);
    }
    if (!server.listening)
      await new Promise<void>((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  },
  { timeout: 900000 },
);

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
  if (replica) await replica.stop();
});

function request(
  path: string,
  category = "admin",
  method = "GET",
  body?: object,
  token?: string,
) {
  const cookie = category
    ? `${category}_token=${signAccessToken(ids.get(category)!.toString(), category as (typeof categories)[number], 0)}; csrf_token=route-test`
    : "csrf_token=route-test";
  return fetch(base + path, {
    method,
    headers: {
      "content-type": "application/json",
      cookie,
      "x-csrf-token": "route-test",
      ...(token ? { "x-account-token": token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test("public school and all four role profiles use the current mounts and preserve account isolation", async () => {
  const school = await request("/school", "");
  assert.equal(school.status, 200);
  assert.equal((await school.json()).data.name, "Route Test School");
  for (const category of categories) {
    const path = `/${category}/profile/${category}`;
    const body = { firstName: `Updated ${category}` };
    assert.equal((await request(path, "", "PATCH", body)).status, 401);
    const other = category === "admin" ? "teacher" : "admin";
    assert.equal((await request(path, other, "PATCH", body)).status, 401);
    const response = await request(path, category, "PATCH", body);
    assert.equal(response.status, 200, await response.text());
    const account = await modelFor(category).findById(ids.get(category));
    assert.equal(account!.firstName, body.firstName);
    const field = accountIdFields[category];
    assert.match(account![field]!, customIdPatterns[category]);
    if (category === "student") {
      assert.equal(account!.studentID, account!.StudentID);
    }
    const profile = await request(`/auth/${category}/me`, category);
    assert.equal(profile.status, 200);
    const { data: profileData } = await profile.json();
    assert.equal(profileData[field], account![field]);
    assert.equal("customId" in profileData, false);
    const secondUpdate = await request(path, category, "PATCH", {
      lastName: "Changed again",
    });
    assert.equal(secondUpdate.status, 200, await secondUpdate.text());
    const updatedAccount = await modelFor(category).findById(ids.get(category));
    assert.equal(updatedAccount!.firstName, body.firstName);
    assert.equal(updatedAccount!.lastName, "Changed again");
    assert.equal(updatedAccount![field], account![field]);
    assert.equal(
      await AuditLog.countDocuments({
        targetId: account!._id,
        targetType: category,
      }),
      2,
    );
  }
});

test("admin actions preserve staff permissions and shared account setup", async () => {
  assert.equal((await request("/admin/staff", "")).status, 401);
  assert.equal((await request("/admin/staff", "teacher")).status, 401);
  assert.equal((await request("/admin/staff")).status, 200);
  const invited = await request("/admin/staff", "admin", "POST", {
    category: "admin",
    firstName: "Invited",
    lastName: "Administrator",
    email: "invited@example.test",
    role: "records",
  });
  assert.equal(invited.status, 201, await invited.clone().text());
  const { id, adminID } = (await invited.json()).data;
  assert.match(adminID, customIdPatterns.admin);
  const detail = await request(`/admin/staff/admin/${id}`);
  assert.equal(detail.status, 200);
  assert.equal((await detail.json()).data.account.adminID, adminID);
  const job = await EmailJob.findOne({ accountId: id }).select(
    "+encryptedBody",
  );
  const token = decrypt(job!.encryptedBody).match(/setup#([a-f0-9]{64})/)![1]!;
  assert.equal(
    (await request("/account/account/link", "", "GET", undefined, token))
      .status,
    200,
  );
  const completed = await fetch(base + "/account/account/complete", {
    method: "POST",
    headers: { "content-type": "application/json", "x-account-token": token },
    body: JSON.stringify({ password: "synthetic-test-password" }),
  });
  assert.equal(completed.status, 200, await completed.text());
  assert.equal((await modelFor("admin").findById(id))!.status, "active");
  const reset = await request("/admin/accounts/reset", "admin", "POST", {
    category: "admin",
    email: "invited@example.test",
  });
  assert.equal(reset.status, 202, await reset.text());
  const teacherInvite = await request("/admin/staff", "admin", "POST", {
    category: "teacher",
    firstName: "Invited",
    lastName: "Teacher",
    email: "invited-teacher@example.test",
  });
  assert.equal(teacherInvite.status, 201, await teacherInvite.clone().text());
  const teacherId = (await teacherInvite.json()).data.id;
  const teacherJob = await EmailJob.findOne({ accountId: teacherId }).select(
    "+encryptedBody",
  );
  const teacherToken = decrypt(teacherJob!.encryptedBody).match(
    /setup#([a-f0-9]{64})/,
  )![1]!;
  const { Writable } = await import("node:stream");
  const { v2: cloudinary } = await import("cloudinary");
  Object.assign(process.env, {
    CLOUDINARY_CLOUD_NAME: "synthetic",
    CLOUDINARY_API_KEY: "synthetic",
    CLOUDINARY_API_SECRET: "synthetic",
  });
  const uploadMock = mock.method(
    cloudinary.uploader,
    "upload_stream",
    (options, callback) =>
      new Writable({
        write(_chunk, _encoding, next) {
          next();
        },
        final(next) {
          callback(null, { public_id: options.public_id, format: "jpg" });
          next();
        },
      }),
  );
  try {
    const photo = new FormData();
    photo.set(
      "photo",
      new Blob([Buffer.from("ffd8ff", "hex")], { type: "image/jpeg" }),
      "teacher.jpeg",
    );
    const uploaded = await fetch(base + "/teacher/account/photo", {
      method: "POST",
      headers: { "x-account-token": teacherToken },
      body: photo,
    });
    assert.equal(uploaded.status, 200, await uploaded.text());
    assert.ok(
      (await modelFor("teacher").findById(teacherId))!.profilePhoto?.publicId,
    );
  } finally {
    uploadMock.mock.restore();
  }
  await modelFor("admin").updateOne(
    { _id: ids.get("admin") },
    { role: "records" },
  );
  assert.equal((await request("/admin/teachers/directory")).status, 200);
  assert.equal((await request("/admin/staff")).status, 403);
  assert.equal((await request(`/admin/staff/admin/${id}/photo`)).status, 403);
});

test("teacher invitations explain when the school is unprovisioned", async () => {
  await modelFor("admin").updateOne(
    { _id: ids.get("admin") },
    { role: "superadmin" },
  );
  await School.deleteOne({ _id: "school" });
  const response = await request("/admin/staff", "admin", "POST", {
    category: "teacher",
    firstName: "Unprovisioned",
    lastName: "Teacher",
    email: "unprovisioned@example.test",
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    status: "fail",
    message: "Provision the school first",
  });
});

test("migrates previously issued IDs and backfills missing IDs", async () => {
  const previouslyIssued = {
    admin: "ADM-A1B2C3D4E5",
    student: "EDP/2026/SUB54WD",
    parent: undefined,
    teacher: undefined,
  };
  const existingAccounts = await Promise.all(
    categories.map(async (category) => {
      const model = modelFor(category);
      const { insertedId } = await model.collection.insertOne({
        email: `legacy-${category}@example.test`,
        createdAt: new Date("2026-09-01"),
        ...(previouslyIssued[category] && {
          customId: previouslyIssued[category],
        }),
        ...(category === "student" && { studentID: "LEGACY-001" }),
      });
      return { category, model, insertedId };
    }),
  );

  const student = existingAccounts.find(
    ({ category }) => category === "student",
  )!;
  await student.model.collection.updateOne(
    { _id: student.insertedId },
    { $set: { status: "active", sessionVersion: 0 } },
  );
  ids.set("student", student.insertedId);
  const profile = await request("/auth/student/me", "student");
  assert.equal(profile.status, 200);
  const { data: profileData } = await profile.json();
  assert.equal(profileData.StudentID, previouslyIssued.student);
  assert.equal("customId" in profileData, false);

  const runBackfill = () =>
    promisify(execFile)(
      process.execPath,
      ["--import", "tsx", "src/scripts/backfill-account-ids.ts"],
      {
        env: {
          ...process.env,
          MONGODB_URI: replica.getUri("user_routes_test"),
        },
        timeout: 30000,
      },
    );
  await runBackfill();
  const rerun = await runBackfill();
  for (const { category, model, insertedId } of existingAccounts) {
    const account = await model.findById(insertedId).lean().orFail();
    const accountID = account[accountIdFields[category]];
    assert.match(accountID!, customIdPatterns[category]);
    if (previouslyIssued[category])
      assert.equal(accountID, previouslyIssued[category]);
    assert.equal("customId" in account, false);
    if (category === "student") {
      assert.equal(account.studentID, "LEGACY-001");
      assert.equal(account.admissionYear, 2026);
    }
    assert.ok(rerun.stdout.includes(`${category}: assigned 0 custom IDs`));
  }
});
