import { randomUUID } from "node:crypto";
import {
  Schema,
  model,
  InferSchemaType,
  HydratedDocument,
  type Types,
} from "mongoose";

function newAuditReference() {
  return `AUD-${randomUUID().replaceAll("-", "").toUpperCase()}`;
}

type AuditReference = { _id: Types.ObjectId; customId?: string | null };

function needsAuditReference({ _id, customId }: AuditReference) {
  if (!customId) return true;
  const hex = _id.toHexString();
  const legacy = `AUD-${BigInt(`0x${hex}`).toString(36).toUpperCase()}`;
  return customId === legacy || customId.toLowerCase() === hex;
}

const auditLogSchema = new Schema(
  {
    customId: {
      type: String,
      required: true,
      immutable: true,
      unique: true,
      sparse: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    admin: {
      type: Schema.Types.ObjectId,
      ref: "Admin",
    },
    action: {
      type: String,
      required: true,
    },
    targetId: Schema.Types.ObjectId,
    targetType: String,
    ipAddress: String,
    userAgent: String,
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
    details: {
      type: Schema.Types.Mixed,
    },
  },
  { timestamps: true },
);

auditLogSchema.pre("validate", function () {
  if (this.isNew) this.customId ??= newAuditReference();
});

export type AuditLogDocument = HydratedDocument<
  InferSchemaType<typeof auditLogSchema>
>;

const AuditLog = model<AuditLogDocument>("AuditLog", auditLogSchema);

export async function ensureAuditReference(entry: AuditReference) {
  if (entry.customId && !needsAuditReference(entry)) return entry.customId;
  const { _id, customId } = entry;
  const updated = await AuditLog.collection.findOneAndUpdate(
    { _id, customId: customId ?? null },
    { $set: { customId: newAuditReference() } },
    { returnDocument: "after", projection: { customId: 1 } },
  );
  // Another request or server may have assigned the ID first.
  const current =
    updated ??
    (await AuditLog.collection.findOne(
      { _id },
      { projection: { customId: 1 } },
    ));
  return current?.customId;
}

export async function backfillAuditReferences() {
  await AuditLog.find({
    $or: [
      { customId: { $in: [null, ""] } },
      { customId: /^AUD-[A-Z0-9]{1,19}$/ },
      { customId: /^[a-f0-9]{24}$/i },
    ],
  })
    .select("_id customId")
    .lean()
    .cursor()
    .eachAsync(
      async (batch) => {
        const updates = batch
          .filter(needsAuditReference)
          .map(({ _id, customId }) => ({
            updateOne: {
              filter: { _id, customId: customId ?? null },
              update: { $set: { customId: newAuditReference() } },
            },
          }));
        if (updates.length) await AuditLog.collection.bulkWrite(updates);
      },
      { batchSize: 500 },
    );
}

export default AuditLog;
