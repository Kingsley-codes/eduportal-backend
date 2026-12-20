import { EmailJob } from "../models/platform.model.js";
import { check, decrypt } from "../helpers/platform.js";

class GmailError extends Error {}

export function requireEmailConfiguration() {
  for (const key of [
    "GMAIL_CLIENT_ID",
    "GMAIL_CLIENT_SECRET",
    "GMAIL_REFRESH_TOKEN",
    "GMAIL_SENDER",
    "EMAIL_ENCRYPTION_KEY",
    "FRONTEND_URL",
  ]) {
    check(
      process.env[key],
      `Email delivery is unavailable: ${key} is not configured`,
      503,
    );
  }
  const url = new URL(process.env.FRONTEND_URL!);
  check(
    process.env.NODE_ENV !== "production" || url.protocol === "https:",
    "Production frontend URL must use HTTPS",
    503,
  );
  check(!/[\r\n]/.test(process.env.GMAIL_SENDER!), "Invalid Gmail sender", 503);
}

export async function sendGmail(to: string, subject: string, body: string) {
  requireEmailConfiguration();
  check(!/[\r\n]/.test(to + subject), "Invalid mail headers");
  const oauth = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID!,
      client_secret: process.env.GMAIL_CLIENT_SECRET!,
      refresh_token: process.env.GMAIL_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
  });
  if (!oauth.ok) {
    const result = (await oauth.json().catch(() => null)) as {
      error?: string;
    } | null;
    if (result?.error === "invalid_grant") {
      throw new GmailError(
        "Google rejected the Gmail refresh token (invalid_grant). Reauthorize the sending mailbox and update GMAIL_REFRESH_TOKEN.",
      );
    }
    if (result?.error === "deleted_client") {
      throw new GmailError(
        "The Google OAuth client was deleted (deleted_client). Restore it or configure an active client and reauthorize the sending mailbox.",
      );
    }
    if (result?.error === "invalid_client" || oauth.status === 401) {
      throw new GmailError(
        "Google rejected the Gmail OAuth client. Check that GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET belong to the same active OAuth client.",
      );
    }
    throw new GmailError(`Gmail authorization failed (HTTP ${oauth.status}).`);
  }
  const token = (await oauth.json()) as { access_token?: string };
  if (!token.access_token)
    throw new GmailError("Google did not return a Gmail access token.");
  const raw = Buffer.from(
    `From: ${process.env.GMAIL_SENDER}\r\nTo: ${to}\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${body}`,
  ).toString("base64url");
  const response = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
    },
  );
  if (!response.ok)
    throw new GmailError(`Gmail delivery failed (HTTP ${response.status}).`);
}

export async function deliverNextEmail() {
  const job = await EmailJob.findOneAndUpdate(
    {
      $or: [
        { status: "pending" },
        { status: "sending", leaseUntil: { $lt: new Date() } },
      ],
    },
    {
      $set: { status: "sending", leaseUntil: new Date(Date.now() + 60000) },
      $inc: { attempts: 1 },
    },
    { returnDocument: "after" },
  ).select("+encryptedBody");
  if (!job) return false;
  const context = { jobId: job.id, attempt: job.attempts };
  try {
    await sendGmail(job.to, job.subject, decrypt(job.encryptedBody));
  } catch (error) {
    const reason =
      error instanceof GmailError
        ? error.message
        : "Could not process the email. Check Gmail configuration and the email encryption key.";
    console.error("[Email worker] Delivery failed.", { ...context, reason });
    await EmailJob.updateOne(
      { _id: job._id },
      {
        $set: { status: "failed", error: reason },
        $unset: { leaseUntil: 1 },
      },
    );
    return true;
  }
  await EmailJob.updateOne(
    { _id: job._id },
    {
      $set: { status: "sent" },
      $unset: { encryptedBody: 1, error: 1, leaseUntil: 1 },
    },
  );
  console.log("[Email worker] Gmail accepted the email.", context);
  return true;
}
