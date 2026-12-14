import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { EmailJob } from "../src/models/platform.model.js";

test(
  "server entry starts the email worker and continues polling after a failed delivery",
  { timeout: 900000 },
  async () => {
    const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    const uri = replica.getUri("email_worker_test");
    const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
      env: {
        ...process.env,
        MONGODB_URI: uri,
        PORT: "0",
        // Prevent provider calls even if the local .env contains Gmail credentials.
        GMAIL_CLIENT_ID: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    try {
      await mongoose.connect(uri);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const job = await EmailJob.create({
          accountId: new mongoose.Types.ObjectId(),
          category: "admin",
          to: "worker@example.test",
          subject: "Synthetic worker test",
          encryptedBody: "invalid-test-body",
        });
        const deadline = Date.now() + 20000;
        let processed = false;
        while (Date.now() < deadline) {
          assert.equal(child.exitCode, null, output);
          const current = await EmailJob.findById(job._id);
          if (current?.status === "failed") {
            assert.equal(current.attempts, 1);
            processed = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.ok(
          processed,
          "The server should process the queued email: " + output,
        );
      }
      assert.match(output, /\[Email worker\] Started/);
      assert.match(output, /\[Email worker\] Delivery failed/);
      assert.doesNotMatch(output, /worker@example\.test|invalid-test-body/);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit");
        child.kill();
        await exited;
      }
      await mongoose.disconnect();
      await replica.stop();
    }
  },
);
