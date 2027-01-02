import { modelFor } from "./accounts.service.js";
import { createRequire } from "node:module";
import { PushSubscription } from "../models/push-subscription.model.js";

const require = createRequire(import.meta.url);
const webpush = require("web-push") as typeof import("web-push");

function configured() {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return false;
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  return true;
}

export async function sendClassPush(principal: "student" | "parent" | "teacher", ids: string[], url = "/"+principal+"/notifications") {
  if (!configured() || !ids.length) return;
  const enabled = await modelFor(principal).distinct("_id", { _id: { $in: ids }, "notificationPreferences.push": { $ne: false } });
  const subscriptions = await PushSubscription.find({ principal, accountId: { $in: enabled } }).lean();
  await Promise.all(subscriptions.map(async (subscription) => {
    try {
      await webpush.sendNotification(subscription as Parameters<typeof webpush.sendNotification>[0], JSON.stringify({
        title: "New class notification",
        body: "You have a new school notification.",
        url,
      }));
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 404 || (error as { statusCode?: number }).statusCode === 410) {
        await PushSubscription.deleteOne({ _id: subscription._id });
      }
    }
  }));
}
