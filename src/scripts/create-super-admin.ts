import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import Admin from "../models/admin.model.js";
import AuditLog from "../models/audit.log.model.js";
import { check, email, password, text } from "../helpers/platform.js";

async function readDetails() {
  let hideInput = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (!hideInput) process.stdout.write(chunk);
      callback();
    },
  });
  const terminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const prompt = createInterface({ input: process.stdin, output, terminal });
  async function value(key: string, label: string, secret = false) {
    if (process.env[key]) return process.env[key]!;
    check(
      terminal,
      `Set ${key} or run this command in an interactive terminal`,
    );
    if (!secret) return prompt.question(`${label}: `);
    process.stdout.write(`${label}: `);
    hideInput = true;
    try {
      return await prompt.question("");
    } finally {
      hideInput = false;
      process.stdout.write("\n");
    }
  }
  try {
    return {
      firstName: text(
        await value("SUPER_ADMIN_FIRST_NAME", "First name"),
        "First name",
      ),
      lastName: text(
        await value("SUPER_ADMIN_LAST_NAME", "Last name"),
        "Last name",
      ),
      email: email(await value("SUPER_ADMIN_EMAIL", "Email")),
      password: password(
        await value(
          "SUPER_ADMIN_PASSWORD",
          "Password (12+ characters, hidden)",
          true,
        ),
      ),
    };
  } finally {
    prompt.close();
    output.end();
  }
}

try {
  check(process.env.MONGODB_URI, "MONGODB_URI is required");
  const details = await readDetails();
  const passwordHash = await bcrypt.hash(details.password, 12);
  await mongoose.connect(process.env.MONGODB_URI);
  await Promise.all([Admin.init(), AuditLog.init()]);
  check(
    !(await Admin.exists({ email: details.email })),
    "An administrator with this email already exists",
  );
  await mongoose.connection.transaction(async (session) => {
    const [admin] = await Admin.create(
      [
        {
          ...details,
          password: passwordHash,
          role: "superadmin",
          status: "active",
        },
      ],
      { session },
    );
    await AuditLog.create(
      [
        {
          action: "super admin created from terminal",
          targetId: admin!._id,
          targetType: "admin",
        },
      ],
      { session },
    );
  });
  console.log(`Super Admin created: ${details.email}`);
} catch (error) {
  const duplicate =
    error instanceof mongoose.mongo.MongoServerError && error.code === 11000;
  console.error(
    duplicate
      ? "An administrator with this email already exists"
      : error instanceof Error
        ? error.message
        : "Super Admin creation failed",
  );
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
