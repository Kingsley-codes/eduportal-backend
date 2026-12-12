import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test } from "node:test";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Admin from "../src/models/admin.model.js";
import AuditLog from "../src/models/audit.log.model.js";

test(
  "terminal command creates active Super Admins with hashed passwords and refuses duplicate emails",
  { timeout: 900000 },
  async () => {
    const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    const execute = promisify(execFile);
    const password = "synthetic-terminal-password";
    const uri = replica.getUri("super_admin_command_test");
    const env = {
      ...process.env,
      MONGODB_URI: uri,
      SUPER_ADMIN_FIRST_NAME: "Terminal",
      SUPER_ADMIN_LAST_NAME: "Admin",
      SUPER_ADMIN_EMAIL: "TERMINAL@example.test",
      SUPER_ADMIN_PASSWORD: password,
    };
    const run = (overrides = {}) =>
      execute(
        process.execPath,
        ["--import", "tsx", "src/scripts/create-super-admin.ts"],
        { env: { ...env, ...overrides }, encoding: "utf8", timeout: 30000 },
      );
    try {
      await mongoose.connect(uri);
      const result = await run();
      assert.match(result.stdout, /Super Admin created: terminal@example.test/);
      assert.ok(!result.stdout.includes(password));
      const admin = await Admin.findOne({
        email: "terminal@example.test",
      }).select("+password");
      assert.ok(admin);
      assert.equal(admin.role, "superadmin");
      assert.equal(admin.status, "active");
      assert.equal(admin.firstName, "Terminal");
      assert.equal(await bcrypt.compare(password, admin.password!), true);
      assert.equal(await AuditLog.countDocuments({ targetId: admin._id }), 1);
      await assert.rejects(run(), (error: unknown) => {
        const failure = error as { code: number; stderr: string };
        return failure.code === 1 && failure.stderr.includes("already exists");
      });
      assert.equal(await Admin.countDocuments(), 1);
      assert.equal(await AuditLog.countDocuments(), 1);
      await run({ SUPER_ADMIN_EMAIL: "second@example.test" });
      assert.equal(
        await Admin.countDocuments({ role: "superadmin", status: "active" }),
        2,
      );
      await assert.rejects(
        run({
          SUPER_ADMIN_EMAIL: "invalid-password@example.test",
          SUPER_ADMIN_PASSWORD: "short",
        }),
      );
      assert.equal(await Admin.countDocuments(), 2);
    } finally {
      await mongoose.disconnect();
      await replica.stop();
    }
  },
);
