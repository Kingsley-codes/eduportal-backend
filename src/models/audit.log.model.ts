import {
  Schema,
  model,
  InferSchemaType,
  HydratedDocument,
  type Types,
} from "mongoose";
import { newPrefixedId } from "../helpers/accountId.js";

const auditReferencePattern = /^AUD-[A-Z0-9]{10}$/;

function newAuditReference() {
  return newPrefixedId("AUD");
}

type AuditReference = { _id: Types.ObjectId; customId?: string | null };

const auditLogSchema = new Schema(
  {
    customId: {
      type: String,
      required: true,
      immutable: true,
      unique: true,
      sparse: true,
      match: auditReferencePattern,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    admin: {
      type: Schema.Types.ObjectId,
      ref: "Admin",
    },
    teacher: { type: Schema.Types.ObjectId, ref: "Teacher" },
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
  if (entry.customId && auditReferencePattern.test(entry.customId))
    return entry.customId;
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
  await AuditLog.find({ customId: { $not: auditReferencePattern } })
    .select("_id customId")
    .lean()
    .cursor()
    .eachAsync(
      async (batch) => {
        await AuditLog.collection.bulkWrite(
          batch.map(({ _id, customId }) => ({
            updateOne: {
              filter: { _id, customId: customId ?? null },
              update: { $set: { customId: newAuditReference() } },
            },
          })),
        );
      },
      { batchSize: 500 },
    );
}

export default AuditLog;
