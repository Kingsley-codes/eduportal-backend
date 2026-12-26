import { check, text } from "../helpers/platform.js";
import { imageSignature } from "./media.service.js";

export type ChatContent = { body: string; imageData?: string };

export function chatContent(input: Record<string, unknown>): ChatContent {
  const body = typeof input.body === "string" && input.body.trim()
    ? text(input.body, "Message", 2000)
    : "";
  let imageData: string | undefined;
  if (input.imageData !== undefined && input.imageData !== null && input.imageData !== "") {
    check(typeof input.imageData === "string", "Invalid image attachment");
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(input.imageData);
    check(match, "Choose a PNG, JPEG, or WebP image");
    const bytes = Buffer.from(match[2]!, "base64");
    check(bytes.length > 0 && bytes.length <= 2 * 1024 * 1024, "Images must be 2 MB or smaller");
    check(imageSignature(bytes), "The image file is invalid");
    imageData = input.imageData;
  }
  check(body.length > 0 || imageData, "Enter a message or attach an image");
  return { body, ...(imageData ? { imageData } : {}) };
}

export const CHAT_EDIT_WINDOW_MS = 2 * 60 * 60 * 1000;

export function canEditChatMessage(createdAt: Date | string, now = Date.now()) {
  return now - new Date(createdAt).getTime() <= CHAT_EDIT_WINDOW_MS;
}
